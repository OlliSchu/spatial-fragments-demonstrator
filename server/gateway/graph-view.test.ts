import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Store } from "oxigraph";

import { createGraphGatewayApp } from "./index.js";
import { buildGraphView } from "./domain/graphView.js";
import { writeProjectJson } from "./projectFixture.test-support.js";

const turtle = `@prefix bcf: <http://localhost:4000/scene/bcf/> .
@prefix bcfOWL: <https://w3id.org/bcfOWL#> .
@prefix dcat: <http://www.w3.org/ns/dcat#> .
@prefix dcterms: <http://purl.org/dc/terms/> .
@prefix prov: <http://www.w3.org/ns/prov#> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
@prefix unit: <http://qudt.org/vocab/unit/> .
@prefix qudt: <http://qudt.org/schema/qudt/> .

bcf:topic_one a bcfOWL:Topic ;
  dcterms:title "Inspect the north facade" ;
  bcfOWL:hasTopicStatus bcf:status_open ;
  qudt:hasUnit unit:M .

bcf:topic_two a bcfOWL:Topic ;
  bcfOWL:hasTopicStatus bcf:status_open .

bcf:status_open a bcfOWL:TopicStatus ;
  dcterms:title "Open" .

bcf:assertion a prov:Entity ;
  rdf:reifies <<( bcf:topic_one bcfOWL:hasTopicStatus bcf:status_open )>> ;
  prov:wasGeneratedBy bcf:change_new ;
  prov:wasRevisionOf bcf:old_assertion .

# The former status is no longer asserted. Only its reifier records it.
bcf:old_assertion a prov:Entity ;
  rdf:reifies <<( bcf:topic_one bcfOWL:hasTopicStatus bcf:status_closed )>> ;
  prov:wasGeneratedBy bcf:change_old ;
  prov:wasInvalidatedBy bcf:change_new .

bcf:change_old a prov:Activity ;
  prov:wasAssociatedWith bcf:author ;
  prov:endedAtTime "2026-07-16T08:48:05Z"^^<http://www.w3.org/2001/XMLSchema#dateTime> .

bcf:change_new a prov:Activity ;
  prov:wasAssociatedWith bcf:author ;
  prov:endedAtTime "2026-07-16T08:48:17Z"^^<http://www.w3.org/2001/XMLSchema#dateTime> .

bcf:author a prov:Person .

bcf:untyped dcterms:relation bcf:topic_one .

bcf:distribution dcat:downloadURL <http://localhost:4000/assets/plans/plan.png> .

bcf:type_assertion a prov:Entity ;
  rdf:reifies <<( bcf:topic_two rdf:type bcfOWL:Topic )>> .
`;

const PREFIXES = new Map([
  ["bcf", "http://localhost:4000/scene/bcf/"],
  ["bcfOWL", "https://w3id.org/bcfOWL#"],
  ["dcat", "http://www.w3.org/ns/dcat#"],
  ["dcterms", "http://purl.org/dc/terms/"],
  ["prov", "http://www.w3.org/ns/prov#"],
  ["rdf", "http://www.w3.org/1999/02/22-rdf-syntax-ns#"],
  ["qudt", "http://qudt.org/schema/qudt/"],
  ["unit", "http://qudt.org/vocab/unit/"],
]);

const BCF = "http://localhost:4000/scene/bcf/";

function view() {
  const store = new Store();
  store.load(turtle, { format: "text/turtle" });
  return buildGraphView(store, PREFIXES, "http://localhost:4000/");
}

test("builds nodes from resources and links from resource objects", () => {
  const { nodes, links } = view();
  const topic = nodes.find((node) => node.id === `${BCF}topic_one`);
  assert.ok(topic);
  assert.equal(topic.label, "Inspect the north facade");
  assert.equal(topic.compact, "bcf:topic_one");
  assert.deepEqual(topic.types, ["bcfOWL:Topic"]);
  assert.equal(topic.local, true);
  assert.deepEqual(topic.properties, [
    ["dcterms:title", "Inspect the north facade"],
  ]);

  // Types color the nodes, so a class never becomes a node of its own.
  assert.ok(!nodes.some((node) => node.id === "https://w3id.org/bcfOWL#Topic"));
  assert.ok(
    links.some(
      (link) =>
        link.source === `${BCF}topic_one` &&
        link.target === `${BCF}status_open` &&
        link.predicate === "bcfOWL:hasTopicStatus",
    ),
  );
});

test("tethers a reifier to the link of the statement it reifies", () => {
  const { nodes, links } = view();
  // A reifier is about the statement, so it has no links to the subject or
  // the object. It names the link instead.
  assert.ok(
    !links.some(
      (link) =>
        link.source === `${BCF}assertion` &&
        [`${BCF}topic_one`, `${BCF}status_open`].includes(link.target),
    ),
  );
  const assertion = nodes.find((node) => node.id === `${BCF}assertion`);
  const asserted = links.find(
    (link) =>
      link.source === `${BCF}topic_one` &&
      link.target === `${BCF}status_open` &&
      link.predicate === "bcfOWL:hasTopicStatus",
  );
  assert.ok(asserted && !asserted.ghost);
  assert.equal(assertion?.role, "reifier");
  assert.deepEqual(assertion?.reifies, {
    subject: `${BCF}topic_one`,
    link: asserted.id,
  });
});

test("draws a statement that only a reifier records as a ghost link", () => {
  const { nodes, links } = view();
  const ghost = links.find(
    (link) =>
      link.source === `${BCF}topic_one` &&
      link.target === `${BCF}status_closed`,
  );
  assert.equal(ghost?.ghost, true);
  assert.equal(
    nodes.find((node) => node.id === `${BCF}old_assertion`)?.reifies?.link,
    ghost?.id,
  );
});

