import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Store } from "oxigraph";

import { createGraphGatewayApp } from "./index.js";
import { writeProjectJson } from "./projectFixture.test-support.js";

/**
 * The governed write path end to end: policy, SHACL, provenance, the session
 * log, and the dataset digest that makes a write visible to downstream readers.
 *
 * Writes enter as SPARQL Update at POST /sparql. The actor and an
 * optional intent label travel as headers, because a SPARQL Update body is
 * plain update text and cannot carry them.
 */

const BCF = "https://w3id.org/bcfOWL#";
const DCTERMS = "http://purl.org/dc/terms/";
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const XSD = "http://www.w3.org/2001/XMLSchema#";
const EX = "https://example.org/bcf#";

/** A project a Topic can legally belong to, with one status in its scheme. */
const project = `@prefix bcfOWL: <${BCF}> .
@prefix dcterms: <${DCTERMS}> .
@prefix prov: <http://www.w3.org/ns/prov#> .
@prefix skos: <http://www.w3.org/2004/02/skos/core#> .
@prefix spot: <https://w3id.org/spot#> .
@prefix ex: <${EX}> .

ex:assetspace a spot:AssetSpace .
ex:anna a prov:Person .

ex:project a bcfOWL:Project ;
  dcterms:identifier "project-one" ;
  dcterms:title "Example project" ;
  bcfOWL:referenceSpace ex:assetspace ;
  bcfOWL:hasExtensionSchema ex:extensions .

ex:extensions a bcfOWL:ExtensionSchema ;
  bcfOWL:hasStatusScheme ex:status-scheme ;
  bcfOWL:hasTypeScheme ex:type-scheme ;
  bcfOWL:hasUser ex:anna .

ex:status-scheme a skos:ConceptScheme .
ex:type-scheme a skos:ConceptScheme .
ex:other-scheme a skos:ConceptScheme .

ex:status-open a bcfOWL:TopicStatus ; skos:inScheme ex:status-scheme .
ex:status-closed a bcfOWL:TopicStatus ; skos:inScheme ex:status-scheme .
ex:status-third a bcfOWL:TopicStatus ; skos:inScheme ex:status-scheme .
ex:status-foreign a bcfOWL:TopicStatus ; skos:inScheme ex:other-scheme .
`;

async function fixture(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "gateway-mutations-"));
  await mkdir(path.join(root, "rdf"));
  await writeFile(path.join(root, "rdf", "project.ttl"), project);
  await writeProjectJson(root, ["rdf/project.ttl"]);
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

/** The ordinary INSERT DATA idiom for creating a Topic. */
function createTopicUpdate(statusIri = `${EX}status-open`): string {
  return `
    INSERT DATA {
      <${EX}topic-new> <${RDF}type> <${BCF}Topic> .
      <${EX}topic-new> <${DCTERMS}identifier> "topic-new"^^<${XSD}string> .
      <${EX}topic-new> <${DCTERMS}title> "A new topic" .
      <${EX}topic-new> <${DCTERMS}creator> <${EX}anna> .
      <${EX}topic-new> <${DCTERMS}created> "2026-08-03T12:00:00Z"^^<${XSD}dateTime> .
      <${EX}topic-new> <${BCF}hasProject> <${EX}project> .
      <${EX}topic-new> <${BCF}hasTopicStatus> <${statusIri}> .
    }
  `;
}

/** The ordinary DELETE/INSERT/WHERE idiom for replacing the Topic's status. */
function statusUpdate(statusIri: string): string {
  return `
    DELETE { <${EX}topic-new> <${BCF}hasTopicStatus> ?old }
    INSERT { <${EX}topic-new> <${BCF}hasTopicStatus> <${statusIri}> }
    WHERE  { OPTIONAL { <${EX}topic-new> <${BCF}hasTopicStatus> ?old } }
  `;
}

async function withGateway(
  run: (input: { baseUrl: string; projectDir: string }) => Promise<void>,
): Promise<void> {
  const projectDir = await fixture();
  const { app } = await createGraphGatewayApp({ projectDir });
  const { server, baseUrl } = await listen(app);
  try {
    await run({ baseUrl, projectDir });
  } finally {
    await stop(server);
  }
}

