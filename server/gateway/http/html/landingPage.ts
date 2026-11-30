import { pageStyle } from "./pageStyle.js";
import type { LoadedProfile } from "../../domain/profiles.js";

export interface RenderLandingOptions {
  publicBaseIri: string;
  datasetId: string;
  quadCount: number;
  rdfFileCount: number;
  profiles: LoadedProfile[];
  /** One example identifier of the dataset, used for the walk-through links. */
  exampleIri?: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const STYLE = pageStyle("landing");

/**
 * Renders the entry point of the deployment. A consumer that arrives at the
 * base IRI must be able to learn, without reading the repository, what the
 * graph contains, which conventions apply, and where the machine-readable
 * statement of each convention is.
 */
export function renderLandingHtml(options: RenderLandingOptions): string {
  const { publicBaseIri, datasetId, quadCount, rdfFileCount, profiles } =
    options;

  const profileCards = profiles
    .map((profile) => {
      const builds = profile.isProfileOf.length
        ? `<p class="builds">Builds on ${profile.isProfileOf
            .map((token) => `<span class="token">${escapeHtml(token)}</span>`)
            .join(", ")}</p>`
        : "";
      return `<div class="card">
        <h3><a href="${escapeHtml(profile.iri)}">${escapeHtml(profile.title)}</a></h3>
        <div class="token">${escapeHtml(profile.iri)}</div>
        ${profile.description ? `<p>${escapeHtml(profile.description)}</p>` : ""}
        ${builds}
      </div>`;
    })
    .join("");

  const example = options.exampleIri;
  const exampleBlock = example
    ? `<p>Every identifier in the dataset dereferences. Open one and follow the
       links from there:</p>
       <pre><a href="${escapeHtml(example)}">${escapeHtml(example)}</a></pre>`
    : "";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Spatial Fragments Demonstrator graph gateway</title>
<link rel="alternate" type="text/turtle" href="/?format=turtle">
<style>${STYLE}</style>
</head>
<body>
<main>
  <header class="site">
    <h1>Spatial Fragments Demonstrator graph gateway</h1>
    <p class="lede">A read-only Linked Data and SPARQL endpoint over one
    authoritative RDF dataset. This page states what the graph contains and
    which conventions you must know to read it correctly.</p>
    <div class="facts">
      <span>Dataset <strong>${escapeHtml(datasetId)}</strong></span>
      <span>Quads <strong>${quadCount.toLocaleString("en")}</strong></span>
      <span>Source files <strong>${rdfFileCount}</strong></span>
      <span>Base IRI <strong>${escapeHtml(publicBaseIri)}</strong></span>
    </div>
    <nav class="formats">
      <a href="/graph-view">Graph view</a>
      <a href="/?format=turtle">This page as Turtle</a>
      <a href="/sparql">Service description</a>
      <a href="/profiles">Profiles</a>
      <a href="/health">Health</a>
    </nav>
  </header>

  <section class="panel">
    <h2>How to use it</h2>
    <p>Two interfaces read the same dataset.</p>
    <table>
      <thead><tr><th>Route</th><th>What it does</th></tr></thead>
      <tbody>
        <tr><td><code>GET /</code></td><td>This page. As RDF it returns the service description.</td></tr>
        <tr><td><code>GET /sparql?query=…</code></td><td>SPARQL 1.1 query. Without a query parameter it returns the service description.</td></tr>
        <tr><td><code>POST /sparql</code></td><td>SPARQL Protocol query forms.</td></tr>
        <tr><td><code>GET /profiles</code></td><td>The profile index. Each profile dereferences.</td></tr>
        <tr><td><code>GET /graph-view</code></td><td>Shows the dataset as an interactive node-link diagram. <code>?select=</code> highlights one identifier. <code>?focus=</code> limits the diagram to its neighborhood.</td></tr>
        <tr><td><code>GET /&lt;identifier&gt;</code></td><td>Dereferences one identifier of the dataset.</td></tr>
        <tr><td><code>GET /health</code></td><td>The loaded snapshot and quad count.</td></tr>
      </tbody>
    </table>
    ${exampleBlock}
    <p>Content negotiation follows <code>Accept</code>. A <code>?format=</code>
    parameter or a filename extension overrides it. Available formats are
    <code>html</code>, <code>turtle</code>, <code>trig</code>,
    <code>rdfxml</code>, <code>jsonld</code>, <code>ntriples</code>, and
    <code>nquads</code>.</p>
  </section>

  <section class="panel">
    <h2>Rules you must know</h2>

    <h3>Named graphs carry meaning</h3>
    <p>Do not flatten the dataset into one default graph. The default graph
    holds the asserted current state. A named graph holds statements whose
    scope is the graph itself, and its identifier dereferences to its
    content.</p>

    <h3>The data is RDF 1.2</h3>
    <p>Statements about statements use <code>rdf:reifies</code> with a triple
    term. The Turtle and TriG documents carry a <code>VERSION "1.2"</code>
    directive, so an RDF 1.1 parser will reject them.</p>
    <div class="note">No published JSON-LD version can express a triple term.
    A JSON-LD response omits the reifying statements and sets a
    <code>Warning</code> header. Use Turtle, TriG, N-Triples, N-Quads, or
    RDF/XML to receive them.</div>

    <h3>Asserted triples are the current state</h3>
    <p>A triple term is an RDF term, never an asserted triple, so it never
    matches a plain pattern. Read current state from the asserted triples.
    Read history from the reifying entities. Do not mix the two in one basic
    graph pattern.</p>
    <pre><span class="comment"># current status</span>
SELECT ?status WHERE { ?topic bcfOWL:hasTopicStatus ?status }

<span class="comment"># status history, with the time and agent of each change</span>
SELECT ?value ?time ?agent WHERE {
  ?assertion rdf:reifies &lt;&lt;( ?topic bcfOWL:hasTopicStatus ?value )&gt;&gt; ;
             prov:wasGeneratedBy ?activity .
  ?activity prov:endedAtTime ?time ; prov:wasAssociatedWith ?agent .
}</pre>
    <p>The time and the agent live on the PROV activity, not on the reifying
    entity. An entity marked <code>prov:wasInvalidatedBy</code> is
    superseded.</p>

    <h3>Writes are append-only, and currently closed</h3>
    <p>The endpoint parses every operation with a SPARQL 1.2 parser and
    rejects updates with status <code>501</code>. Updates stay unavailable
    until the mutation pipeline provides authorization, SHACL validation,
    provenance, and commits.</p>
  </section>

  <section class="panel">
    <h2>Constraints</h2>
    <p>Structure is validated with SHACL, not with OWL. OWL cardinality
    infers rather than validates under the open-world assumption, so
    cardinality, mutual exclusion, and controlled-vocabulary rules live in the
    shapes.</p>
    <p>The shapes target the BCF coordination layer only. A picture and its
    capture are unconstrained until a viewpoint references them. Each profile
    below links the shapes that apply to it.</p>
    <div class="note">A profile declaration says what the data intends to be.
    It is not proof. Run <code>npm run dataset:validate</code> to check
    conformance against the shapes.</div>
  </section>

  <section class="panel">
    <h2>Profiles</h2>
    <p>Each profile is a machine-readable statement of one set of conventions.
    They compose: a dataset conforms to several at once. Dereference any of
    them for the full description.</p>
    ${profileCards}
  </section>

  <footer>
    Dataset <strong>${escapeHtml(datasetId)}</strong> ·
    <a href="/sparql">SPARQL endpoint</a> ·
    <a href="/health">Gateway health</a>
  </footer>
</main>
</body>
</html>`;
}
