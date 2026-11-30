import assert from "node:assert/strict";
import test from "node:test";

import {
  BCF_HAS_COMMENT_TEXT,
  BCF_HAS_PROJECT,
  BCF_HAS_TOPIC,
  BCF_HAS_TOPIC_STATUS,
  BCF_TOPIC,
  BCF_COMMENT,
  DCTERMS_CREATED,
  DCTERMS_CREATOR,
  DCTERMS_IDENTIFIER,
  DCTERMS_TITLE,
  PROV_WAS_ASSOCIATED_WITH,
  PROV_WAS_GENERATED_BY,
  PROV_WAS_REVISION_OF,
  RDF_REIFIES,
  RDF_TYPE,
  XSD_DATE_TIME,
  XSD_STRING,
} from "#shared/bcf-projection/index.js";
import { namedNode, Store } from "oxigraph";

import { applyMutation } from "./index.js";
import { serializePrefixHeader } from "../../domain/mutationDocument.js";
import {
  iri,
  literal,
  MutationRejected,
} from "#shared/mutation-commands/types.js";
import type {
  CreateCommand,
  MutationCommand,
} from "#shared/mutation-commands/types.js";
import {
  ANNA,
  counterMinter,
  createFixtureStore,
  FIXED_NOW,
  fixtureShapes,
  PROJECT,
  STATUS_FOREIGN,
  STATUS_OPEN,
  TOPIC,
} from "./fixture.test-support.js";

const ACTOR = { iri: ANNA, name: "Anna" };

function createTopicCommand(
  overrides: Partial<CreateCommand> = {},
  statusIri = STATUS_OPEN,
): CreateCommand {
  const resourceIri = "https://example.org/domhof/bcf#topic-new";
  return {
    kind: "create",
    resourceIri,
    label: "Topic created",
    triples: [
      { subject: resourceIri, predicate: RDF_TYPE, object: iri(BCF_TOPIC) },
      {
        subject: resourceIri,
        predicate: DCTERMS_IDENTIFIER,
        object: literal("topic-new", XSD_STRING),
      },
      {
        subject: resourceIri,
        predicate: DCTERMS_TITLE,
        object: literal("A new topic"),
      },
      {
        subject: resourceIri,
        predicate: DCTERMS_CREATOR,
        object: iri(ANNA),
      },
      {
        subject: resourceIri,
        predicate: DCTERMS_CREATED,
        object: literal("2026-08-03T12:00:00Z", XSD_DATE_TIME),
      },
      {
        subject: resourceIri,
        predicate: BCF_HAS_PROJECT,
        object: iri(PROJECT),
      },
      {
        subject: resourceIri,
        predicate: BCF_HAS_TOPIC_STATUS,
        object: iri(statusIri),
        reify: true,
      },
    ],
    ...overrides,
  };
}

async function applyTopic(command: MutationCommand) {
  const store = createFixtureStore();
  const result = await applyMutation(store, command, ACTOR, {
    shapes: await fixtureShapes(),
    mintIri: counterMinter(),
    now: FIXED_NOW,
  });
  return { store, result };
}

test("commits a conforming Topic with its domain triples", async () => {
  const { store, result } = await applyTopic(createTopicCommand());

  const titles = store.match(
    namedNode(result.resourceIri),
    namedNode(DCTERMS_TITLE),
    null,
    null,
  );
  assert.equal(titles.length, 1);
  assert.equal(titles[0]!.object.value, "A new topic");
});

test("reifies the mutable status statement and attributes it to the actor", async () => {
  const { store, result } = await applyTopic(createTopicCommand());

  const reifiers = store.match(null, namedNode(RDF_REIFIES), null, null);
  assert.equal(reifiers.length, 1, "exactly one reifiable statement");

  const term = reifiers[0]!.object;
  assert.equal(
    term.termType,
    "Quad",
    "rdf:reifies takes an RDF 1.2 triple term",
  );
  assert.equal(term.predicate.value, BCF_HAS_TOPIC_STATUS);
  assert.equal(term.object.value, STATUS_OPEN);

  const activity = store.match(
    reifiers[0]!.subject,
    namedNode(PROV_WAS_GENERATED_BY),
    null,
    null,
  );
  assert.equal(activity.length, 1);
  assert.equal(activity[0]!.object.value, result.activityIri);

  const agent = store.match(
    namedNode(result.activityIri!),
    namedNode(PROV_WAS_ASSOCIATED_WITH),
    null,
    null,
  );
  assert.equal(
    agent[0]!.object.value,
    ANNA,
    "time and agent live on the activity",
  );
});

test("a creation reifier carries no prov:wasRevisionOf", async () => {
  // resolveCommentModification treats a reifier without wasRevisionOf as the
  // creation of a value rather than a modification. Emitting one here would
  // make a freshly created resource report a modified_date.
  const { store } = await applyTopic(createTopicCommand());
  assert.equal(
    store.match(null, namedNode(PROV_WAS_REVISION_OF), null, null).length,
    0,
  );
});

test("does not assert dcterms:modified", async () => {
  // Modification is derived from the latest activity. A second encoding would
  // be a consistency risk without adding information.
  const { store } = await applyTopic(createTopicCommand());
  assert.equal(
    store.match(
      null,
      namedNode("http://purl.org/dc/terms/modified"),
      null,
      null,
    ).length,
    0,
  );
});

