import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createGraphGatewayApp } from "../gateway/index.js";
import { writeProjectJson } from "../gateway/projectFixture.test-support.js";

import { createSparqlIngestor } from "../bcf/clients/sparqlIngestor.js";
import { createBcfServiceApp } from "../bcf/http/createBcfServiceApp.js";
import { createProjectionStore } from "../bcf/services/projectionStore.js";
import { ActorPool } from "../bcf/services/actors.js";
import { createGatewayWriteClient } from "../bcf/clients/gatewayClient.js";
import { readBcfContractResponse } from "../bcf/openapiResponse.test-support.js";

/**
 * The write path end to end, against a real graph gateway.
 *
 * The read tests use a fake gateway so a failure points at this service. A
 * write has the opposite need: the whole point is that SHACL, provenance, and
 * the digest-driven reload work together, and a fake would have to reimplement
 * all three to prove anything.
 */

const EX = "https://example.org/write#";
const PROJECT_ID = "P1";

const dataset = `@prefix bcfOWL: <https://w3id.org/bcfOWL#> .
@prefix dcterms: <http://purl.org/dc/terms/> .
@prefix foaf: <http://xmlns.com/foaf/0.1/> .
@prefix prov: <http://www.w3.org/ns/prov#> .
@prefix skos: <http://www.w3.org/2004/02/skos/core#> .
@prefix spot: <https://w3id.org/spot#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
@prefix ex: <${EX}> .

ex:assetspace a spot:AssetSpace .

ex:anna a prov:Person ; foaf:name "Anna Keller" .

# Carries both labels, so the extensions offer the identifier while the name
# stays resolvable. An agent with only a name cannot tell the two apart.
ex:markus a prov:Person ;
  dcterms:identifier "markus.weber@example.invalid" ;
  foaf:name "Markus Weber" .

ex:project a bcfOWL:Project ;
  dcterms:identifier "${PROJECT_ID}" ;
  dcterms:title "Write test project" ;
  bcfOWL:referenceSpace ex:assetspace ;
  bcfOWL:hasExtensionSchema ex:extensions .

ex:extensions a bcfOWL:ExtensionSchema ;
  bcfOWL:hasStatusScheme ex:status-scheme ;
  bcfOWL:hasTypeScheme ex:type-scheme ;
  bcfOWL:hasLabelScheme ex:label-scheme ;
  bcfOWL:hasUser ex:anna, ex:markus .

ex:status-scheme a skos:ConceptScheme .
ex:type-scheme a skos:ConceptScheme .
ex:label-scheme a skos:ConceptScheme .

ex:status-open a bcfOWL:TopicStatus ;
  skos:inScheme ex:status-scheme ;
  skos:prefLabel "Open"@en .

ex:status-closed a bcfOWL:TopicStatus ;
  skos:inScheme ex:status-scheme ;
  skos:prefLabel "Closed"@en .

ex:type-defect a bcfOWL:TopicType ;
  skos:inScheme ex:type-scheme ;
  skos:prefLabel "Defect"@en .

ex:label-facade a bcfOWL:Label ;
  skos:inScheme ex:label-scheme ;
  skos:prefLabel "Facade"@en .

ex:label-roof a bcfOWL:Label ;
  skos:inScheme ex:label-scheme ;
  skos:prefLabel "Roof"@en .

ex:topic a bcfOWL:Topic ;
  dcterms:identifier "T1" ;
  dcterms:title "Existing topic" ;
  dcterms:creator ex:anna ;
  dcterms:created "2025-01-01T09:00:00Z"^^xsd:dateTime ;
  bcfOWL:hasProject ex:project .
`;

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

interface Harness {
  bcfUrl: string;
  gatewayUrl: string;
}

async function withServices(run: (harness: Harness) => Promise<void>) {
  const projectDir = await mkdtemp(path.join(os.tmpdir(), "bcf-write-"));
  await mkdir(path.join(projectDir, "rdf"));
  await writeFile(path.join(projectDir, "rdf", "project.ttl"), dataset);
  await writeProjectJson(projectDir, ["rdf/project.ttl"]);

  const gateway = await createGraphGatewayApp({ projectDir });
  const gatewayServer = await listen(gateway.app);

  const ingestor = createSparqlIngestor({
    sources: [{ id: "graph", endpointUrl: `${gatewayServer.baseUrl}/sparql` }],
  });
  const store = await createProjectionStore({ ingestor });

  const app = createBcfServiceApp({
    store,
    write: {
      store,
      gateway: createGatewayWriteClient({
        endpoint: `${gatewayServer.baseUrl}/sparql`,
      }),
      actors: new ActorPool({ actorIris: [] }),
      baseIri: "http://localhost:4000/",
    },
  });
  const bcfServer = await listen(app);

  try {
    await run({
      bcfUrl: `${bcfServer.baseUrl}/bcf/3.0`,
      gatewayUrl: gatewayServer.baseUrl,
    });
  } finally {
    await stop(bcfServer.server);
    await stop(gatewayServer.server);
  }
}

