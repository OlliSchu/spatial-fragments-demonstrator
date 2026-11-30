import assert from "node:assert/strict";
import test from "node:test";

import { createSparqlIngestor } from "./clients/sparqlIngestor.js";
import { IngestError } from "./domain/ingest.js";
import { buildBcfProjection } from "./domain/buildBcfProjection.js";
import { createProjectionStore } from "./services/projectionStore.js";
import { topicKey, viewpointKey } from "./domain/projection.js";
import { createFakeGateway, sampleGraph } from "./fakeGateway.test-support.js";

/** The ingest queries are stubbed so the test never depends on the disk. */
const QUERIES = ["CONSTRUCT { ?s ?p ?o } WHERE { ?s ?p ?o }"];

test("fetches over the SPARQL protocol and unions into one store", async () => {
  const gateway = createFakeGateway({
    datasetDigest: "digest-1",
    payload: sampleGraph(),
  });
  const ingestor = createSparqlIngestor({
    sources: [{ id: "a", endpointUrl: "http://gateway.test/sparql" }],
    fetch: gateway.fetch,
    queries: QUERIES,
  });

  const result = await ingestor.ingest();

  assert.equal(result.snapshots.length, 1);
  assert.equal(result.snapshots[0]?.datasetDigest, "digest-1");
  assert.ok(result.totalQuadCount > 0);
  assert.equal(gateway.queryRequests, QUERIES.length);
});

test("unions two sources and collapses duplicate triples", async () => {
  // Both sources return the same graph. A set union must not double it.
  const first = createFakeGateway({
    datasetDigest: "digest-a",
    payload: sampleGraph(),
  });
  const second = createFakeGateway({
    datasetDigest: "digest-b",
    payload: sampleGraph(),
  });

  const single = await createSparqlIngestor({
    sources: [{ id: "a", endpointUrl: "http://a.test/sparql" }],
    fetch: first.fetch,
    queries: QUERIES,
  }).ingest();

  const combined = await createSparqlIngestor({
    sources: [
      { id: "a", endpointUrl: "http://a.test/sparql" },
      { id: "b", endpointUrl: "http://b.test/sparql" },
    ],
    fetch: ((input, init) =>
      String(input).includes("b.test")
        ? second.fetch(input, init)
        : first.fetch(input, init)) as typeof globalThis.fetch,
    queries: QUERIES,
  }).ingest();

  assert.equal(combined.totalQuadCount, single.totalQuadCount);
  assert.equal(combined.snapshots.length, 2);
  // Identical graphs mean every subject overlaps, which the counter reports.
  assert.ok(combined.collidingSubjectCount > 0);
});

test("reuses a source whose digest is unchanged", async () => {
  const gateway = createFakeGateway({
    datasetDigest: "digest-1",
    payload: sampleGraph(),
  });
  const ingestor = createSparqlIngestor({
    sources: [{ id: "a", endpointUrl: "http://gateway.test/sparql" }],
    fetch: gateway.fetch,
    queries: QUERIES,
  });

  const first = await ingestor.ingest();
  const queriesAfterFirst = gateway.queryRequests;

  const second = await ingestor.ingest(first.snapshots);

  // The digest did not move, so no CONSTRUCT is issued a second time.
  assert.equal(gateway.queryRequests, queriesAfterFirst);
  assert.equal(second.totalQuadCount, first.totalQuadCount);
});

test("refetches a source whose digest changed", async () => {
  const gateway = createFakeGateway({
    datasetDigest: "digest-1",
    payload: sampleGraph(),
  });
  const ingestor = createSparqlIngestor({
    sources: [{ id: "a", endpointUrl: "http://gateway.test/sparql" }],
    fetch: gateway.fetch,
    queries: QUERIES,
  });

  const first = await ingestor.ingest();
  const queriesAfterFirst = gateway.queryRequests;

  gateway.update({
    datasetDigest: "digest-2",
    payload: sampleGraph({ extraTopic: true }),
  });
  const second = await ingestor.ingest(first.snapshots);

  assert.ok(gateway.queryRequests > queriesAfterFirst);
  assert.ok(second.totalQuadCount > first.totalQuadCount);
});

test("probeDigests reads health without running any CONSTRUCT", async () => {
  const gateway = createFakeGateway({
    datasetDigest: "digest-1",
    payload: sampleGraph(),
  });
  const ingestor = createSparqlIngestor({
    sources: [{ id: "a", endpointUrl: "http://gateway.test/sparql" }],
    fetch: gateway.fetch,
    queries: QUERIES,
  });

  const digests = await ingestor.probeDigests();

  assert.deepEqual(digests, [
    { sourceId: "a", datasetId: "test", datasetDigest: "digest-1" },
  ]);
  // Polling must stay cheap: a digest probe issues no query.
  assert.equal(gateway.queryRequests, 0);
});

