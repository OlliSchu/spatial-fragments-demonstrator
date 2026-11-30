import assert from "node:assert/strict";
import type { Server } from "node:http";
import test from "node:test";

import { createBcfServiceApp } from "./http/createBcfServiceApp.js";
import { createSparqlIngestor } from "./clients/sparqlIngestor.js";
import { createProjectionStore } from "./services/projectionStore.js";
import { createFakeGateway, sampleGraph } from "./fakeGateway.test-support.js";
import { readBcfContractResponse } from "./openapiResponse.test-support.js";

/**
 * The Event Service, derived from statement provenance.
 *
 * These tests assert the derivation rules implemented in
 * `shared/bcf-projection/events.ts`: a reifier without
 * `prov:wasRevisionOf` is a creation, one with it is an update, and the
 * activity supplies the date and the author. The fixture writes provenance in
 * exactly the shape `server/gateway/services/mutations/provenance.ts` emits, so a
 * change on the write side that this reader cannot follow fails here.
 */

const BCF = "https://w3id.org/bcfOWL#";
const DCTERMS = "http://purl.org/dc/terms/";
const PROV = "http://www.w3.org/ns/prov#";
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const SKOS = "http://www.w3.org/2004/02/skos/core#";
const XSD = "http://www.w3.org/2001/XMLSchema#";
const EX = "https://example.org/test#";

/**
 * One activity and the reifiers it generated.
 *
 * Time and agent go on the activity, never on a reifier, which is what makes
 * several fields changed in one edit read as a single event.
 */
function activity(input: {
  id: string;
  endedAt: string;
  agent: string;
  assertions: Array<{
    id: string;
    subject: string;
    predicate: string;
    /** Already serialized as an N-Triples term, so both IRIs and literals fit. */
    object: string;
    revisionOf?: string;
  }>;
}): string[] {
  const lines = [
    `<${EX}${input.id}> <${RDF}type> <${PROV}Activity> .`,
    `<${EX}${input.id}> <${PROV}wasAssociatedWith> <${EX}${input.agent}> .`,
    `<${EX}${input.id}> <${PROV}endedAtTime> "${input.endedAt}"^^<${XSD}dateTime> .`,
  ];
  for (const assertion of input.assertions) {
    lines.push(
      `<${EX}${assertion.id}> <${RDF}type> <${PROV}Entity> .`,
      `<${EX}${assertion.id}> <${RDF}reifies> <<( <${assertion.subject}> <${assertion.predicate}> ${assertion.object} )>> .`,
      `<${EX}${assertion.id}> <${PROV}wasGeneratedBy> <${EX}${input.id}> .`,
    );
    if (assertion.revisionOf) {
      lines.push(
        `<${EX}${assertion.id}> <${PROV}wasRevisionOf> <${EX}${assertion.revisionOf}> .`,
        `<${EX}${assertion.revisionOf}> <${PROV}wasInvalidatedBy> <${EX}${input.id}> .`,
      );
    }
  }
  return lines;
}

/**
 * The sample graph plus a history: the Topic is created, then its status and
 * title are changed together, then its Comment text is edited.
 */