test("rejects a Topic without a title", async () => {
  const command = createTopicCommand();
  command.triples = command.triples.filter(
    (triple) => triple.predicate !== DCTERMS_TITLE,
  );

  await assert.rejects(
    () => applyTopic(command),
    (error: unknown) => {
      assert.ok(error instanceof MutationRejected);
      assert.equal(error.kind, "shape-violation");
      assert.ok(
        error.violations.some((violation) =>
          violation.message.includes("dcterms:title"),
        ),
        `expected a title message, got ${JSON.stringify(error.violations)}`,
      );
      return true;
    },
  );
});

test("rejects a status outside the project's status scheme", async () => {
  // Proves the SHACL-SPARQL shape is wired. Without the sparql target
  // resolvers this constraint silently passes.
  await assert.rejects(
    () => applyTopic(createTopicCommand({}, STATUS_FOREIGN)),
    (error: unknown) => {
      assert.ok(error instanceof MutationRejected);
      assert.equal(error.kind, "shape-violation");
      assert.ok(
        error.violations.some((violation) =>
          violation.message.includes("not a member"),
        ),
        `expected a scheme-membership message, got ${JSON.stringify(error.violations)}`,
      );
      return true;
    },
  );
});

test("leaves the store untouched when validation rejects", async () => {
  const store = createFixtureStore();
  const before = store.size;
  const command = createTopicCommand();
  command.triples = command.triples.filter(
    (triple) => triple.predicate !== DCTERMS_TITLE,
  );

  const shapes = await fixtureShapes();
  await assert.rejects(() =>
    applyMutation(store, command, ACTOR, {
      shapes,
      mintIri: counterMinter(),
      now: FIXED_NOW,
    }),
  );
  assert.equal(store.size, before, "a rejected mutation commits nothing");
});

test("commits a Comment that references an existing Topic", async () => {
  const resourceIri = "https://example.org/domhof/bcf#comment-new";
  const command: MutationCommand = {
    kind: "create",
    resourceIri,
    label: "Comment created",
    affectedResources: [TOPIC],
    triples: [
      { subject: resourceIri, predicate: RDF_TYPE, object: iri(BCF_COMMENT) },
      {
        subject: resourceIri,
        predicate: DCTERMS_IDENTIFIER,
        object: literal("comment-new", XSD_STRING),
      },
      {
        subject: resourceIri,
        predicate: BCF_HAS_COMMENT_TEXT,
        object: literal("Please inspect this.", XSD_STRING),
        reify: true,
      },
      { subject: resourceIri, predicate: DCTERMS_CREATOR, object: iri(ANNA) },
      {
        subject: resourceIri,
        predicate: DCTERMS_CREATED,
        object: literal("2026-08-03T12:00:00Z", XSD_DATE_TIME),
      },
      { subject: resourceIri, predicate: BCF_HAS_TOPIC, object: iri(TOPIC) },
      {
        subject: resourceIri,
        predicate: BCF_HAS_PROJECT,
        object: iri(PROJECT),
      },
    ],
  };

  const store = createFixtureStore();
  const result = await applyMutation(store, command, ACTOR, {
    shapes: await fixtureShapes(),
    mintIri: counterMinter(),
    now: FIXED_NOW,
  });

  const text = store.match(
    namedNode(result.resourceIri),
    namedNode(BCF_HAS_COMMENT_TEXT),
    null,
    null,
  );
  assert.equal(text.length, 1);

  // The comment text is reifiable, so its reifier must quote that statement.
  const reifiers = store.match(null, namedNode(RDF_REIFIES), null, null);
  assert.equal(reifiers.length, 1);
  const quoted = reifiers[0]!.object;
  assert.equal(quoted.termType, "Quad");
  assert.equal(
    (quoted as { predicate: { value: string } }).predicate.value,
    BCF_HAS_COMMENT_TEXT,
  );
});

test("persists the delta before it reaches the store", async () => {
  const persisted: string[] = [];
  let declarations = "";
  const store = createFixtureStore();
  await applyMutation(store, createTopicCommand(), ACTOR, {
    shapes: await fixtureShapes(),
    mintIri: counterMinter(),
    now: FIXED_NOW,
    persist: async (delta, _retraction, prefixes) => {
      persisted.push(delta);
      declarations = serializePrefixHeader(prefixes);
    },
  });

  assert.equal(persisted.length, 1);
  assert.match(persisted[0]!, /<<\(/u, "triple terms survive serialization");
  assert.doesNotMatch(
    persisted[0]!,
    /@prefix/u,
    "a block leaves its declarations to the log's shared header",
  );

  // The persisted text is prefixed for a human reader, so asserting on an
  // expanded IRI would only test the presentation. What has to hold is that it
  // parses back to the reifier the store received, once the header the log
  // keeps for every block is put in front of it.
  const replayed = new Store();
  replayed.load(`${declarations}\n${persisted[0]!}`, {
    format: "application/trig",
  });
  const reifications = replayed.match(null, namedNode(RDF_REIFIES), null, null);
  assert.equal(reifications.length, 1);
  assert.equal(reifications[0]!.object.termType, "Quad");
});