test("a failing source reports the status", async () => {
  const gateway = createFakeGateway({
    datasetDigest: "digest-1",
    payload: "",
    queryStatus: 500,
  });
  const ingestor = createSparqlIngestor({
    sources: [{ id: "a", endpointUrl: "http://gateway.test/sparql" }],
    fetch: gateway.fetch,
    queries: QUERIES,
  });

  await assert.rejects(() => ingestor.ingest(), /failed with status 500/u);
});

test("a source without a digest is rejected", async () => {
  const fetchImplementation = (async () =>
    Response.json({ ok: true })) as typeof globalThis.fetch;
  const ingestor = createSparqlIngestor({
    sources: [{ id: "a", endpointUrl: "http://gateway.test/sparql" }],
    fetch: fetchImplementation,
    queries: QUERIES,
  });

  await assert.rejects(
    () => ingestor.ingest(),
    /does not report a dataset id and digest/u,
  );
});

test("duplicate source ids are rejected", () => {
  assert.throws(
    () =>
      createSparqlIngestor({
        sources: [
          { id: "a", endpointUrl: "http://a.test/sparql" },
          { id: "a", endpointUrl: "http://b.test/sparql" },
        ],
        queries: QUERIES,
      }),
    IngestError,
  );
});

test("a non-http endpoint is rejected", async () => {
  const gateway = createFakeGateway({
    datasetDigest: "d",
    payload: sampleGraph(),
  });
  const ingestor = createSparqlIngestor({
    sources: [{ id: "a", endpointUrl: "ftp://gateway.test/sparql" }],
    // The health probe is reached first, so it is stubbed to succeed.
    fetch: (async (input, init) =>
      String(input).endsWith("/health")
        ? Response.json({ datasetId: "t", datasetDigest: "d" })
        : gateway.fetch(input, init)) as typeof globalThis.fetch,
    queries: QUERIES,
  });

  await assert.rejects(() => ingestor.ingest(), /http or https/u);
});

test("the projection composes the full transformation chain", async () => {
  const gateway = createFakeGateway({
    datasetDigest: "digest-1",
    payload: sampleGraph(),
  });
  const ingestor = createSparqlIngestor({
    sources: [{ id: "a", endpointUrl: "http://gateway.test/sparql" }],
    fetch: gateway.fetch,
    queries: QUERIES,
  });

  const projection = buildBcfProjection(await ingestor.ingest());
  const viewpoint = projection.viewpointByGuid.get(
    viewpointKey("P1", "T1", "V1"),
  );

  assert.ok(viewpoint, "expected the viewpoint to project");
  assert.equal(viewpoint.camera?.projection, "perspective");
  // The pose sits at (1,2,3) inside a floor at (100,0,0). A truncated chain
  // would report (1,2,3) here.
  assert.deepEqual(viewpoint.camera?.cameraViewPoint, { x: 101, y: 2, z: 3 });
  assert.equal(projection.invalidViewpoints.size, 0);
});

test("the store swaps atomically and reuses unchanged sources", async () => {
  const gateway = createFakeGateway({
    datasetDigest: "digest-1",
    payload: sampleGraph(),
  });
  const ingestor = createSparqlIngestor({
    sources: [{ id: "a", endpointUrl: "http://gateway.test/sparql" }],
    fetch: gateway.fetch,
    queries: QUERIES,
  });

  const store = await createProjectionStore({ ingestor });
  const before = store.current();
  assert.equal(before.topicByGuid.size, 1);

  gateway.update({
    datasetDigest: "digest-2",
    payload: sampleGraph({ extraTopic: true }),
  });
  await store.reload({ kind: "digest-changed", sourceIds: ["a"] });

  const after = store.current();
  assert.equal(after.topicByGuid.size, 2);
  assert.equal(store.lastReloadReason().kind, "digest-changed");
  // The previous projection stays intact, which is what lets an in-flight
  // request keep reading a consistent view during a reload.
  assert.equal(before.topicByGuid.size, 1);
  assert.ok(before.topicByGuid.has(topicKey("P1", "T1")));
});

test("concurrent reloads coalesce into one ingest", async () => {
  const gateway = createFakeGateway({
    datasetDigest: "digest-1",
    payload: sampleGraph(),
  });
  const ingestor = createSparqlIngestor({
    sources: [{ id: "a", endpointUrl: "http://gateway.test/sparql" }],
    fetch: gateway.fetch,
    queries: QUERIES,
  });
  const store = await createProjectionStore({ ingestor });

  gateway.update({ datasetDigest: "digest-2" });
  const queriesBefore = gateway.queryRequests;

  const [first, second] = await Promise.all([
    store.reload({ kind: "manual" }),
    store.reload({ kind: "manual" }),
  ]);

  // Two overlapping reloads must cost one ingest, not two.
  assert.equal(first, second);
  assert.equal(gateway.queryRequests - queriesBefore, QUERIES.length);
});