function graphWithHistory(): string {
  return [
    sampleGraph(),
    // A status concept, so an event value resolves to a label rather than an IRI.
    `<${EX}status-closed> <${SKOS}prefLabel> "Closed"@en .`,
    `<${EX}topic> <${BCF}hasTopicStatus> <${EX}status-closed> .`,
    `<${EX}bob> <${DCTERMS}identifier> "bob.meyer" .`,

    // Creation: several fields reified by one activity, none a revision.
    ...activity({
      id: "activity-create",
      endedAt: "2025-01-01T09:00:00Z",
      agent: "anna",
      assertions: [
        {
          id: "assert-title-1",
          subject: `${EX}topic`,
          predicate: `${DCTERMS}title`,
          object: '"Sample topic"',
        },
        {
          id: "assert-status-1",
          subject: `${EX}topic`,
          predicate: `${BCF}hasTopicStatus`,
          object: `<${EX}status-open>`,
        },
      ],
    }),

    // One edit changing two fields: one event, two actions.
    ...activity({
      id: "activity-edit",
      endedAt: "2025-03-04T11:30:00Z",
      agent: "bob",
      assertions: [
        {
          id: "assert-status-2",
          subject: `${EX}topic`,
          predicate: `${BCF}hasTopicStatus`,
          object: `<${EX}status-closed>`,
          revisionOf: "assert-status-1",
        },
        {
          id: "assert-title-2",
          subject: `${EX}topic`,
          predicate: `${DCTERMS}title`,
          object: '"Sample topic, revised"',
          revisionOf: "assert-title-1",
        },
      ],
    }),

    // Comment history: created, then its text edited.
    ...activity({
      id: "activity-comment-create",
      endedAt: "2025-01-02T09:00:00Z",
      agent: "anna",
      assertions: [
        {
          id: "assert-comment-1",
          subject: `${EX}comment`,
          predicate: `${BCF}hasCommentText`,
          object: '"A comment."',
        },
      ],
    }),
    ...activity({
      id: "activity-comment-edit",
      endedAt: "2025-04-05T08:15:00Z",
      agent: "bob",
      assertions: [
        {
          id: "assert-comment-2",
          subject: `${EX}comment`,
          predicate: `${BCF}hasCommentText`,
          object: '"An edited comment."',
          revisionOf: "assert-comment-1",
        },
      ],
    }),
  ].join("\n");
}

interface TestService {
  origin: string;
  close(): Promise<void>;
}