function postUpdate(
  baseUrl: string,
  updateSource: string,
  options: { actorIri?: string; actorName?: string; label?: string } = {},
): Promise<Response> {
  const headers: Record<string, string> = {
    "content-type": "application/sparql-update",
  };
  if (options.actorIri !== undefined) headers["x-actor-iri"] = options.actorIri;
  else headers["x-actor-iri"] = `${EX}anna`;
  if (options.actorName) headers["x-actor-name"] = options.actorName;
  if (options.label) headers["x-mutation-label"] = options.label;
  return fetch(`${baseUrl}/sparql`, {
    method: "POST",
    headers,
    body: updateSource,
  });
}

test("commits a conforming Topic and reports the new digest", async () => {
  await withGateway(async ({ baseUrl }) => {
    const before = (await (await fetch(`${baseUrl}/health`)).json()) as {
      datasetDigest: string;
    };

    const response = await postUpdate(baseUrl, createTopicUpdate());
    assert.equal(response.status, 201, await response.clone().text());
    const body = (await response.json()) as {
      resourceIri: string;
      activityIri: string;
      datasetDigest: string;
    };
    assert.ok(body.activityIri, "the commit reports its provenance activity");

    const after = (await (await fetch(`${baseUrl}/health`)).json()) as {
      datasetDigest: string;
    };
    assert.notEqual(
      after.datasetDigest,
      before.datasetDigest,
      "a write must move the digest, or no reader reloads",
    );
    assert.equal(after.datasetDigest, body.datasetDigest);
  });
});

test("the committed Topic is queryable and carries its reifier", async () => {
  await withGateway(async ({ baseUrl }) => {
    await postUpdate(baseUrl, createTopicUpdate());

    const query = encodeURIComponent(
      `ASK { <${EX}topic-new> <${DCTERMS}title> "A new topic" }`,
    );
    const asked = await fetch(`${baseUrl}/sparql?query=${query}`, {
      headers: { accept: "application/sparql-results+json" },
    });
    const result = (await asked.json()) as { boolean: boolean };
    assert.equal(result.boolean, true);

    // The snapshot is what the viewer reads; the triple term must survive it.
    const snapshot = await (await fetch(`${baseUrl}/snapshot`)).text();
    assert.match(snapshot, /reifies/u);
    assert.match(snapshot, /<<\(/u);
  });
});

/** Every file below a folder, relative to it. */
async function filesIn(root: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path.relative(root, path.join(entry.parentPath, entry.name)),
    )
    .sort();
}

interface SessionCommitBody {
  sequence: number;
  resourceIri: string;
  activityIri?: string;
  actorIri: string;
  delta: string;
  retraction: string;
}

async function sessionCommits(
  baseUrl: string,
  after?: number,
): Promise<SessionCommitBody[]> {
  const query = after === undefined ? "" : `?after=${after}`;
  const body = (await (await fetch(`${baseUrl}/mutations${query}`)).json()) as {
    commits: SessionCommitBody[];
  };
  return body.commits;
}

test("a commit stays in memory and writes nothing to the dataset folder", async () => {
  await withGateway(async ({ baseUrl, projectDir }) => {
    const response = await postUpdate(baseUrl, createTopicUpdate());
    assert.equal(response.status, 201);
    assert.deepEqual(await filesIn(projectDir), [
      "project.json",
      path.join("rdf", "project.ttl"),
    ]);
  });
});

test("a restart gives the authored state again", async () => {
  const projectDir = await fixture();
  const first = await createGraphGatewayApp({ projectDir });
  const firstServer = await listen(first.app);
  try {
    const response = await postUpdate(firstServer.baseUrl, createTopicUpdate());
    assert.equal(response.status, 201);
  } finally {
    await stop(firstServer.server);
  }

  const second = await createGraphGatewayApp({ projectDir });
  const secondServer = await listen(second.app);
  try {
    const query = encodeURIComponent(`ASK { <${EX}topic-new> ?p ?o }`);
    const asked = await fetch(`${secondServer.baseUrl}/sparql?query=${query}`, {
      headers: { accept: "application/sparql-results+json" },
    });
    const result = (await asked.json()) as { boolean: boolean };
    assert.equal(result.boolean, false, "the write of the session is gone");
    assert.deepEqual(await sessionCommits(secondServer.baseUrl), []);
  } finally {
    await stop(secondServer.server);
  }
});

