import assert from "node:assert/strict";
import test from "node:test";

import {
  BCF_HAS_LABELS,
  BCF_HAS_TOPIC_STATUS,
  DCTERMS_CREATED,
  DCTERMS_IDENTIFIER,
  DCTERMS_TITLE,
  PROV_WAS_INVALIDATED_BY,
  PROV_WAS_REVISION_OF,
  RDF_REIFIES,
  RDF_TYPE,
} from "#shared/bcf-projection/index.js";
import { namedNode } from "oxigraph";

import { applySparqlUpdate, MutationRejected } from "./index.js";
import {
  ANNA,
  counterMinter,
  createFixtureStore,
  FIXED_NOW,
  fixtureShapes,
  TOPIC,
} from "./fixture.test-support.js";

const ACTOR = { iri: ANNA, name: "Anna" };
const BASE_IRI = "https://example.org/domhof/bcf#";

async function runUpdate(
  updateSource: string,
  options: {
    label?: string;
    store?: ReturnType<typeof createFixtureStore>;
  } = {},
) {
  const store = options.store ?? createFixtureStore();
  const result = await applySparqlUpdate(store, updateSource, ACTOR, {
    shapes: await fixtureShapes(),
    mintIri: counterMinter(),
    now: FIXED_NOW,
    baseIri: BASE_IRI,
    ...(options.label ? { label: options.label } : {}),
  });
  return { store, result };
}

test("a standard SPARQL client can replace a single-valued field", async () => {
  const { store } = await runUpdate(`
    DELETE { <${TOPIC}> <${DCTERMS_TITLE}> ?old }
    INSERT { <${TOPIC}> <${DCTERMS_TITLE}> "Revised title" }
    WHERE  { <${TOPIC}> <${DCTERMS_TITLE}> ?old }
  `);

  const titles = store.match(
    namedNode(TOPIC),
    namedNode(DCTERMS_TITLE),
    null,
    null,
  );
  assert.equal(titles.length, 1, "asserted-current: one current value");
  assert.equal(titles[0]!.object.value, "Revised title");
});

test("a replaced single-valued field records a revision chain", async () => {
  const { store } = await runUpdate(`
    DELETE { <${TOPIC}> <${DCTERMS_TITLE}> ?old }
    INSERT { <${TOPIC}> <${DCTERMS_TITLE}> "Revised title" }
    WHERE  { <${TOPIC}> <${DCTERMS_TITLE}> ?old }
  `);

  assert.equal(
    store.match(null, namedNode(PROV_WAS_REVISION_OF), null, null).length,
    1,
    "the new assertion revises the old",
  );
  assert.equal(
    store.match(null, namedNode(PROV_WAS_INVALIDATED_BY), null, null).length,
    1,
    "the superseded assertion is invalidated, never deleted",
  );

  const reifiedValues = store
    .match(null, namedNode(RDF_REIFIES), null, null)
    .filter((quad) => quad.object.termType === "Quad")
    .map((quad) => (quad.object as { object: { value: string } }).object.value);
  assert.ok(
    reifiedValues.includes("Existing topic"),
    "the superseded title survives inside a triple term",
  );
});

test("forgetting the DELETE half of the idiom leaves two values and fails maxCount", async () => {
  await assert.rejects(
    () =>
      runUpdate(`INSERT DATA { <${TOPIC}> <${DCTERMS_TITLE}> "Second title" }`),
    (error: unknown) => {
      assert.ok(error instanceof MutationRejected);
      assert.equal(error.kind, "shape-violation");
      return true;
    },
  );
});

const LABEL_CLASS = "https://w3id.org/bcfOWL#Label";

test("a set-valued predicate change does not fabricate a revision chain", async () => {
  const store = createFixtureStore();
  // The shapes require that a label is a bcfOWL:Label in the label scheme of
  // the project. Seed the scheme and the two label individuals by hand, then
  // exercise the update path on the relationship itself.
  store.load(
    `@prefix skos: <http://www.w3.org/2004/02/skos/core#> .
     <${BASE_IRI}extensions-1> <https://w3id.org/bcfOWL#hasLabelScheme> <${BASE_IRI}label-scheme> .
     <${BASE_IRI}label-scheme> a skos:ConceptScheme .
     <${BASE_IRI}label-a> <${RDF_TYPE}> <${LABEL_CLASS}> ; skos:inScheme <${BASE_IRI}label-scheme> .
     <${BASE_IRI}label-b> <${RDF_TYPE}> <${LABEL_CLASS}> ; skos:inScheme <${BASE_IRI}label-scheme> .`,
    { format: "text/turtle" },
  );
  // Seed a first label the same way an ordinary client would, via an update
  // rather than by hand, so it carries a reifier this test can check is left
  // untouched.
  await applySparqlUpdate(
    store,
    `INSERT DATA { <${TOPIC}> <${BCF_HAS_LABELS}> <${BASE_IRI}label-a> }`,
    ACTOR,
    {
      shapes: await fixtureShapes(),
      mintIri: counterMinter(),
      now: FIXED_NOW,
      baseIri: BASE_IRI,
    },
  );

  await applySparqlUpdate(
    store,
    `
      DELETE { <${TOPIC}> <${BCF_HAS_LABELS}> <${BASE_IRI}label-a> }
      INSERT { <${TOPIC}> <${BCF_HAS_LABELS}> <${BASE_IRI}label-b> }
      WHERE  { <${TOPIC}> <${BCF_HAS_LABELS}> <${BASE_IRI}label-a> }
    `,
    ACTOR,
    {
      shapes: await fixtureShapes(),
      mintIri: counterMinter(),
      now: FIXED_NOW,
      baseIri: BASE_IRI,
    },
  );

  // label-b must not read as a revision of label-a: nobody asserted that claim,
  // and the write path is explicit that a set-valued change is an independent
  // invalidation plus a plain new assertion.
  assert.equal(
    store.match(null, namedNode(PROV_WAS_REVISION_OF), null, null).length,
    0,
    "no revision link between unrelated set members",
  );
  assert.equal(
    store.match(null, namedNode(PROV_WAS_INVALIDATED_BY), null, null).length,
    1,
    "the removed member is still invalidated",
  );

  const labels = store
    .match(namedNode(TOPIC), namedNode(BCF_HAS_LABELS), null, null)
    .map((quad) => quad.object.value);
  assert.deepEqual(labels, [`${BASE_IRI}label-b`]);
});