async function startTestService(payload: string): Promise<TestService> {
  const gateway = createFakeGateway({ datasetDigest: "digest-1", payload });
  const store = await createProjectionStore({
    ingestor: createSparqlIngestor({
      sources: [{ id: "a", endpointUrl: "http://gateway.test/sparql" }],
      fetch: gateway.fetch,
      queries: ["CONSTRUCT { ?s ?p ?o } WHERE { ?s ?p ?o }"],
    }),
  });
  const app = createBcfServiceApp({ store });
  const server = await new Promise<Server>((resolve, reject) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
    listener.once("error", reject);
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

interface EventResponse {
  topic_guid: string;
  comment_guid?: string;
  date: string;
  author: string;
  events: Array<{ type: string; value: string | null }>;
}

test("derives Topic events from statement provenance", async () => {
  const service = await startTestService(graphWithHistory());
  try {
    const events = (await readBcfContractResponse(
      await fetch(`${service.origin}/bcf/3.0/projects/P1/topics/T1/events`),
      "/bcf/{version}/projects/{project_id}/topics/{topic_id}/events",
    )) as EventResponse[];

    assert.equal(events.length, 2, "one creation and one edit");

    // The creation reified two fields, but the Topic was created once.
    const [created, edited] = events;
    assert.equal(created?.date, "2025-01-01T09:00:00Z");
    assert.equal(created?.author, "anna.keller");
    assert.deepEqual(created?.events, [{ type: "topic_created", value: null }]);

    // One edit of two fields is one event carrying two actions, attributed to
    // the actor of that activity rather than to the Topic's creator.
    assert.equal(edited?.date, "2025-03-04T11:30:00Z");
    assert.equal(edited?.author, "bob.meyer");
    assert.deepEqual(
      [...(edited?.events ?? [])].sort((left, right) =>
        left.type.localeCompare(right.type),
      ),
      [
        // The status value is the concept's label, not its IRI, so it matches
        // what the Topic response shows for the same field.
        { type: "status_updated", value: "Closed" },
        { type: "title_updated", value: "Sample topic, revised" },
      ],
    );
  } finally {
    await service.close();
  }
});

test("derives Comment events, including the text edit", async () => {
  const service = await startTestService(graphWithHistory());
  try {
    const events = (await readBcfContractResponse(
      await fetch(
        `${service.origin}/bcf/3.0/projects/P1/topics/T1/comments/C1/events`,
      ),
      "/bcf/{version}/projects/{project_id}/topics/{topic_id}/comments/{comment_id}/events",
    )) as EventResponse[];

    assert.deepEqual(
      events.map((event) => ({
        comment: event.comment_guid,
        topic: event.topic_guid,
        author: event.author,
        events: event.events,
      })),
      [
        {
          comment: "C1",
          topic: "T1",
          author: "anna.keller",
          events: [{ type: "comment_created", value: null }],
        },
        {
          comment: "C1",
          topic: "T1",
          author: "bob.meyer",
          events: [
            { type: "comment_text_updated", value: "An edited comment." },
          ],
        },
      ],
    );
  } finally {
    await service.close();
  }
});

test("the project-wide collections carry every event, ordered by date", async () => {
  const service = await startTestService(graphWithHistory());
  try {
    const topicEvents = (await readBcfContractResponse(
      await fetch(`${service.origin}/bcf/3.0/projects/P1/topics/events`),
      "/bcf/{version}/projects/{project_id}/topics/events",
    )) as EventResponse[];
    assert.deepEqual(
      topicEvents.map((event) => event.date),
      ["2025-01-01T09:00:00Z", "2025-03-04T11:30:00Z"],
    );

    const commentEvents = (await readBcfContractResponse(
      await fetch(
        `${service.origin}/bcf/3.0/projects/P1/topics/comments/events`,
      ),
      "/bcf/{version}/projects/{project_id}/topics/comments/events",
    )) as EventResponse[];
    assert.deepEqual(
      commentEvents.map((event) => event.date),
      ["2025-01-02T09:00:00Z", "2025-04-05T08:15:00Z"],
    );
  } finally {
    await service.close();
  }
});

test("$top and $skip page an event collection", async () => {
  const service = await startTestService(graphWithHistory());
  try {
    const first = (await (
      await fetch(`${service.origin}/bcf/3.0/projects/P1/topics/events?$top=1`)
    ).json()) as EventResponse[];
    assert.deepEqual(
      first.map((event) => event.date),
      ["2025-01-01T09:00:00Z"],
    );

    const second = (await (
      await fetch(`${service.origin}/bcf/3.0/projects/P1/topics/events?$skip=1`)
    ).json()) as EventResponse[];
    assert.deepEqual(
      second.map((event) => event.date),
      ["2025-03-04T11:30:00Z"],
    );
  } finally {
    await service.close();
  }
});

test("a graph without provenance has no events, and says so with 200", async () => {
  // Hand-authored and imported data carries no reifiers. That is an empty
  // history, not an error and not a claim that nothing ever happened.
  const service = await startTestService(sampleGraph());
  try {
    const response = await fetch(
      `${service.origin}/bcf/3.0/projects/P1/topics/T1/events`,
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), []);
  } finally {
    await service.close();
  }
});

test("a Topic is created once even when two activities recorded it", async () => {
  // Hand-authored BCF data can record a Topic's fields and its opening
  // status as two activities at the same instant. Both are non-revisions, so a
  // naive per-activity grouping reports the Topic created twice. It was
  // created once, and the later activity's non-revision says nothing new.
  const payload = [
    sampleGraph(),
    ...activity({
      id: "activity-fields",
      endedAt: "2025-01-01T09:00:00Z",
      agent: "anna",
      assertions: [
        {
          id: "assert-fields",
          subject: `${EX}topic`,
          predicate: `${DCTERMS}title`,
          object: '"Sample topic"',
        },
      ],
    }),
    ...activity({
      id: "activity-opened",
      endedAt: "2025-01-01T09:00:00Z",
      agent: "anna",
      assertions: [
        {
          id: "assert-opened",
          subject: `${EX}topic`,
          predicate: `${BCF}hasTopicStatus`,
          object: `<${EX}status-open>`,
        },
      ],
    }),
  ].join("\n");

  const service = await startTestService(payload);
  try {
    const events = (await (
      await fetch(`${service.origin}/bcf/3.0/projects/P1/topics/T1/events`)
    ).json()) as EventResponse[];
    assert.deepEqual(
      events.map((event) => event.events),
      [[{ type: "topic_created", value: null }]],
    );
  } finally {
    await service.close();
  }
});

test("events for an unknown Topic or Comment are a 404", async () => {
  const service = await startTestService(graphWithHistory());
  try {
    for (const path of [
      "/bcf/3.0/projects/P1/topics/NOPE/events",
      "/bcf/3.0/projects/P1/topics/T1/comments/NOPE/events",
      "/bcf/3.0/projects/NOPE/topics/events",
    ]) {
      const response = await fetch(`${service.origin}${path}`);
      assert.equal(response.status, 404, `${path} should answer 404`);
    }
  } finally {
    await service.close();
  }
});
