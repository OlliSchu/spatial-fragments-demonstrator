import { pageStyle } from "./pageStyle.js";
import type { Quad, Term } from "oxigraph";

import { graphViewHref } from "../../domain/paths.js";
import { resourceLabel } from "../../domain/resourceLabel.js";
import type { ChangeEntry } from "../../domain/changeHistory.js";
import { compactIri } from "../../domain/compactIri.js";
import type { ResourceDescription } from "../../domain/describeResource.js";
import { REPRESENTATIONS } from "../representations.js";

const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const XSD_STRING = "http://www.w3.org/2001/XMLSchema#string";

export interface RenderResourceHtmlOptions {
  description: ResourceDescription;
  prefixes: Map<string, string>;
  publicBaseIri: string;
  datasetId: string;
  /** The label of each locally known resource, used for the title and hints. */
  labels: Map<string, string>;
  history: readonly ChangeEntry[];
  /**
   * The file this identifier names, when one exists. A distribution that is
   * only described reads as a dead end; showing the content is what makes the
   * dereferenced identifier useful to a person rather than only to a parser.
   */
  blob?: { mediaType: string; byteSize: number };
}

function formatByteSize(byteSize: number): string {
  if (byteSize < 1024) {
    return `${byteSize} B`;
  }
  const units = ["kB", "MB", "GB"];
  let value = byteSize / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function escapeLiteral(value: string): string {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t");
}

interface RenderContext {
  prefixes: Map<string, string>;
  publicBaseIri: string;
  labels: Map<string, string>;
  /** Prefixes used so far, so the header lists only what the page needs. */
  used: Set<string>;
}

function renderNamedNode(
  iri: string,
  context: RenderContext,
  options: { asPredicate?: boolean } = {},
): string {
  if (options.asPredicate && iri === RDF_TYPE) {
    return `<span class="keyword">a</span>`;
  }

  const compact = compactIri(iri, context.prefixes);
  if (compact.prefix) {
    context.used.add(compact.prefix);
  }

  const inner = compact.prefix
    ? `<span class="prefix">${escapeHtml(compact.prefix)}:</span><span class="local">${escapeHtml(compact.localName!)}</span>`
    : `<span class="full">&lt;${escapeHtml(iri)}&gt;</span>`;

  const local = iri.startsWith(context.publicBaseIri);
  const label = context.labels.get(iri);
  const title = label ? `${label} — ${iri}` : iri;
  const className = local ? "iri local-iri" : "iri external-iri";

  return `<a class="${className}" href="${escapeHtml(iri)}" title="${escapeHtml(title)}">${inner}</a>`;
}

function renderLiteral(term: Term, context: RenderContext): string {
  const lexical = `"${escapeLiteral(term.value)}"`;
  const body = `<span class="literal">${escapeHtml(lexical)}</span>`;

  const language = (term as { language?: string }).language;
  if (language) {
    const direction = (term as { direction?: string }).direction;
    const suffix = `@${language}${direction ? `--${direction}` : ""}`;
    return `${body}<span class="lang">${escapeHtml(suffix)}</span>`;
  }

  const datatype = (term as { datatype?: { value: string } }).datatype?.value;
  if (datatype && datatype !== XSD_STRING) {
    return `${body}<span class="datatype">^^${renderNamedNode(datatype, context)}</span>`;
  }
  return body;
}

function renderTerm(
  term: Term,
  context: RenderContext,
  options: { asPredicate?: boolean } = {},
): string {
  switch (term.termType) {
    case "NamedNode":
      return renderNamedNode(term.value, context, options);
    case "BlankNode":
      return `<span class="bnode">_:${escapeHtml(term.value)}</span>`;
    case "Literal":
      return renderLiteral(term, context);
    case "Quad": {
      const inner = term as unknown as Quad;
      return [
        `<span class="triple-term">&lt;&lt;(`,
        renderTerm(inner.subject, context),
        renderTerm(inner.predicate, context, { asPredicate: true }),
        renderTerm(inner.object, context),
        `)&gt;&gt;</span>`,
      ].join(" ");
    }
    default:
      return `<span class="term">${escapeHtml(term.value)}</span>`;
  }
}

type PredicateGroups = Map<string, { predicate: Term; objects: Term[] }>;

function groupByPredicate(
  quads: Quad[],
  pick: "object" | "subject",
): PredicateGroups {
  const groups: PredicateGroups = new Map();
  for (const quad of quads) {
    const key = quad.predicate.value;
    let group = groups.get(key);
    if (!group) {
      group = { predicate: quad.predicate, objects: [] };
      groups.set(key, group);
    }
    const term = pick === "object" ? quad.object : quad.subject;
    if (!group.objects.some((existing) => existing.equals(term))) {
      group.objects.push(term);
    }
  }

  // The class of a resource is what a reader looks for first, so `rdf:type`
  // leads. Turtle writes it as `a`, and the rest keeps the sorted order of
  // the description. A Map preserves insertion order, so moving the entry to
  // the front is enough for every view that iterates these groups.
  const type = groups.get(RDF_TYPE);
  if (!type || groups.size === 1) {
    return groups;
  }
  groups.delete(RDF_TYPE);
  return new Map([[RDF_TYPE, type], ...groups]);
}

/**
 * Renders the statements of one subject as a Turtle block. The output is
 * valid Turtle apart from the markup, so a reader can copy the shape of the
 * data and every identifier stays clickable.
 */
function renderTurtleBlock(
  subject: string,
  quads: Quad[],
  context: RenderContext,
  indent: string,
): string {
  const groups = groupByPredicate(quads, "object");
  const lines: string[] = [`${indent}${renderNamedNode(subject, context)}`];

  const entries = [...groups.values()];
  entries.forEach((group, index) => {
    const terminator = index === entries.length - 1 ? " ." : " ;";
    const predicate = renderTerm(group.predicate, context, {
      asPredicate: true,
    });
    const objects = group.objects.map((object) => renderTerm(object, context));
    if (objects.length === 1) {
      lines.push(`${indent}    ${predicate} ${objects[0]}${terminator}`);
      return;
    }
    lines.push(`${indent}    ${predicate} ${objects[0]} ,`);
    objects.slice(1).forEach((object, objectIndex) => {
      const last = objectIndex === objects.length - 2;
      lines.push(`${indent}        ${object}${last ? terminator : " ,"}`);
    });
  });

  return lines.join("\n");
}

/**
 * Renders one reference table. A reference is a link to another named
 * resource, so literals are left out: they carry no target to follow.
 *
 * The direction decides which end of the statement is the other resource.
 * `outbound` reads the object, `inbound` reads the subject.
 */
function renderReferences(
  quads: Quad[],
  direction: "outbound" | "inbound",
  context: RenderContext,
  heading: string,
  hint: string,
): string {
  const outbound = direction === "outbound";

  // One row for each distinct predicate and target pair. A repeated pair adds
  // nothing for a reader who wants to navigate.
  const rows = new Map<string, string>();
  for (const quad of quads) {
    const other = outbound ? quad.object : quad.subject;
    if (other.termType !== "NamedNode") {
      continue;
    }
    const key = `${quad.predicate.value} ${other.value}`;
    if (rows.has(key)) {
      continue;
    }
    const predicate = renderTerm(quad.predicate, context, {
      asPredicate: true,
    });
    const target = renderTerm(other, context);
    const label = context.labels.get(other.value);
    const labelCell = label
      ? `<span class="ref-label">${escapeHtml(label)}</span>`
      : `<span class="ref-label muted">—</span>`;
    rows.set(
      key,
      `<tr><td class="cell-predicate">${predicate}</td>` +
        `<td class="cell-resource">${target}</td>` +
        `<td class="cell-label">${labelCell}</td></tr>`,
    );
  }

  if (rows.size === 0) {
    return "";
  }

  return `<section class="panel">
      <h2>${escapeHtml(heading)}</h2>
      <p class="hint">${escapeHtml(hint)}</p>
      <table class="references">
        <thead><tr><th>Predicate</th><th>${outbound ? "Object" : "Subject"}</th><th>Label</th></tr></thead>
        <tbody>${[...rows.values()].join("")}</tbody>
      </table>
    </section>`;
}

function renderChangelog(
  history: readonly ChangeEntry[],
  context: RenderContext,
): string {
  if (history.length === 0) {
    return "";
  }

  const rows = history
    .map((entry) => {
      const reified = entry.reified;
      const value = reified
        ? renderTerm(reified.object, context)
        : `<span class="muted">—</span>`;
      const predicate = reified
        ? renderTerm(reified.predicate, context, { asPredicate: true })
        : `<span class="muted">—</span>`;
      const agent = entry.agent
        ? renderTerm(entry.agent, context)
        : `<span class="muted">—</span>`;
      const label = entry.agent
        ? context.labels.get(entry.agent.value)
        : undefined;
      const time = entry.time
        ? `<time datetime="${escapeHtml(entry.time)}">${escapeHtml(entry.time)}</time>`
        : `<span class="muted">unknown</span>`;
      const state = entry.invalidated
        ? `<span class="badge superseded">superseded</span>`
        : `<span class="badge current">current</span>`;
      return `<tr>
        <td class="cell-when">${time}</td>
        <td class="cell-state">${state}</td>
        <td class="cell-predicate">${predicate}</td>
        <td class="cell-resource">${value}</td>
        <td class="cell-label">${agent}${label ? `<span class="ref-label muted"> ${escapeHtml(label)}</span>` : ""}</td>
        <td class="cell-entity">${renderTerm(entry.reifier, context)}</td>
      </tr>`;
    })
    .join("");

  return `<section class="panel">
      <h2>Change history</h2>
      <p class="hint">Reified statements about this resource, newest first. Each entry is one asserted version of a statement.</p>
      <table class="references changelog">
        <thead><tr><th>When</th><th>State</th><th>Predicate</th><th>Value</th><th>By</th><th>Assertion</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </section>`;
}

function renderPrefixHeader(context: RenderContext): string {
  const used = [...context.used].sort((left, right) =>
    left.localeCompare(right),
  );
  if (used.length === 0) {
    return "";
  }
  return used
    .map(
      (prefix) =>
        `<span class="keyword">@prefix</span> <span class="prefix">${escapeHtml(prefix)}:</span> <span class="full">&lt;${escapeHtml(context.prefixes.get(prefix)!)}&gt;</span> .`,
    )
    .join("\n");
}

const STYLE = pageStyle("resource");

export function renderResourceHtml(options: RenderResourceHtmlOptions): string {
  const { description, prefixes, publicBaseIri, datasetId, labels } = options;
  const context: RenderContext = {
    prefixes,
    publicBaseIri,
    labels,
    used: new Set(),
  };

  const label = labels.get(description.iri);
  const heading = label ?? compactIri(description.iri, prefixes).text;

  const types = description.outgoing
    .filter((quad) => quad.predicate.value === RDF_TYPE)
    .map(
      (quad) => `<span class="chip">${renderTerm(quad.object, context)}</span>`,
    )
    .join("");

  // The body is rendered before the prefix header, because rendering is what
  // records which prefixes the page actually uses.
  const sections: string[] = [];

  if (description.outgoing.length > 0) {
    sections.push(`<section class="panel">
      <h2>Statements</h2>
      <pre class="turtle">${renderTurtleBlock(description.iri, description.outgoing, context, "")}</pre>
    </section>`);
  }

  if (description.asGraph.length > 0) {
    const bySubject = new Map<string, Quad[]>();
    for (const quad of description.asGraph) {
      const list = bySubject.get(quad.subject.value) ?? [];
      list.push(quad);
      bySubject.set(quad.subject.value, list);
    }
    const blocks = [...bySubject]
      .map(([subject, quads]) =>
        renderTurtleBlock(subject, quads, context, "    "),
      )
      .join("\n\n");
    sections.push(`<section class="panel">
      <h2>Named graph content</h2>
      <p class="hint">This identifier names a graph. These are its statements.</p>
      <pre class="turtle">${renderNamedNode(description.iri, context)} {
${blocks}
}</pre>
    </section>`);
  }

  const changelog = renderChangelog(options.history, context);
  if (changelog) {
    sections.push(changelog);
  }

  const inbound = renderReferences(
    description.incoming,
    "inbound",
    context,
    "Inbound references",
    "Resources elsewhere in the dataset that point at this resource.",
  );
  if (inbound) {
    sections.push(inbound);
  }

  if (sections.length === 0) {
    sections.push(
      `<section class="panel"><div class="empty">The dataset contains no statements about this resource.</div></section>`,
    );
  }

  const prefixHeader = renderPrefixHeader(context);
  if (options.blob) {
    // Only an image can be shown inline. Every other format gets the same link,
    // because a browser that cannot render an IFC downloads it, which is the
    // right outcome for a distribution either way.
    const preview = options.blob.mediaType.startsWith("image/")
      ? `<a href="?format=blob"><img class="blob-preview" src="?format=blob" alt="${escapeHtml(heading)}"></a>`
      : "";
    sections.unshift(`<section class="panel">
      <h2>File</h2>
      ${preview}
      <p><a href="?format=blob" download>${escapeHtml(options.blob.mediaType)}</a> · ${formatByteSize(options.blob.byteSize)}</p>
    </section>`);
  }

  const body = prefixHeader
    ? `<section class="panel">
        <h2>Prefixes</h2>
        <pre class="turtle prefix-block">${prefixHeader}</pre>
      </section>${sections.join("")}`
    : sections.join("");

  const formats = [
    // A resource the dataset does not mention has no node to highlight.
    ...(description.empty
      ? []
      : [
          `<a class="graph-link" href="${escapeHtml(graphViewHref(description.iri))}">Show in graph</a>`,
        ]),
    ...(options.blob
      ? [
          `<a href="?format=blob" rel="alternate" type="${escapeHtml(options.blob.mediaType)}">File</a>`,
        ]
      : []),
    ...REPRESENTATIONS.filter(
      (representation) => representation.kind !== "html",
    ).map(
      (representation) =>
        `<a href="?format=${representation.id}" rel="alternate" type="${representation.mediaType}">${escapeHtml(representation.label)}</a>`,
    ),
  ].join("");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(heading)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
  <header class="resource">
    <h1>${escapeHtml(heading)}</h1>
    <div class="identifier">${escapeHtml(description.iri)}</div>
    ${types ? `<div class="types">${types}</div>` : ""}
    <nav class="formats">${formats}</nav>
  </header>
  ${body}
  <footer>
    Dataset <strong>${escapeHtml(datasetId)}</strong> ·
    <a href="/sparql?query=${encodeURIComponent(`DESCRIBE <${description.iri}>`)}">SPARQL DESCRIBE</a> ·
    <a href="/health">Gateway health</a>
  </footer>
</main>
</body>
</html>`;
}
