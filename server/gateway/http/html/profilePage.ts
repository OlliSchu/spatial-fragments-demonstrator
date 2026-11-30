import { pageStyle } from "./pageStyle.js";
import { namedNode, type Store } from "oxigraph";

import type { LoadedProfile } from "../../domain/profiles.js";

const PROF = "http://www.w3.org/ns/dx/prof/";
const DCTERMS = "http://purl.org/dc/terms/";
const RDFS = "http://www.w3.org/2000/01/rdf-schema#";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Renders a description that was written as prose, keeping its paragraphs. */
function renderProse(value: string): string {
  return value
    .split(/\n\s*\n/u)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => {
      // A profile description embeds short RDF and SPARQL examples as indented
      // blocks. Keeping them monospaced is what makes them readable.
      if (/^ {4}/u.test(paragraph) || paragraph.includes("\n    ")) {
        return `<pre>${escapeHtml(paragraph.replace(/^ {4}/gmu, ""))}</pre>`;
      }
      return `<p>${escapeHtml(paragraph)}</p>`;
    })
    .join("");
}

function objectsOf(store: Store, subject: string, predicate: string) {
  return store
    .match(namedNode(subject), namedNode(predicate), null, null)
    .map((match) => match.object);
}

function literalOf(
  store: Store,
  subject: string,
  predicate: string,
): string | undefined {
  for (const term of objectsOf(store, subject, predicate)) {
    if (term.termType === "Literal") {
      return term.value;
    }
  }
  return undefined;
}

const STYLE = pageStyle("profile");

/** Renders one profile as a readable page, backed by the same RDF it serves. */
export function renderProfileHtml(options: {
  profile: LoadedProfile;
  store: Store;
  byToken: Map<string, LoadedProfile>;
}): string {
  const { profile, store } = options;

  const descriptors = objectsOf(store, profile.iri, `${PROF}hasResource`)
    .filter((term) => term.termType === "NamedNode")
    .map((term) => {
      const iri = term.value;
      const role = objectsOf(store, iri, `${PROF}hasRole`)[0]?.value;
      const artifacts = objectsOf(store, iri, `${PROF}hasArtifact`).map(
        (artifact) => artifact.value,
      );
      return {
        iri,
        title: literalOf(store, iri, `${DCTERMS}title`) ?? iri,
        description: literalOf(store, iri, `${DCTERMS}description`),
        role: role ? role.split(/[#/]/u).filter(Boolean).pop() : undefined,
        artifacts,
        seeAlso: objectsOf(store, iri, `${RDFS}seeAlso`).map(
          (term) => term.value,
        ),
      };
    })
    .sort((left, right) => left.title.localeCompare(right.title));

  const cards = descriptors
    .map(
      (descriptor) => `<div class="card">
      <h3>${escapeHtml(descriptor.title)}${
        descriptor.role
          ? `<span class="role">${escapeHtml(descriptor.role)}</span>`
          : ""
      }</h3>
      ${descriptor.description ? renderProse(descriptor.description) : ""}
      ${
        descriptor.artifacts.length
          ? `<ul class="artifacts">${descriptor.artifacts
              .map(
                (artifact) =>
                  `<li><a href="${escapeHtml(artifact)}">${escapeHtml(artifact)}</a></li>`,
              )
              .join("")}</ul>`
          : ""
      }
      ${
        descriptor.seeAlso.length
          ? `<ul class="artifacts">${descriptor.seeAlso
              .map(
                (link) =>
                  `<li><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></li>`,
              )
              .join("")}</ul>`
          : ""
      }
    </div>`,
    )
    .join("");

  const builds = profile.isProfileOf.length
    ? `<p class="builds">Builds on ${profile.isProfileOf
        .map((token) => {
          const parent = options.byToken.get(token);
          return parent
            ? `<a href="${escapeHtml(parent.iri)}">${escapeHtml(parent.title)}</a>`
            : escapeHtml(token);
        })
        .join(", ")}. Everything those profiles require also applies here.</p>`
    : "";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(profile.title)}</title>
<link rel="alternate" type="text/turtle" href="?format=turtle">
<style>${STYLE}</style>
</head>
<body>
<main>
  <header class="profile">
    <h1>${escapeHtml(profile.title)}</h1>
    <div class="identifier">${escapeHtml(profile.iri)}</div>
    ${profile.description ? `<p class="lede">${escapeHtml(profile.description)}</p>` : ""}
    ${builds}
    <nav class="formats">
      <a href="?format=turtle">Turtle</a>
      <a href="?format=jsonld">JSON-LD</a>
      <a href="/profiles">All profiles</a>
      <a href="/">Overview</a>
      <a href="/graph-view">Graph view</a>
    </nav>
  </header>
  <h2>Conventions</h2>
  ${cards || `<p class="lede">This profile declares no resources.</p>`}
  <footer>
    Declare conformance with
    <span class="identifier">dcterms:conformsTo &lt;${escapeHtml(profile.iri)}&gt;</span>.
    A declaration is not proof: validate against the linked shapes.
  </footer>
</main>
</body>
</html>`;
}