function post(url: string, body: unknown): Promise<Response> {
  return fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("creates a Topic and serves it on the next read", async () => {
  await withServices(async ({ bcfUrl }) => {
    const response = await post(`${bcfUrl}/projects/${PROJECT_ID}/topics`, {
      title: "A created topic",
      topic_status: "Open",
      topic_type: "Defect",
    });
    assert.equal(response.status, 201);

    const created = (await readBcfContractResponse(
      response,
      "/bcf/{version}/projects/{project_id}/topics",
      "post",
    )) as {
      title: string;
      topic_status?: string;
      guid: string;
      authorization: { topic_actions: string[] };
    };
    assert.equal(created.title, "A created topic");
    // A create answers with the same actions a read would, so a client that
    // just created a Topic is not told it cannot comment on it.
    assert.deepEqual(
      (created as { authorization: { topic_actions: string[] } }).authorization
        .topic_actions,
      ["update", "createComment", "createViewpoint"],
    );
    assert.equal(created.topic_status, "Open");
    assert.ok(created.guid, "the service mints a GUID");

    // Read-your-writes: the projection reloaded before the 201 was sent.
    const list = await (
      await fetch(`${bcfUrl}/projects/${PROJECT_ID}/topics`)
    ).json();
    assert.ok(
      (list as Array<{ guid: string }>).some(
        (topic) => topic.guid === created.guid,
      ),
      "the new Topic is immediately readable",
    );
  });
});

test("records provenance that the graph exposes", async () => {
  await withServices(async ({ bcfUrl, gatewayUrl }) => {
    const response = await post(`${bcfUrl}/projects/${PROJECT_ID}/topics`, {
      title: "Provenance topic",
      topic_status: "Open",
      topic_type: "Defect",
    });
    const created = (await response.json()) as { server_assigned_id: string };

    // The status assertion is reified and attributed. This is the query shape
    // a BCF Event Service would use.
    const query = encodeURIComponent(`
      PREFIX prov: <http://www.w3.org/ns/prov#>
      PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
      PREFIX bcfOWL: <https://w3id.org/bcfOWL#>
      ASK {
        ?assertion rdf:reifies <<( <${created.server_assigned_id}> bcfOWL:hasTopicStatus ?status )>> ;
                   prov:wasGeneratedBy ?activity .
        ?activity prov:wasAssociatedWith <${EX}anna> ;
                  prov:endedAtTime ?time .
      }`);
    const asked = await fetch(`${gatewayUrl}/sparql?query=${query}`, {
      headers: { accept: "application/sparql-results+json" },
    });
    const result = (await asked.json()) as { boolean: boolean };
    assert.equal(result.boolean, true);
  });
});

test("creates a Comment on an existing Topic", async () => {
  await withServices(async ({ bcfUrl }) => {
    const response = await post(
      `${bcfUrl}/projects/${PROJECT_ID}/topics/T1/comments`,
      { comment: "Please inspect the roof." },
    );
    assert.equal(response.status, 201);

    const created = (await readBcfContractResponse(
      response,
      "/bcf/{version}/projects/{project_id}/topics/{topic_id}/comments",
      "post",
    )) as { comment: string; topic_guid: string; modified_date?: string };
    assert.equal(created.comment, "Please inspect the roof.");
    assert.equal(created.topic_guid, "T1");
    // A newly created Comment has never been revised, so BCF must not report a
    // modification for it.
    assert.equal(created.modified_date, undefined);
  });
});

test("creates a Viewpoint whose camera survives the round trip", async () => {
  await withServices(async ({ bcfUrl }) => {
    const camera = {
      camera_view_point: { x: 1, y: 2, z: 3 },
      camera_direction: { x: 0, y: 0, z: -1 },
      camera_up_vector: { x: 0, y: 1, z: 0 },
      field_of_view: 60,
      aspect_ratio: 1.7777777778,
    };
    const response = await post(
      `${bcfUrl}/projects/${PROJECT_ID}/topics/T1/viewpoints`,
      { perspective_camera: camera },
    );
    assert.equal(response.status, 201);

    const created = (await response.json()) as {
      guid: string;
      perspective_camera?: {
        camera_view_point: { x: number; y: number; z: number };
        camera_direction: { x: number; y: number; z: number };
        field_of_view: number;
      };
    };

    // The pose was written as a SPOT matrix and read back through the
    // projection's own camera resolution. If the inversion were wrong, the
    // camera would come back somewhere else.
    assert.ok(created.perspective_camera, "the Viewpoint serves a camera");
    const readBack = created.perspective_camera;
    assert.equal(readBack.camera_view_point.x, 1);
    assert.equal(readBack.camera_view_point.y, 2);
    assert.equal(readBack.camera_view_point.z, 3);
    assert.equal(readBack.camera_direction.z, -1);
    assert.equal(readBack.field_of_view, 60);
  });
});

/** A 1×1 PNG, the smallest payload that is still a decodable image. */
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

test("stores a Viewpoint snapshot and serves the bytes back", async () => {
  await withServices(async ({ bcfUrl, gatewayUrl }) => {
    const response = await post(
      `${bcfUrl}/projects/${PROJECT_ID}/topics/T1/viewpoints`,
      {
        perspective_camera: {
          camera_view_point: { x: 0, y: 0, z: 0 },
          camera_direction: { x: 0, y: 0, z: -1 },
          camera_up_vector: { x: 0, y: 1, z: 0 },
          field_of_view: 60,
          aspect_ratio: 1.5,
        },
        snapshot: { snapshot_type: "png", snapshot_data: PNG_BASE64 },
      },
    );
    assert.equal(response.status, 201);
    const created = (await response.json()) as {
      snapshot?: { snapshot_type: string };
    };
    assert.equal(created.snapshot?.snapshot_type, "png");

    // The identifier is the digest of the content, so the test can address the
    // file without reading the statement that references it. If the two ever
    // disagreed, the gateway would have refused the write.
    const bytes = Buffer.from(PNG_BASE64, "base64");
    const digest = createHash("sha256").update(bytes).digest("hex");
    const stored = await fetch(`${gatewayUrl}/blobs/${digest}.png`, {
      headers: { accept: "image/png" },
    });
    assert.equal(stored.status, 200);
    assert.equal(stored.headers.get("content-type"), "image/png");
    assert.deepEqual(Buffer.from(await stored.arrayBuffer()), bytes);
  });
});

/**
 * The pose has to reach the image the same way a Blender-authored picture does.
 *
 * `bcfOWL:hasSnapshot` reaches it from the Viewpoint, which serves the BCF API,
 * but a reader holding the `spot:PointSpace` that marks where the camera stood
 * asks that entity for its own `dcat:distribution` — which is how
 * `pointspace-picture-N` is authored, and how the viewer's Inspector finds an
 * image. Without this, a captured Viewpoint showed no picture while an imported
 * one did.
 */
test("links the captured pose to the snapshot distribution", async () => {
  await withServices(async ({ bcfUrl, gatewayUrl }) => {
    const response = await post(
      `${bcfUrl}/projects/${PROJECT_ID}/topics/T1/viewpoints`,
      {
        perspective_camera: {
          camera_view_point: { x: 0, y: 0, z: 0 },
          camera_direction: { x: 0, y: 0, z: -1 },
          camera_up_vector: { x: 0, y: 1, z: 0 },
          field_of_view: 60,
          aspect_ratio: 1.5,
        },
        snapshot: { snapshot_type: "png", snapshot_data: PNG_BASE64 },
      },
    );
    assert.equal(response.status, 201);

    // The pose is reached through what it represents rather than by its minted
    // identifier, so the test does not depend on how the IRI is spelled.
    const query = encodeURIComponent(`
      PREFIX spot: <https://w3id.org/spot#>
      PREFIX dcat: <http://www.w3.org/ns/dcat#>
      PREFIX bcfOWL: <https://w3id.org/bcfOWL#>
      PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
      ASK {
        ?viewpoint bcfOWL:hasPerspectiveCamera ?camera ;
                   bcfOWL:hasSnapshot ?snapshot .
        ?snapshot dcat:distribution ?distribution .
        ?pose rdf:type spot:PointSpace ;
              spot:represents ?camera ;
              dcat:distribution ?distribution .
        ?distribution dcat:downloadURL ?bytes .
      }`);
    const asked = await fetch(`${gatewayUrl}/sparql?query=${query}`, {
      headers: { accept: "application/sparql-results+json" },
    });
    const result = (await asked.json()) as { boolean: boolean };
    assert.equal(
      result.boolean,
      true,
      "the pose must cite the same distribution as the snapshot Dataset",
    );
  });
});

test("refuses a snapshot that is not a decodable image payload", async () => {
  await withServices(async ({ bcfUrl }) => {
    const camera = {
      camera_view_point: { x: 0, y: 0, z: 0 },
      camera_direction: { x: 0, y: 0, z: -1 },
      camera_up_vector: { x: 0, y: 1, z: 0 },
      field_of_view: 60,
      aspect_ratio: 1.5,
    };
    for (const snapshot of [
      { snapshot_type: "tiff", snapshot_data: PNG_BASE64 },
      { snapshot_type: "png", snapshot_data: "" },
      {
        snapshot_type: "png",
        snapshot_data: `data:image/png;base64,${PNG_BASE64}`,
      },
    ]) {
      const refused = await post(
        `${bcfUrl}/projects/${PROJECT_ID}/topics/T1/viewpoints`,
        { perspective_camera: camera, snapshot },
      );
      assert.equal(
        refused.status,
        400,
        `${JSON.stringify(snapshot.snapshot_type)} must be refused`,
      );
    }
  });
});

test("refuses an extension value the project does not permit", async () => {
  await withServices(async ({ bcfUrl }) => {
    const response = await post(`${bcfUrl}/projects/${PROJECT_ID}/topics`, {
      title: "Bad status",
      topic_status: "Nonexistent",
      topic_type: "Defect",
    });
    assert.equal(response.status, 422);
    const body = (await response.json()) as { message: string };
    assert.match(body.message, /not a permitted topic_status/u);
  });
});

test("accepts every user label the extensions offer", async () => {
  await withServices(async ({ bcfUrl }) => {
    // What a client can send is exactly what the extensions listed, so the
    // offered labels drive the assertion instead of a hardcoded list.
    const extensions = (await (
      await fetch(`${bcfUrl}/projects/${PROJECT_ID}/extensions`)
    ).json()) as { users: string[] };

    // The regression: `dcterms:identifier` wins the display coalesce, so an
    // agent carrying one is offered by that label and never by its name.
    assert.ok(
      extensions.users.includes("markus.weber@example.invalid"),
      "the identifier is the offered label for an agent that has one",
    );

    for (const user of extensions.users) {
      const response = await post(`${bcfUrl}/projects/${PROJECT_ID}/topics`, {
        title: `Assigned to ${user}`,
        topic_status: "Open",
        topic_type: "Defect",
        assigned_to: user,
      });
      assert.equal(
        response.status,
        201,
        `the project offered ${user}, so the write must accept it`,
      );
      const created = (await response.json()) as { assigned_to?: string };
      // The round trip echoes the offered label, not some other name for the
      // same agent, or the dropdown would reselect the wrong entry on edit.
      assert.equal(created.assigned_to, user);
    }
  });
});

test("refuses a user the project does not declare", async () => {
  await withServices(async ({ bcfUrl }) => {
    const response = await post(`${bcfUrl}/projects/${PROJECT_ID}/topics`, {
      title: "Bad assignee",
      topic_status: "Open",
      topic_type: "Defect",
      assigned_to: "Nobody At All",
    });
    assert.equal(response.status, 422);
    const body = (await response.json()) as { message: string };
    assert.match(body.message, /not a permitted assigned_to/u);
  });
});

test("refuses a Topic without a title", async () => {
  await withServices(async ({ bcfUrl }) => {
    const response = await post(`${bcfUrl}/projects/${PROJECT_ID}/topics`, {
      topic_status: "Open",
    });
    assert.equal(response.status, 400);
  });
});

test("refuses a Viewpoint carrying both camera projections", async () => {
  await withServices(async ({ bcfUrl }) => {
    const camera = {
      camera_view_point: { x: 0, y: 0, z: 0 },
      camera_direction: { x: 0, y: 0, z: -1 },
      camera_up_vector: { x: 0, y: 1, z: 0 },
      aspect_ratio: 1.5,
    };
    const response = await post(
      `${bcfUrl}/projects/${PROJECT_ID}/topics/T1/viewpoints`,
      {
        perspective_camera: { ...camera, field_of_view: 60 },
        orthogonal_camera: { ...camera, view_to_world_scale: 2 },
      },
    );
    assert.equal(response.status, 400);
  });
});

test("advertises its create capability on reads", async () => {
  await withServices(async ({ bcfUrl }) => {
    const projects = (await (
      await fetch(`${bcfUrl}/projects`)
    ).json()) as Array<{
      authorization: { project_actions: string[] };
    }>;
    assert.deepEqual(projects[0]!.authorization.project_actions, [
      "createTopic",
    ]);

    const topics = (await (
      await fetch(`${bcfUrl}/projects/${PROJECT_ID}/topics`)
    ).json()) as Array<{ authorization: { topic_actions: string[] } }>;
    assert.deepEqual(topics[0]!.authorization.topic_actions, [
      "update",
      "createComment",
      "createViewpoint",
    ]);
  });
});

test("still answers 404 for an unknown project", async () => {
  await withServices(async ({ bcfUrl }) => {
    const response = await post(`${bcfUrl}/projects/nope/topics`, {
      title: "Orphan",
    });
    assert.equal(response.status, 404);
  });
});

function put(url: string, body: unknown): Promise<Response> {
  return fetch(url, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("updates a Topic with literal template markers and reports the modification", async () => {
  await withServices(async ({ bcfUrl }) => {
    const title = 'Inspect "@subject@"\nPath C:\\plans @triples@';
    const response = await put(`${bcfUrl}/projects/${PROJECT_ID}/topics/T1`, {
      topic_status: "Open",
      title,
    });
    assert.equal(response.status, 200);

    const updated = (await readBcfContractResponse(
      response,
      "/bcf/{version}/projects/{project_id}/topics/{topic_id}",
      "put",
    )) as {
      title: string;
      topic_status?: string;
      modified_date?: string;
      modified_author?: string;
    };

    assert.equal(updated.title, title);
    assert.equal(updated.topic_status, "Open");
    // Derived from the revision activity, never asserted in the graph.
    assert.ok(updated.modified_date, "an edit reports when it happened");
    assert.ok(updated.modified_author, "and who made it");
  });
});

test("an update keeps the superseded value as history", async () => {
  await withServices(async ({ bcfUrl, gatewayUrl }) => {
    await put(`${bcfUrl}/projects/${PROJECT_ID}/topics/T1`, {
      topic_status: "Open",
    });
    await put(`${bcfUrl}/projects/${PROJECT_ID}/topics/T1`, {
      topic_status: "Closed",
    });

    const current = (await (
      await fetch(`${bcfUrl}/projects/${PROJECT_ID}/topics/T1`)
    ).json()) as { topic_status?: string };
    assert.equal(current.topic_status, "Closed", "asserted-current");

    // The superseded value lives only inside a triple term, so a plain pattern
    // must not find it while the history query must.
    const history = encodeURIComponent(`
      PREFIX prov: <http://www.w3.org/ns/prov#>
      PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
      PREFIX bcfOWL: <https://w3id.org/bcfOWL#>
      ASK {
        ?old rdf:reifies <<( ?topic bcfOWL:hasTopicStatus <${EX}status-open> )>> ;
             prov:wasInvalidatedBy ?activity .
      }`);
    const asked = await fetch(`${gatewayUrl}/sparql?query=${history}`, {
      headers: { accept: "application/sparql-results+json" },
    });
    assert.equal(
      ((await asked.json()) as { boolean: boolean }).boolean,
      true,
      "the old status is retained and marked invalidated",
    );
  });
});

/**
 * The event history of a real edit, not of a hand-written fixture.
 *
 * `events.test.ts` asserts the derivation rules against provenance written by
 * hand. This asserts that the provenance the write path actually emits carries
 * every change of one edit: a field that had no previous value is a change like
 * any other, and reading it as the Topic coming into existence would drop it.
 */
test("an update reports every changed field as one event", async () => {
  await withServices(async ({ bcfUrl }) => {
    // `ex:topic` is hand-authored: it has a title and no status, so this one
    // edit both revises a value and sets a field for the first time.
    const response = await put(`${bcfUrl}/projects/${PROJECT_ID}/topics/T1`, {
      title: "Existing topic, retitled",
      topic_status: "Open",
      topic_type: "Defect",
    });
    assert.equal(response.status, 200);

    const events = (await (
      await fetch(`${bcfUrl}/projects/${PROJECT_ID}/topics/T1/events`)
    ).json()) as Array<{
      events: Array<{ type: string; value: string | null }>;
    }>;

    assert.equal(events.length, 1, "one edit is one event");
    assert.deepEqual(
      [...(events[0]?.events ?? [])].sort((left, right) =>
        left.type.localeCompare(right.type),
      ),
      [
        { type: "status_updated", value: "Open" },
        { type: "title_updated", value: "Existing topic, retitled" },
        { type: "type_updated", value: "Defect" },
      ],
    );
  });
});

/**
 * BCF describes removals as events of their own, and the write path already
 * clears a field on an explicit null. Without a `*_removed` action the history
 * shows the value being set and never shows it going away, so a reader cannot
 * tell a cleared field from one that was never set.
 */
/**
 * BCF 3.0 names the events of a label `label_added` and `label_removed`, each
 * with the label. A label is a set member: it comes or goes, it is never
 * updated.
 */
test("a change of the labels is reported as labels added and removed", async () => {
  await withServices(async ({ bcfUrl }) => {
    const topicUrl = `${bcfUrl}/projects/${PROJECT_ID}/topics/T1`;
    assert.equal((await put(topicUrl, { labels: ["Facade"] })).status, 200);
    assert.equal((await put(topicUrl, { labels: ["Roof"] })).status, 200);

    const events = (await (await fetch(`${topicUrl}/events`)).json()) as Array<{
      events: Array<{ type: string; value: string | null }>;
    }>;
    // Both edits can fall in one second, so their order is not stated.
    assert.deepEqual(
      events
        .map((event) => event.events)
        .sort((left, right) => left.length - right.length),
      [
        [{ type: "label_added", value: "Facade" }],
        [
          { type: "label_added", value: "Roof" },
          { type: "label_removed", value: "Facade" },
        ],
      ],
    );
  });
});

test("clearing a field is reported as a removal", async () => {
  await withServices(async ({ bcfUrl }) => {
    await put(`${bcfUrl}/projects/${PROJECT_ID}/topics/T1`, {
      description: "A crack",
      priority: null,
    });
    await put(`${bcfUrl}/projects/${PROJECT_ID}/topics/T1`, {
      description: null,
    });

    const events = (await (
      await fetch(`${bcfUrl}/projects/${PROJECT_ID}/topics/T1/events`)
    ).json()) as Array<{
      date: string;
      events: Array<{ type: string; value: string | null }>;
    }>;

    // Both edits can land in the same second under a fast test run, and two
    // events sharing a timestamp tiebreak alphabetically by action type
    // rather than by commit order (`events.ts`'s documented, deterministic
    // sort) — so the removal is found by its action, not by list position.
    const removal = events.find((event) =>
      event.events.some((action) => action.type === "description_removed"),
    );
    assert.deepEqual(removal?.events, [
      { type: "description_removed", value: null },
    ]);
  });
});

test("refuses a Topic without a type or a status", async () => {
  await withServices(async ({ bcfUrl }) => {
    for (const body of [
      { title: "No type", topic_status: "Open" },
      { title: "No status", topic_type: "Defect" },
    ]) {
      const response = await post(
        `${bcfUrl}/projects/${PROJECT_ID}/topics`,
        body,
      );
      assert.equal(response.status, 400);
      const { message } = (await response.json()) as { message: string };
      assert.match(message, /BCF XML requires it/u);
    }
  });
});

test("refuses an update that clears the type or the status", async () => {
  await withServices(async ({ bcfUrl }) => {
    for (const body of [{ topic_type: null }, { topic_status: "" }]) {
      const response = await put(
        `${bcfUrl}/projects/${PROJECT_ID}/topics/T1`,
        body,
      );
      assert.equal(response.status, 400);
    }
  });
});

test("an update that changes nothing is still a success", async () => {
  await withServices(async ({ bcfUrl }) => {
    await put(`${bcfUrl}/projects/${PROJECT_ID}/topics/T1`, {
      topic_status: "Open",
    });
    const response = await put(`${bcfUrl}/projects/${PROJECT_ID}/topics/T1`, {
      topic_status: "Open",
    });
    assert.equal(response.status, 200);
  });
});

test("refuses an update to a value the project does not permit", async () => {
  await withServices(async ({ bcfUrl }) => {
    const response = await put(`${bcfUrl}/projects/${PROJECT_ID}/topics/T1`, {
      topic_status: "Nonexistent",
    });
    assert.equal(response.status, 422);
  });
});

test("an update leaves unnamed fields alone", async () => {
  await withServices(async ({ bcfUrl }) => {
    await put(`${bcfUrl}/projects/${PROJECT_ID}/topics/T1`, {
      topic_status: "Open",
    });
    await put(`${bcfUrl}/projects/${PROJECT_ID}/topics/T1`, {
      title: "Only the title changed",
    });

    const topic = (await (
      await fetch(`${bcfUrl}/projects/${PROJECT_ID}/topics/T1`)
    ).json()) as { title: string; topic_status?: string };
    assert.equal(topic.title, "Only the title changed");
    assert.equal(topic.topic_status, "Open", "a partial update is partial");
  });
});

test("stores the reference links of a created Topic as IRIs", async () => {
  await withServices(async ({ bcfUrl, gatewayUrl }) => {
    const links = ["https://example.org/damage-1", "urn:example:report-7"];
    const response = await post(`${bcfUrl}/projects/${PROJECT_ID}/topics`, {
      title: "A linked topic",
      topic_status: "Open",
      topic_type: "Defect",
      reference_links: links,
    });
    assert.equal(response.status, 201);
    const created = (await response.json()) as {
      guid: string;
      server_assigned_id: string;
    };

    const topic = (await (
      await fetch(`${bcfUrl}/projects/${PROJECT_ID}/topics/${created.guid}`)
    ).json()) as { reference_links: string[] };
    assert.deepEqual([...topic.reference_links].sort(), links);

    // bcfOWL:hasReferenceLink is an object property: the link is an IRI.
    const query = encodeURIComponent(`
      PREFIX bcfOWL: <https://w3id.org/bcfOWL#>
      ASK { <${created.server_assigned_id}> bcfOWL:hasReferenceLink <${links[0]}> }`);
    const asked = await fetch(`${gatewayUrl}/sparql?query=${query}`, {
      headers: { accept: "application/sparql-results+json" },
    });
    assert.equal(((await asked.json()) as { boolean: boolean }).boolean, true);
  });
});

/**
 * The update text names a link as `<…>`, so a link that is not an IRI could
 * change the update. The service refuses it before it builds the update.
 */
test("refuses a reference link that is not an absolute IRI", async () => {
  await withServices(async ({ bcfUrl }) => {
    for (const link of [
      "damage-1",
      "https://example.org/a> } ; DROP ALL ; INSERT DATA { <x:y",
      "https://example.org/a b",
      "urn:triple-term:%5B%5D",
      42,
    ]) {
      const response = await post(`${bcfUrl}/projects/${PROJECT_ID}/topics`, {
        title: "Bad link",
        topic_status: "Open",
        topic_type: "Defect",
        reference_links: [link],
      });
      assert.equal(response.status, 400, `${String(link)} must be refused`);
    }
  });
});

/**
 * BCF fields this write path does not store are refused, not ignored.
 *
 * Accepting `index` and answering 201 tells a client the value was stored. It
 * was not, and the client cannot tell: the value is simply absent on the next
 * read. A 422 naming the field is the only answer that does not lose the
 * caller's data behind a success.
 */
test("refuses Topic fields it does not store", async () => {
  await withServices(async ({ bcfUrl }) => {
    for (const field of [
      { guid: "1ccb0f1a-9e88-4a76-bb5e-a5f4a6b0a1cf" },
      { index: 3 },
      { bim_snippet: { snippet_type: "IFC", reference: "x" } },
    ]) {
      const response = await post(`${bcfUrl}/projects/${PROJECT_ID}/topics`, {
        title: "Unsupported field",
        ...field,
      });
      const name = Object.keys(field)[0];
      assert.equal(response.status, 422, `${name} must be refused`);
      const body = (await response.json()) as { message: string };
      assert.match(body.message, new RegExp(`"${name}"`, "u"));
    }
  });
});

test("refuses Topic update fields it does not store", async () => {
  await withServices(async ({ bcfUrl }) => {
    const response = await put(`${bcfUrl}/projects/${PROJECT_ID}/topics/T1`, {
      title: "Still here",
      index: 2,
    });
    assert.equal(response.status, 422);
    const body = (await response.json()) as { message: string };
    assert.match(body.message, /"index"/u);
  });
});

/**
 * `bcfOWL:hasReferenceLink` is versioned and set-valued, as the labels. An
 * update invalidates the removed link, reifies the added link, and writes no
 * revision chain between them. BCF 3.0 has no event type for a link.
 */
test("an update of the reference links keeps their history", async () => {
  await withServices(async ({ bcfUrl, gatewayUrl }) => {
    const [a, b, c] = ["a", "b", "c"].map(
      (name) => `https://example.org/damage-${name}`,
    );
    const created = (await (
      await post(`${bcfUrl}/projects/${PROJECT_ID}/topics`, {
        title: "Linked",
        topic_status: "Open",
        topic_type: "Defect",
        reference_links: [a, b],
      })
    ).json()) as { guid: string; server_assigned_id: string };
    const topicUrl = `${bcfUrl}/projects/${PROJECT_ID}/topics/${created.guid}`;

    const response = await put(topicUrl, { reference_links: [b, c] });
    assert.equal(response.status, 200);
    const topic = (await (await fetch(topicUrl)).json()) as {
      reference_links: string[];
    };
    assert.deepEqual([...topic.reference_links].sort(), [b, c]);

    const ask = async (pattern: string): Promise<boolean> => {
      const query = encodeURIComponent(`
        PREFIX prov: <http://www.w3.org/ns/prov#>
        PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
        PREFIX bcfOWL: <https://w3id.org/bcfOWL#>
        ASK { ${pattern} }`);
      const asked = await fetch(`${gatewayUrl}/sparql?query=${query}`, {
        headers: { accept: "application/sparql-results+json" },
      });
      return ((await asked.json()) as { boolean: boolean }).boolean;
    };
    const topicIri = `<${created.server_assigned_id}>`;
    const reifierOf = (link: string) =>
      `?assertion rdf:reifies <<( ${topicIri} bcfOWL:hasReferenceLink <${link}> )>>`;

    assert.equal(
      await ask(`${reifierOf(a)} ; prov:wasInvalidatedBy ?activity .`),
      true,
      "the removed link is invalidated",
    );
    assert.equal(
      await ask(`${reifierOf(b)} ; prov:wasInvalidatedBy ?activity .`),
      false,
      "the kept link stays current",
    );
    assert.equal(
      await ask(`${reifierOf(c)} ; prov:wasGeneratedBy ?activity .`),
      true,
      "the added link is reified",
    );
    assert.equal(
      await ask(`${reifierOf(c)} ; prov:wasRevisionOf ?previous .`),
      false,
      "a set member revises no other member",
    );

    const events = (await (await fetch(`${topicUrl}/events`)).json()) as Array<{
      events: Array<{ type: string }>;
    }>;
    const types = events.flatMap((event) =>
      event.events.map((action) => action.type),
    );
    assert.ok(types.includes("topic_created"), "the Topic has its events");
    assert.ok(
      events.every((event) =>
        event.events.every((action) => !action.type.includes("reference")),
      ),
      "no invented event type",
    );
  });
});

test("refuses a Comment reply it cannot thread", async () => {
  await withServices(async ({ bcfUrl }) => {
    const response = await post(
      `${bcfUrl}/projects/${PROJECT_ID}/topics/T1/comments`,
      {
        comment: "A reply",
        reply_to_comment_guid: "6f1f9d1e-2f4c-4a1f-9d8e-3a2b1c0d9e8f",
      },
    );
    assert.equal(response.status, 422);
    const body = (await response.json()) as { message: string };
    assert.match(body.message, /"reply_to_comment_guid"/u);
  });
});

test("refuses Viewpoint fields it does not store", async () => {
  await withServices(async ({ bcfUrl }) => {
    const camera = {
      camera_view_point: { x: 0, y: 0, z: 0 },
      camera_direction: { x: 0, y: 0, z: -1 },
      camera_up_vector: { x: 0, y: 1, z: 0 },
      aspect_ratio: 1.5,
      field_of_view: 60,
    };
    for (const field of [
      { index: 1 },
      { components: { visibility: { default_visibility: true } } },
      { lines: [{ start_point: { x: 0, y: 0, z: 0 } }] },
      { clipping_planes: [{ location: { x: 0, y: 0, z: 0 } }] },
      { bitmaps: [{ bitmap_type: "png" }] },
    ]) {
      const response = await post(
        `${bcfUrl}/projects/${PROJECT_ID}/topics/T1/viewpoints`,
        { perspective_camera: camera, ...field },
      );
      const name = Object.keys(field)[0];
      assert.equal(response.status, 422, `${name} must be refused`);
      const body = (await response.json()) as { message: string };
      assert.match(body.message, new RegExp(`"${name}"`, "u"));
    }
  });
});

/**
 * A client that echoes a full resource back leaves the fields it does not use
 * empty. Refusing those would make the endpoint unusable for exactly the
 * clients most likely to round-trip a resource.
 */
test("an empty or null unsupported field is not a refusal", async () => {
  await withServices(async ({ bcfUrl }) => {
    const response = await post(`${bcfUrl}/projects/${PROJECT_ID}/topics`, {
      title: "Empty optionals",
      topic_status: "Open",
      topic_type: "Defect",
      reference_links: [],
      index: null,
      bim_snippet: null,
    });
    assert.equal(response.status, 201);
  });
});

/**
 * A Topic accumulates Viewpoints; a second one must not replace the first.
 *
 * Adding a picture to a Topic that already had a captured view was reported
 * as overwriting the original, so this pins the whole collection rather than
 * just the new member: both GUIDs present, both cameras still their own.
 */
test("a second Viewpoint is added to a Topic rather than replacing the first", async () => {
  await withServices(async ({ bcfUrl }) => {
    const url = `${bcfUrl}/projects/${PROJECT_ID}/topics/T1/viewpoints`;
    const camera = (x: number, fieldOfView: number) => ({
      perspective_camera: {
        camera_view_point: { x, y: 0, z: 0 },
        camera_direction: { x: 0, y: 0, z: -1 },
        camera_up_vector: { x: 0, y: 1, z: 0 },
        field_of_view: fieldOfView,
        aspect_ratio: 1.5,
      },
    });

    const first = await post(url, camera(1, 60));
    assert.equal(first.status, 201);
    const second = await post(url, camera(2, 30));
    assert.equal(second.status, 201);

    const firstGuid = ((await first.json()) as { guid: string }).guid;
    const secondGuid = ((await second.json()) as { guid: string }).guid;
    assert.notEqual(firstGuid, secondGuid, "each Viewpoint gets its own GUID");

    const listed = (await (await fetch(url)).json()) as Array<{
      guid: string;
      perspective_camera?: {
        camera_view_point: { x: number };
        field_of_view: number;
      };
    }>;

    assert.equal(listed.length, 2, "the Topic serves both Viewpoints");
    const byGuid = new Map(listed.map((item) => [item.guid, item]));
    // Each keeps the camera it was created with. A shared camera or pose node
    // would show up here as the second camera's values on both rows.
    assert.equal(byGuid.get(firstGuid)?.perspective_camera?.field_of_view, 60);
    assert.equal(
      byGuid.get(firstGuid)?.perspective_camera?.camera_view_point.x,
      1,
    );
    assert.equal(byGuid.get(secondGuid)?.perspective_camera?.field_of_view, 30);
    assert.equal(
      byGuid.get(secondGuid)?.perspective_camera?.camera_view_point.x,
      2,
    );
  });
});

/**
 * Two Viewpoints showing the same picture must both keep it.
 *
 * The blob is content-addressed, so identical bytes land on one file by design.
 * That is correct for storage, and would be a bug if it made the two Viewpoints
 * share one snapshot *Dataset*: adding a picture to a second Viewpoint would
 * then reach back and alter the first.
 *
 * The bytes are addressed at the gateway rather than through this service's
 * snapshot route, because the graph names them under the write path's
 * `baseIri`, which the harness cannot point at a random test port.
 */
test("two Viewpoints can carry the same image without sharing a snapshot", async () => {
  await withServices(async ({ bcfUrl, gatewayUrl }) => {
    const url = `${bcfUrl}/projects/${PROJECT_ID}/topics/T1/viewpoints`;
    const body = (x: number) => ({
      perspective_camera: {
        camera_view_point: { x, y: 0, z: 0 },
        camera_direction: { x: 0, y: 0, z: -1 },
        camera_up_vector: { x: 0, y: 1, z: 0 },
        field_of_view: 60,
        aspect_ratio: 1.5,
      },
      snapshot: { snapshot_type: "png", snapshot_data: PNG_BASE64 },
    });

    const first = await post(url, body(1));
    const second = await post(url, body(2));
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    const firstGuid = ((await first.json()) as { guid: string }).guid;
    const secondGuid = ((await second.json()) as { guid: string }).guid;

    const listed = (await (await fetch(url)).json()) as Array<{
      guid: string;
      snapshot?: { snapshot_type: string };
      perspective_camera?: { camera_view_point: { x: number } };
    }>;
    const byGuid = new Map(listed.map((item) => [item.guid, item]));

    // Both still advertise an image, and both still have their own camera.
    for (const [guid, x] of [
      [firstGuid, 1],
      [secondGuid, 2],
    ] as const) {
      assert.equal(
        byGuid.get(guid)?.snapshot?.snapshot_type,
        "png",
        `Viewpoint ${guid} still advertises its image`,
      );
      assert.equal(
        byGuid.get(guid)?.perspective_camera?.camera_view_point.x,
        x,
      );
    }

    // And the shared bytes are on disk exactly once, under their digest.
    const bytes = Buffer.from(PNG_BASE64, "base64");
    const digest = createHash("sha256").update(bytes).digest("hex");
    const stored = await fetch(`${gatewayUrl}/blobs/${digest}.png`, {
      headers: { accept: "image/png" },
    });
    assert.equal(stored.status, 200);
    assert.deepEqual(Buffer.from(await stored.arrayBuffer()), bytes);
  });
});

/**
 * A picture-sized snapshot must not be refused by the body parser.
 *
 * BCF 3.0 carries the image as base64 inside the JSON body, so a multi-megabyte
 * site picture arrives as a multi-megabyte request. The service used to cap
 * bodies at 1mb and answered "request entity too large" to exactly the pictures
 * this endpoint exists to accept.
 */
test("accepts a snapshot far larger than a one-megabyte body", async () => {
  await withServices(async ({ bcfUrl }) => {
    // A real PNG rather than padding: the write path decodes the image to
    // validate it, so random bytes would be refused for being undecodable and
    // would prove nothing about the size limit.
    const side = 1600;
    const raw = Buffer.alloc(side * (side * 3 + 1));
    for (let y = 0; y < side; y += 1) {
      const rowStart = y * (side * 3 + 1);
      raw[rowStart] = 0;
      for (let x = 0; x < side; x += 1) {
        const pixel = rowStart + 1 + x * 3;
        // Noise, so the row filter cannot compress it away to something small.
        raw[pixel] = (x * 7 + y * 13) % 256;
        raw[pixel + 1] = (x * 31 + y * 17) % 256;
        raw[pixel + 2] = (x * 5 + y * 197) % 256;
      }
    }
    const png = buildPng(side, side, raw);
    assert.ok(
      png.byteLength > 1024 * 1024,
      `the fixture must exceed the old limit, was ${png.byteLength} bytes`,
    );

    const response = await post(
      `${bcfUrl}/projects/${PROJECT_ID}/topics/T1/viewpoints`,
      {
        perspective_camera: {
          camera_view_point: { x: 0, y: 0, z: 0 },
          camera_direction: { x: 0, y: 0, z: -1 },
          camera_up_vector: { x: 0, y: 1, z: 0 },
          field_of_view: 60,
          aspect_ratio: 1.5,
        },
        snapshot: {
          snapshot_type: "png",
          snapshot_data: png.toString("base64"),
        },
      },
    );
    assert.equal(response.status, 201, await response.clone().text());
    const created = (await response.json()) as {
      snapshot?: { snapshot_type: string };
    };
    assert.equal(created.snapshot?.snapshot_type, "png");
  });
});

/** Assembles an uncompressed-deflate PNG around already-filtered scanlines. */
function buildPng(width: number, height: number, rawScanlines: Buffer): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.byteLength);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // truecolour
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rawScanlines)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return value >>> 0;
});

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

test("a Bearer token names the user of a write", async () => {
  await withServices(async ({ bcfUrl }) => {
    const write = (user: string, body: unknown) =>
      fetch(`${bcfUrl}/projects/${PROJECT_ID}/topics`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${user}`,
        },
        body: JSON.stringify(body),
      });

    for (const user of ["markus.weber@example.invalid", "Anna Keller"]) {
      const response = await write(user, {
        title: `By ${user}`,
        topic_status: "Open",
        topic_type: "Defect",
      });
      assert.equal(response.status, 201, await response.clone().text());
      const created = (await response.json()) as { creation_author: string };
      assert.equal(created.creation_author, user);
    }
  });
});

test("refuses a Bearer token that names no user of the project", async () => {
  await withServices(async ({ bcfUrl }) => {
    const response = await fetch(`${bcfUrl}/projects/${PROJECT_ID}/topics`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer stranger@example.org",
      },
      body: JSON.stringify({
        title: "Not allowed",
        topic_status: "Open",
        topic_type: "Defect",
      }),
    });
    assert.equal(response.status, 401);
  });
});
