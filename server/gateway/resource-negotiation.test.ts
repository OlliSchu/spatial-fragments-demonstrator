import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { namedNode, Store } from "oxigraph";

import { createGraphGatewayApp, negotiateRepresentation } from "./index.js";
import { writeProjectJson } from "./projectFixture.test-support.js";

// The topic carries the current status, and the change history keeps the
// prior one. The prior triple is deliberately no longer asserted, which is
// what a term lookup cannot find.
const turtle = `@prefix bcf: <http://localhost:4000/scene/bcf/> .
@prefix bcfOWL: <https://w3id.org/bcfOWL#> .
@prefix dcterms: <http://purl.org/dc/terms/> .
@prefix foaf: <http://xmlns.com/foaf/0.1/> .
@prefix prov: <http://www.w3.org/ns/prov#> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

bcf:topic_one a bcfOWL:Topic ;
  dcterms:title "Inspect the north facade" ;
  dcterms:description "A synthetic topic."@en ;
  bcfOWL:hasTopicStatus bcf:status_in_progress .

bcf:status_open a bcfOWL:TopicStatus ;
  dcterms:title "Open" .

bcf:status_in_progress a bcfOWL:TopicStatus ;
  dcterms:title "In progress" .

bcf:comment_one a bcfOWL:Comment ;
  bcfOWL:hasTopic bcf:topic_one .

bcf:author_one a prov:Person ;
  foaf:name "Anna Keller" .

bcf:assertion_current a prov:Entity ;
  rdf:reifies <<( bcf:topic_one bcfOWL:hasTopicStatus bcf:status_in_progress )>> ;
  prov:wasGeneratedBy bcf:change_current ;
  prov:wasRevisionOf bcf:assertion_prior .

bcf:assertion_prior a prov:Entity ;
  rdf:reifies <<( bcf:topic_one bcfOWL:hasTopicStatus bcf:status_open )>> ;
  prov:wasGeneratedBy bcf:change_prior ;
  prov:wasInvalidatedBy bcf:change_current .

bcf:change_prior a prov:Activity ;
  prov:wasAssociatedWith bcf:author_one ;
  prov:endedAtTime "2026-07-16T08:48:05Z"^^xsd:dateTime .

bcf:change_current a prov:Activity ;
  prov:wasAssociatedWith bcf:author_one ;
  prov:endedAtTime "2026-07-16T08:48:17Z"^^xsd:dateTime .
`;

const trig = `@prefix bcf: <http://localhost:4000/scene/bcf/> .
@prefix dcterms: <http://purl.org/dc/terms/> .

bcf:provenance_graph { bcf:topic_one dcterms:modified "2026-07-16" . }
`;

async function fixture(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "graph-gateway-resource-"));
  await mkdir(path.join(root, "rdf"));
  await writeFile(path.join(root, "rdf", "bcf.ttl"), turtle);
  await writeFile(path.join(root, "rdf", "provenance.trig"), trig);
  await writeProjectJson(root, ["rdf/bcf.ttl", "rdf/provenance.trig"]);
  return root;
}

async function listen(app: unknown): Promise<{
  server: http.Server;
  baseUrl: string;
}> {
  const server = http.createServer(app as never);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return { server, baseUrl: `http://127.0.0.1:${address.port}` };
}