test("tethers a reified type statement to its subject only", () => {
  const { nodes } = view();
  const typeAssertion = nodes.find(
    (node) => node.id === `${BCF}type_assertion`,
  );
  assert.deepEqual(typeAssertion?.reifies, { subject: `${BCF}topic_two` });
  assert.ok(!nodes.some((node) => node.id === "https://w3id.org/bcfOWL#Topic"));
});

test("gives the subject the history of its statements", () => {
  const { nodes } = view();
  const role = (id: string) => nodes.find((node) => node.id === id)?.role;
  assert.equal(role(`${BCF}change_old`), "activity");
  assert.equal(role(`${BCF}change_new`), "activity");
  // An agent also authors the domain, so it stays an ordinary node.
  assert.equal(role(`${BCF}author`), undefined);

  const topic = nodes.find((node) => node.id === `${BCF}topic_one`);
  assert.deepEqual(topic?.history, [
    {
      reifier: `${BCF}assertion`,
      predicate: "bcfOWL:hasTopicStatus",
      value: "bcf:status_open",
      node: `${BCF}status_open`,
      current: true,
      time: "2026-07-16T08:48:17Z",
      agent: `${BCF}author`,
      activity: `${BCF}change_new`,
    },
    {
      reifier: `${BCF}old_assertion`,
      predicate: "bcfOWL:hasTopicStatus",
      value: "bcf:status_closed",
      node: `${BCF}status_closed`,
      current: false,
      time: "2026-07-16T08:48:05Z",
      agent: `${BCF}author`,
      activity: `${BCF}change_old`,
    },
  ]);
  const topicTwo = nodes.find((node) => node.id === `${BCF}topic_two`);
  assert.equal(topicTwo?.history?.[0]?.value, "bcfOWL:Topic");
  assert.equal(topicTwo?.history?.[0]?.node, undefined);
});

test("groups nodes by the vocabulary of their type", () => {
  const { nodes, groups } = view();
  const group = (id: string) => nodes.find((node) => node.id === id)?.group;
  assert.equal(group(`${BCF}topic_one`), "bcfOWL");
  assert.equal(group(`${BCF}assertion`), "prov");
  assert.equal(group(`${BCF}untyped`), "untyped");
  assert.equal(group("http://qudt.org/vocab/unit/M"), "external");
  assert.equal(group("http://localhost:4000/assets/plans/plan.png"), "file");

  // Vocabularies come first, ranked by the nodes that show without
  // provenance. The catch-all groups come last, and each says why a node is
  // in it.
  assert.deepEqual(
    groups.map((item) => item.name),
    ["bcfOWL", "prov", "untyped", "external", "file"],
  );
  assert.equal(groups[0]?.count, 3);
  assert.equal(groups[0]?.description, undefined);
  assert.deepEqual(
    { count: groups[1]?.count, provenance: groups[1]?.provenanceCount },
    { count: 1, provenance: 5 },
  );
  for (const item of groups.slice(2)) {
    assert.ok(item.description, item.name);
  }
});

test("serves the graph view, its data, and its script", async (t) => {
  const projectDir = await mkdtemp(
    path.join(os.tmpdir(), "graph-gateway-graph-view-"),
  );
  await mkdir(path.join(projectDir, "rdf"));
  await writeFile(path.join(projectDir, "rdf", "bcf.ttl"), turtle);
  await writeProjectJson(projectDir, ["rdf/bcf.ttl"]);
  const { app } = await createGraphGatewayApp({
    projectDir,
    publicBaseIri: "http://localhost:4000/",
  });
  const server = http.createServer(app as never);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(
    () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  );
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const page = await fetch(`${baseUrl}/graph-view`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type") ?? "", /text\/html/u);
  const body = await page.text();
  assert.match(body, /<title>Graph view<\/title>/u);
  // Relative, so the page also works behind the /graph proxy of the viewer.
  assert.match(body, /src="graph-view\/graph-view\.js"/u);
  assert.match(body, /href="graph-view\/data"/u);
  // The page uses the shared design tokens, not colors of its own.
  assert.match(body, /--accent-blue:/u);

  const data = await fetch(`${baseUrl}/graph-view/data`);
  assert.equal(data.status, 200);
  const json = (await data.json()) as { nodes: { id: string }[] };
  assert.ok(json.nodes.some((node) => node.id === `${BCF}topic_one`));

  const script = await fetch(`${baseUrl}/graph-view/graph-view.js`);
  assert.equal(script.status, 200);
  assert.match(script.headers.get("content-type") ?? "", /javascript/u);
  assert.match(await script.text(), /function computeVisible/u);

  // The client imports the force layout relative to its own path.
  const layout = await fetch(`${baseUrl}/graph-view/force-layout.js`);
  assert.equal(layout.status, 200);
  assert.match(layout.headers.get("content-type") ?? "", /javascript/u);
  assert.match(await layout.text(), /export function step/u);

  const slash = await fetch(`${baseUrl}/graph-view/?select=x`, {
    redirect: "manual",
  });
  assert.equal(slash.status, 301);
  assert.equal(slash.headers.get("location"), "../graph-view?select=x");

  // The resource page links to the graph view, with the resource selected.
  const resource = await fetch(`${baseUrl}/scene/bcf/topic_one`, {
    headers: { accept: "text/html" },
  });
  assert.match(
    await resource.text(),
    /href="\/graph-view\?select=http%3A%2F%2Flocalhost%3A4000%2Fscene%2Fbcf%2Ftopic_one"/u,
  );
});