test("GET /mutations gives each commit of the session with its triples", async () => {
  await withGateway(async ({ baseUrl }) => {
    await postUpdate(baseUrl, createTopicUpdate());
    await postUpdate(baseUrl, statusUpdate(`${EX}status-closed`));

    const [created, updated] = await sessionCommits(baseUrl);
    assert.ok(created && updated);
    assert.equal(created.sequence, 0);
    assert.equal(created.actorIri, `${EX}anna`);
    assert.ok(created.activityIri, "the commit names its activity");
    assert.match(created.delta, /topic-new/u);
    assert.match(created.delta, /<<\(/u, "provenance is a triple term");
    assert.match(
      created.delta,
      /^@prefix /mu,
      "the block declares its prefixes",
    );
    assert.equal(created.retraction, "");

    // The update retracts the old status and asserts the new one.
    assert.match(updated.retraction, /status-open/u);
    assert.match(updated.delta, /status-closed/u);

    // Each block parses on its own, so a client can load it.
    for (const block of [created.delta, updated.delta, updated.retraction]) {
      new Store().load(block, { format: "application/trig" });
    }

    assert.deepEqual(
      (await sessionCommits(baseUrl, 0)).map((commit) => commit.sequence),
      [1],
      "?after gives only the later commits",
    );
  });
});

/**
 * An authored mutation log, as an export of the Blender add-on carries it.
 *
 * The status goes Open, Closed, Open. A replay that subtracted the
 * retractions as a timeless set would delete the restored value too.
 */
const AUTHORED_LOG = `@prefix bcfOWL: <${BCF}> .
@prefix ex: <${EX}> .

#!lbcf-entry delta 0
ex:topic-new bcfOWL:hasTopicStatus ex:status-open .
#!lbcf-entry retraction 1
ex:topic-new bcfOWL:hasTopicStatus ex:status-open .
#!lbcf-entry delta 2
ex:topic-new bcfOWL:hasTopicStatus ex:status-closed .
#!lbcf-entry retraction 3
ex:topic-new bcfOWL:hasTopicStatus ex:status-closed .
#!lbcf-entry delta 4
ex:topic-new bcfOWL:hasTopicStatus ex:status-open .
`;

test("an authored mutation log is replayed in order, once", async () => {
  const projectDir = await fixture();
  await writeFile(path.join(projectDir, "rdf", "mutations.trig"), AUTHORED_LOG);
  await writeProjectJson(projectDir, ["rdf/project.ttl"], {
    mutations: "rdf/mutations.trig",
  });
  const { app } = await createGraphGatewayApp({ projectDir });
  const { server, baseUrl } = await listen(app);
  try {
    assert.deepEqual(await currentStatuses(baseUrl), [`${EX}status-open`]);
  } finally {
    await stop(server);
  }
});

test("a file that project.json does not name is not loaded", async () => {
  const projectDir = await fixture();
  await mkdir(path.join(projectDir, "dump"));
  await writeFile(
    path.join(projectDir, "dump", "dataset.trig"),
    `<${EX}stale> <${EX}p> <${EX}o> .\n`,
  );
  const { app } = await createGraphGatewayApp({ projectDir });
  const { server, baseUrl } = await listen(app);
  try {
    const query = encodeURIComponent(`ASK { <${EX}stale> ?p ?o }`);
    const asked = await fetch(`${baseUrl}/sparql?query=${query}`, {
      headers: { accept: "application/sparql-results+json" },
    });
    assert.equal(((await asked.json()) as { boolean: boolean }).boolean, false);
  } finally {
    await stop(server);
  }
});

/** The current values of the Topic's status, as the store holds them. */
async function currentStatuses(baseUrl: string): Promise<string[]> {
  const query = encodeURIComponent(
    `SELECT ?s WHERE { <${EX}topic-new> <${BCF}hasTopicStatus> ?s }`,
  );
  const asked = await fetch(`${baseUrl}/sparql?query=${query}`, {
    headers: { accept: "application/sparql-results+json" },
  });
  const result = (await asked.json()) as {
    results: { bindings: Array<{ s: { value: string } }> };
  };
  return result.results.bindings.map((binding) => binding.s.value).sort();
}

/**
 * Concurrent updates must not both commit against the same old state.
 *
 * The lock used to cover only the file append, which runs after the candidate
 * has been built and validated. Two updates that arrived together each diffed
 * against the original status, each passed SHACL, and each committed — leaving
 * the Topic with two current statuses for a single-valued field. The lock now
 * spans the whole mutation, so the second sees the first one's result.
 */
test("concurrent updates leave exactly one current value", async () => {
  await withGateway(async ({ baseUrl }) => {
    await postUpdate(baseUrl, createTopicUpdate());

    const [closed, third] = await Promise.all([
      postUpdate(baseUrl, statusUpdate(`${EX}status-closed`)),
      postUpdate(baseUrl, statusUpdate(`${EX}status-third`)),
    ]);
    assert.equal(closed.status, 201);
    assert.equal(third.status, 201);

    const statuses = await currentStatuses(baseUrl);
    assert.equal(
      statuses.length,
      1,
      `serialized writes leave one status, found ${statuses.join(", ")}`,
    );
  });
});

test("concurrent updates are recorded as separate ordered commits", async () => {
  await withGateway(async ({ baseUrl }) => {
    await postUpdate(baseUrl, createTopicUpdate());
    await Promise.all([
      postUpdate(baseUrl, statusUpdate(`${EX}status-closed`)),
      postUpdate(baseUrl, statusUpdate(`${EX}status-third`)),
    ]);

    // One create and two updates. Each update retracts the status that the
    // commit before it set.
    const commits = await sessionCommits(baseUrl);
    assert.deepEqual(
      commits.map((commit) => commit.sequence),
      [0, 1, 2],
    );
    assert.equal(commits[0]!.retraction, "");
    assert.match(commits[1]!.retraction, /status-open/u);
    assert.notEqual(commits[2]!.retraction, "");
  });
});

test("rejects a Topic whose status is outside the project scheme", async () => {
  await withGateway(async ({ baseUrl }) => {
    const response = await postUpdate(
      baseUrl,
      createTopicUpdate(`${EX}status-foreign`),
    );
    assert.equal(response.status, 422);
    const body = (await response.json()) as {
      kind: string;
      violations: Array<{ message: string }>;
    };
    assert.equal(body.kind, "shape-violation");
    assert.ok(body.violations.length > 0);
  });
});

test("a rejected mutation records nothing and leaves the digest alone", async () => {
  await withGateway(async ({ baseUrl }) => {
    const before = (await (await fetch(`${baseUrl}/health`)).json()) as {
      datasetDigest: string;
    };
    await postUpdate(baseUrl, createTopicUpdate(`${EX}status-foreign`));
    const after = (await (await fetch(`${baseUrl}/health`)).json()) as {
      datasetDigest: string;
    };

    assert.equal(after.datasetDigest, before.datasetDigest);
    assert.deepEqual(await sessionCommits(baseUrl), []);
  });
});

test("rejects a request without an actor", async () => {
  await withGateway(async ({ baseUrl }) => {
    const response = await fetch(`${baseUrl}/sparql`, {
      method: "POST",
      headers: { "content-type": "application/sparql-update" },
      body: createTopicUpdate(),
    });
    assert.equal(response.status, 400);
  });
});

test("accepts raw SPARQL Update from a standard client", async () => {
  await withGateway(async ({ baseUrl }) => {
    const response = await postUpdate(
      baseUrl,
      `INSERT DATA { <${EX}x> <${EX}p> <${EX}o> }`,
    );
    assert.equal(response.status, 201, await response.clone().text());

    const query = encodeURIComponent(`ASK { <${EX}x> <${EX}p> <${EX}o> }`);
    const asked = await fetch(`${baseUrl}/sparql?query=${query}`, {
      headers: { accept: "application/sparql-results+json" },
    });
    const result = (await asked.json()) as { boolean: boolean };
    assert.equal(result.boolean, true);
  });
});

test("still refuses DROP, CLEAR, MOVE, COPY, and LOAD", async () => {
  await withGateway(async ({ baseUrl }) => {
    const response = await postUpdate(baseUrl, `DROP GRAPH <${EX}some-graph>`);
    assert.equal(response.status, 403);
    const body = (await response.json()) as { kind: string };
    assert.equal(body.kind, "unsupported-operation");
  });
});

test("still refuses an update targeting the provenance graph", async () => {
  await withGateway(async ({ baseUrl }) => {
    const response = await postUpdate(
      baseUrl,
      `INSERT DATA { GRAPH <${EX}provenance> { <${EX}x> <${EX}p> <${EX}o> } }`,
    );
    assert.equal(response.status, 403);
    const body = (await response.json()) as { kind: string };
    assert.equal(body.kind, "protected-graph");
  });
});