async function stop(server: http.Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

const TOPIC = "/scene/bcf/topic_one";

test("negotiates representations for a dereferenced resource", async (t) => {
  const projectDir = await fixture();
  // The public base IRI matches the identifiers in the fixture, so a request
  // path resolves to the IRI that the dataset actually uses.
  const { app } = await createGraphGatewayApp({
    projectDir,
    publicBaseIri: "http://localhost:4000/",
  });
  const { server, baseUrl } = await listen(app);
  t.after(() => stop(server));

  await t.test("returns HTML to a browser", async () => {
    const response = await fetch(`${baseUrl}${TOPIC}`, {
      headers: {
        accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /text\/html/u);
    assert.equal(response.headers.get("vary"), "Accept");

    const body = await response.text();
    // The label becomes the page title, and every local identifier is a link.
    assert.match(body, /<title>Inspect the north facade<\/title>/u);
    assert.match(
      body,
      /href="http:\/\/localhost:4000\/scene\/bcf\/status_in_progress"/u,
    );
    assert.match(
      body,
      /title="In progress — http:\/\/localhost:4000\/scene\/bcf\/status_in_progress"/u,
    );
    // The prefix header lists only the prefixes that the page uses.
    assert.match(body, /@prefix<\/span> <span class="prefix">bcfOWL:/u);
    assert.match(body, /Inbound references/u);
    assert.match(
      body,
      /href="http:\/\/localhost:4000\/scene\/bcf\/comment_one"/u,
    );
  });

  await t.test("puts the class first in the Turtle block", async () => {
    const response = await fetch(`${baseUrl}${TOPIC}`, {
      headers: { accept: "text/html" },
    });
    const body = await response.text();
    const block = body.slice(
      body.indexOf("<h2>Statements"),
      body.indexOf("</pre>", body.indexOf("<h2>Statements")),
    );

    // `a bcfOWL:Topic` leads, even though `bcfOWL:hasTopicStatus` and
    // `dcterms:title` sort before `rdf:type`. Each predicate is matched as
    // rendered markup, because a bare name also occurs in the link tooltips.
    const type = block.indexOf('class="keyword">a</span>');
    assert.ok(type > 0, "the Turtle block must render rdf:type as `a`");
    for (const predicate of ["hasTopicStatus", "title", "description"]) {
      const at = block.indexOf(`<span class="local">${predicate}</span>`);
      assert.ok(at > 0, `the block must render ${predicate}`);
      assert.ok(type < at, `the class must come before ${predicate}`);
    }
  });

  await t.test("lists inbound references with labels", async () => {
    const response = await fetch(`${baseUrl}${TOPIC}`, {
      headers: { accept: "text/html" },
    });
    const body = await response.text();

    const inbound = body.slice(body.indexOf("Inbound references"));
    // The comment points at the topic directly, so it is an inbound
    // reference. The reifying assertions mention the topic inside a triple
    // term, so they belong to the change history instead.
    assert.match(inbound, /comment_one/u);
    assert.doesNotMatch(inbound, /assertion_current/u);
  });

  await t.test("shows the reified statements as a change history", async () => {
    const response = await fetch(`${baseUrl}${TOPIC}`, {
      headers: { accept: "text/html" },
    });
    const body = await response.text();
    const changelog = body.slice(
      body.indexOf("Change history"),
      body.indexOf("Inbound references"),
    );

    // Both versions appear, including the prior one whose reified triple the
    // dataset no longer asserts.
    assert.match(changelog, /status_in_progress/u);
    assert.match(changelog, /status_open/u);

    // The newest entry comes first and is the one that is not invalidated.
    assert.ok(
      changelog.indexOf("2026-07-16T08:48:17Z") <
        changelog.indexOf("2026-07-16T08:48:05Z"),
      "the change history must be sorted newest first",
    );
    assert.match(changelog, /badge current/u);
    assert.match(changelog, /badge superseded/u);

    // The activity behind each entry resolves to a time and an agent.
    assert.match(changelog, /<time datetime="2026-07-16T08:48:17Z">/u);
    assert.match(changelog, /author_one/u);
  });

  await t.test(
    "returns HTML when the client sends no Accept header",
    async () => {
      const response = await fetch(`${baseUrl}${TOPIC}`, {
        headers: { accept: "" },
      });
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-type") ?? "", /text\/html/u);
    },
  );

  await t.test("returns prefixed Turtle that parses back", async () => {
    const response = await fetch(`${baseUrl}${TOPIC}`, {
      headers: { accept: "text/turtle" },
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /text\/turtle/u);

    const body = await response.text();
    assert.match(
      body,
      /@prefix bcf: <http:\/\/localhost:4000\/scene\/bcf\/> \./u,
    );
    assert.match(body, /bcf:topic_one/u);
    assert.match(body, /dcterms:title "Inspect the north facade"/u);
    assert.match(body, /"A synthetic topic\."@en/u);

    const store = new Store();
    store.load(body, { format: "text/turtle" });
    assert.ok(store.size >= 4);
  });

  await t.test("serves every advertised RDF representation", async () => {
    const cases: Array<[string, RegExp]> = [
      ["application/trig", /application\/trig/u],
      ["application/rdf+xml", /application\/rdf\+xml/u],
      ["application/ld+json", /application\/ld\+json/u],
      ["application/n-triples", /application\/n-triples/u],
      ["application/n-quads", /application\/n-quads/u],
    ];
    for (const [accept, expected] of cases) {
      const response = await fetch(`${baseUrl}${TOPIC}`, {
        headers: { accept },
      });
      assert.equal(response.status, 200, accept);
      assert.match(response.headers.get("content-type") ?? "", expected);
      assert.ok((await response.text()).length > 0, accept);
    }
  });

  await t.test("degrades JSON-LD instead of failing on RDF 1.2", async () => {
    const response = await fetch(`${baseUrl}${TOPIC}`, {
      headers: { accept: "application/ld+json" },
    });
    // JSON-LD has no triple term syntax, so the reifying statements are
    // omitted and the rest of the description is still served.
    assert.equal(response.status, 200);
    assert.match(response.headers.get("warning") ?? "", /RDF 1\.2 triple/u);

    const body = (await response.json()) as unknown;
    assert.ok(JSON.stringify(body).includes("Inspect the north facade"));
    assert.ok(!JSON.stringify(body).includes("reifies"));
  });

  await t.test("honours quality values", async () => {
    const response = await fetch(`${baseUrl}${TOPIC}`, {
      headers: { accept: "text/html;q=0.3, text/turtle;q=0.9" },
    });
    assert.match(response.headers.get("content-type") ?? "", /text\/turtle/u);
  });

  await t.test(
    "supports the format parameter and file extensions",
    async () => {
      const parameter = await fetch(`${baseUrl}${TOPIC}?format=trig`, {
        headers: { accept: "text/html" },
      });
      assert.match(
        parameter.headers.get("content-type") ?? "",
        /application\/trig/u,
      );

      const extension = await fetch(`${baseUrl}${TOPIC}.ttl`, {
        headers: { accept: "text/html" },
      });
      assert.equal(extension.status, 200);
      assert.match(
        extension.headers.get("content-type") ?? "",
        /text\/turtle/u,
      );
    },
  );

  await t.test("keeps RDF 1.2 triple terms in Turtle", async () => {
    const response = await fetch(`${baseUrl}/scene/bcf/assertion_current`, {
      headers: { accept: "text/turtle" },
    });
    assert.equal(response.status, 200);
    const body = await response.text();
    assert.match(body, /^VERSION "1\.2"/u);
    assert.match(body, /rdf:reifies <<\(/u);

    const store = new Store();
    store.load(body, { format: "text/turtle" });
    assert.ok(store.size > 0);
  });

  await t.test(
    "serves the reifying statements with the resource itself",
    async () => {
      const response = await fetch(`${baseUrl}${TOPIC}`, {
        headers: { accept: "text/turtle" },
      });
      const body = await response.text();

      // Both reified versions travel with the topic, so a client that
      // dereferences the topic receives its change history as RDF.
      assert.match(body, /bcf:assertion_current/u);
      assert.match(body, /bcf:assertion_prior/u);
      assert.match(body, /rdf:reifies <<\( bcf:topic_one/u);
      assert.match(body, /bcfOWL:hasTopicStatus bcf:status_open \)>>/u);

      const store = new Store();
      store.load(body, { format: "text/turtle" });
      // The reified triple of the prior version is not asserted, so the
      // topic still has exactly one status.
      assert.equal(
        store.match(
          namedNode("http://localhost:4000/scene/bcf/topic_one"),
          namedNode("https://w3id.org/bcfOWL#hasTopicStatus"),
          null,
          null,
        ).length,
        1,
      );
    },
  );

  await t.test("serves the content of a named graph", async () => {
    const response = await fetch(`${baseUrl}/scene/bcf/provenance_graph`, {
      headers: { accept: "application/trig" },
    });
    assert.equal(response.status, 200);
    const body = await response.text();
    assert.match(body, /bcf:provenance_graph \{/u);
    assert.match(body, /dcterms:modified "2026-07-16"/u);
  });

  await t.test("rejects a media type it cannot produce", async () => {
    const response = await fetch(`${baseUrl}${TOPIC}`, {
      headers: { accept: "image/png" },
    });
    assert.equal(response.status, 406);
  });

  await t.test("rejects an unknown format parameter", async () => {
    const response = await fetch(`${baseUrl}${TOPIC}?format=yaml`);
    assert.equal(response.status, 400);
    assert.match(JSON.stringify(await response.json()), /Unsupported format/u);
  });

  await t.test("reports an unknown resource", async () => {
    const html = await fetch(`${baseUrl}/scene/bcf/topic_missing`, {
      headers: { accept: "text/html" },
    });
    assert.equal(html.status, 404);
    assert.match(await html.text(), /no statements about this resource/u);

    const turtleResponse = await fetch(`${baseUrl}/scene/bcf/topic_missing`, {
      headers: { accept: "text/turtle" },
    });
    assert.equal(turtleResponse.status, 404);
  });

  await t.test("does not shadow the operational endpoints", async () => {
    assert.equal((await fetch(`${baseUrl}/health`)).status, 200);
    const sparql = new URL(`${baseUrl}/sparql`);
    sparql.searchParams.set("query", "ASK {}");
    assert.equal((await fetch(sparql)).status, 200);
  });
});

test("selects a representation from an Accept header", () => {
  const html = negotiateRepresentation({ accept: "text/html" });
  assert.equal(html?.id, "html");

  // A wildcard means the client has no preference, so the server preference
  // decides and HTML wins.
  assert.equal(negotiateRepresentation({ accept: "*/*" })?.id, "html");
  assert.equal(negotiateRepresentation({})?.id, "html");

  assert.equal(
    negotiateRepresentation({ accept: "application/trig" })?.id,
    "trig",
  );
  // An explicit format parameter overrules the Accept header.
  assert.equal(
    negotiateRepresentation({ accept: "text/html", format: "turtle" })?.id,
    "turtle",
  );
  // A media type that the gateway cannot produce yields no representation.
  assert.equal(negotiateRepresentation({ accept: "image/png" }), undefined);
  // A zero quality value excludes a media type.
  assert.equal(negotiateRepresentation({ accept: "text/html;q=0" }), undefined);
});