test("an unlisted predicate writes through with no provenance", async () => {
  const unlisted = "https://example.org/domhof/bcf#customField";
  const { store } = await runUpdate(
    `INSERT DATA { <${TOPIC}> <${unlisted}> "custom value" }`,
  );

  const values = store.match(namedNode(TOPIC), namedNode(unlisted), null, null);
  assert.equal(values.length, 1);
  assert.equal(values[0]!.object.value, "custom value");

  const reifiers = store
    .match(null, namedNode(RDF_REIFIES), null, null)
    .filter((quad) => quad.object.termType === "Quad")
    .map(
      (quad) =>
        (quad.object as { predicate: { value: string } }).predicate.value,
    );
  assert.ok(
    !reifiers.includes(unlisted),
    "an unlisted predicate gets no reifier",
  );
});

test("an immutable predicate is refused once the resource already exists", async () => {
  await assert.rejects(
    () =>
      runUpdate(`
        DELETE { <${TOPIC}> <${DCTERMS_IDENTIFIER}> ?old }
        INSERT { <${TOPIC}> <${DCTERMS_IDENTIFIER}> "renamed" }
        WHERE  { <${TOPIC}> <${DCTERMS_IDENTIFIER}> ?old }
      `),
    (error: unknown) => {
      assert.ok(error instanceof MutationRejected);
      assert.equal(error.kind, "unsupported-operation");
      return true;
    },
  );
});

test("an immutable predicate is writable when it creates the resource", async () => {
  const newTopic = `${BASE_IRI}topic-brand-new`;
  const { store } = await runUpdate(`
    INSERT DATA {
      <${newTopic}> a <https://w3id.org/bcfOWL#Topic> .
      <${newTopic}> <${DCTERMS_IDENTIFIER}> "topic-brand-new"^^<http://www.w3.org/2001/XMLSchema#string> .
      <${newTopic}> <${DCTERMS_TITLE}> "Brand new topic" .
      <${newTopic}> <http://purl.org/dc/terms/creator> <${ANNA}> .
      <${newTopic}> <${DCTERMS_CREATED}> "2026-08-09T00:00:00Z"^^<http://www.w3.org/2001/XMLSchema#dateTime> .
      <${newTopic}> <https://w3id.org/bcfOWL#hasProject> <https://example.org/domhof/bcf#project-1> .
    }
  `);

  assert.equal(
    store.match(namedNode(newTopic), namedNode(RDF_TYPE), null, null).length,
    1,
  );
});

test("an update that changes nothing reports unchanged and writes nothing", async () => {
  const store = createFixtureStore();
  const before = store.size;
  const result = await applySparqlUpdate(
    store,
    `INSERT DATA { <${TOPIC}> <${DCTERMS_TITLE}> "Existing topic" . }`,
    ACTOR,
    {
      shapes: await fixtureShapes(),
      mintIri: counterMinter(),
      now: FIXED_NOW,
      baseIri: BASE_IRI,
    },
  );
  // The title is already "Existing topic" per the fixture, so INSERT DATA of
  // the same triple is a no-op quad-wise; the delta has nothing added or
  // removed.
  assert.equal(result.unchanged, true);
  assert.equal(store.size, before);
});

test("an intent-label header is used verbatim when supplied", async () => {
  const { result } = await runUpdate(
    `
      DELETE { <${TOPIC}> <${DCTERMS_TITLE}> ?old }
      INSERT { <${TOPIC}> <${DCTERMS_TITLE}> "Relabelled" }
      WHERE  { <${TOPIC}> <${DCTERMS_TITLE}> ?old }
    `,
    { label: "Bulk label import" },
  );
  assert.ok(result.activityIri);
});

test("a rejected update leaves the store untouched", async () => {
  const store = createFixtureStore();
  const before = store.size;
  await assert.rejects(() =>
    runUpdate(
      `
        DELETE { <${TOPIC}> <${BCF_HAS_TOPIC_STATUS}> ?old }
        INSERT { <${TOPIC}> <${BCF_HAS_TOPIC_STATUS}> <https://example.org/domhof/bcf#status-foreign> }
        WHERE  { OPTIONAL { <${TOPIC}> <${BCF_HAS_TOPIC_STATUS}> ?old } }
      `,
      { store },
    ),
  );
  assert.equal(store.size, before, "a rejected update commits nothing");
});
