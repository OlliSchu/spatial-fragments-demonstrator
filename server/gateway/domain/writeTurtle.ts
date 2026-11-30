import type { Quad, Term } from "oxigraph";

import { compactIri } from "./compactIri.js";

const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const XSD_STRING = "http://www.w3.org/2001/XMLSchema#string";

function escapeLiteral(value: string): string {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t");
}

interface WriteContext {
  prefixes: Map<string, string>;
  used: Set<string>;
  /** Set when a term needs RDF 1.2, so the writer can emit the version line. */
  requiresRdf12: boolean;
}

function writeIri(iri: string, context: WriteContext): string {
  const compact = compactIri(iri, context.prefixes);
  if (compact.prefix) {
    context.used.add(compact.prefix);
  }
  return compact.text;
}

function writeTerm(
  term: Term,
  context: WriteContext,
  options: { asPredicate?: boolean } = {},
): string {
  switch (term.termType) {
    case "NamedNode":
      return options.asPredicate && term.value === RDF_TYPE
        ? "a"
        : writeIri(term.value, context);
    case "BlankNode":
      return `_:${term.value}`;
    case "Literal": {
      const lexical = `"${escapeLiteral(term.value)}"`;
      const language = (term as { language?: string }).language;
      if (language) {
        const direction = (term as { direction?: string }).direction;
        if (direction) {
          context.requiresRdf12 = true;
          return `${lexical}@${language}--${direction}`;
        }
        return `${lexical}@${language}`;
      }
      const datatype = (term as { datatype?: { value: string } }).datatype
        ?.value;
      return datatype && datatype !== XSD_STRING
        ? `${lexical}^^${writeIri(datatype, context)}`
        : lexical;
    }
    case "Quad": {
      context.requiresRdf12 = true;
      const inner = term as unknown as Quad;
      const subject = writeTerm(inner.subject, context);
      const predicate = writeTerm(inner.predicate, context, {
        asPredicate: true,
      });
      const object = writeTerm(inner.object, context);
      return `<<( ${subject} ${predicate} ${object} )>>`;
    }
    default:
      return term.value;
  }
}

function writeSubjectBlock(
  quads: Quad[],
  context: WriteContext,
  indent: string,
): string {
  const groups = new Map<string, { predicate: Term; objects: Term[] }>();
  for (const quad of quads) {
    let group = groups.get(quad.predicate.value);
    if (!group) {
      group = { predicate: quad.predicate, objects: [] };
      groups.set(quad.predicate.value, group);
    }
    if (!group.objects.some((existing) => existing.equals(quad.object))) {
      group.objects.push(quad.object);
    }
  }

  const lines = [`${indent}${writeTerm(quads[0]!.subject, context)}`];
  const entries = [...groups.values()];
  entries.forEach((group, index) => {
    const terminator = index === entries.length - 1 ? " ." : " ;";
    const predicate = writeTerm(group.predicate, context, {
      asPredicate: true,
    });
    const objects = group.objects.map((object) => writeTerm(object, context));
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

function groupBySubject(quads: Quad[]): Map<string, Quad[]> {
  const groups = new Map<string, Quad[]>();
  for (const quad of quads) {
    const list = groups.get(quad.subject.value) ?? [];
    list.push(quad);
    groups.set(quad.subject.value, list);
  }
  return groups;
}

/**
 * Serializes quads as Turtle or TriG with the dataset prefixes.
 *
 * Oxigraph writes correct but fully expanded documents. This writer keeps the
 * prefixes of the source data, which is what makes a downloaded
 * representation as readable as the file that the author wrote. It also emits
 * the RDF 1.2 version line when a triple term or a directional literal needs
 * it.
 */
export function writeTurtle(
  quads: Quad[],
  prefixes: Map<string, string>,
  options: { dataset?: boolean } = {},
): string {
  const context: WriteContext = {
    prefixes,
    used: new Set(),
    requiresRdf12: false,
  };

  const defaultGraphQuads: Quad[] = [];
  const namedGraphs = new Map<string, Quad[]>();
  for (const quad of quads) {
    if (options.dataset && quad.graph.termType !== "DefaultGraph") {
      const list = namedGraphs.get(quad.graph.value) ?? [];
      list.push(quad);
      namedGraphs.set(quad.graph.value, list);
      continue;
    }
    defaultGraphQuads.push(quad);
  }

  const sections: string[] = [];
  for (const [, subjectQuads] of groupBySubject(defaultGraphQuads)) {
    sections.push(writeSubjectBlock(subjectQuads, context, ""));
  }
  for (const [graph, graphQuads] of namedGraphs) {
    const blocks = [...groupBySubject(graphQuads)]
      .map(([, subjectQuads]) =>
        writeSubjectBlock(subjectQuads, context, "    "),
      )
      .join("\n\n");
    sections.push(`${writeIri(graph, context)} {\n${blocks}\n}`);
  }

  if (sections.length === 0) {
    return "";
  }

  // The header is built last, because writing the body is what records the
  // prefixes that the document actually uses.
  const declarations = [...context.used]
    .sort((left, right) => left.localeCompare(right))
    .map((prefix) => `@prefix ${prefix}: <${context.prefixes.get(prefix)!}> .`);
  const header = context.requiresRdf12
    ? ['VERSION "1.2"', "", ...declarations]
    : declarations;

  return `${header.join("\n")}\n\n${sections.join("\n\n")}\n`;
}
