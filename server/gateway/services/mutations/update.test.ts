import assert from "node:assert/strict";
import test from "node:test";

import {
  BCF_HAS_TOPIC_STATUS,
  DCTERMS_TITLE,
  PROV_WAS_INVALIDATED_BY,
  PROV_WAS_REVISION_OF,
  RDF_REIFIES,
} from "#shared/bcf-projection/index.js";
import { namedNode } from "oxigraph";

import { applyMutation } from "./index.js";
import { iri, literal } from "#shared/mutation-commands/types.js";
import type { UpdateCommand } from "#shared/mutation-commands/types.js";
import {
  ANNA,
  counterMinter,
  createFixtureStore,
  FIXED_NOW,
  fixtureShapes,
  STATUS_CLOSED,
  STATUS_FOREIGN,
  STATUS_OPEN,
  TOPIC,
} from "./fixture.test-support.js";

const ACTOR = { iri: ANNA, name: "Anna" };

/**
 * Update semantics: what changes, what does not, and what history that leaves.
 *
 * The asserted-current pattern makes these two properties load-bearing. The
 * current value must be the only asserted one, and the superseded value must
 * survive inside a triple term that no plain query can match.
 */

function setStatus(statusIri: string): UpdateCommand {
  return {
    kind: "update",
    resourceIri: TOPIC,
    label: "Topic status changed",
    set: [BCF_HAS_TOPIC_STATUS],
    triples: [
      {
        subject: TOPIC,
        predicate: BCF_HAS_TOPIC_STATUS,
        object: iri(statusIri),
        reify: true,
      },
    ],
  };
}

async function seedStatus(store: ReturnType<typeof createFixtureStore>) {
  // The fixture Topic has no status; give it one so a later edit is a revision
  // rather than a first assertion.
  await applyMutation(store, setStatus(STATUS_OPEN), ACTOR, {
    shapes: await fixtureShapes(),
    mintIri: counterMinter("https://example.org/seed#"),
    now: () => new Date("2026-08-01T09:00:00Z"),
  });
}

test("replaces the current value and keeps only one asserted", async () => {
  const store = createFixtureStore();
  await seedStatus(store);
  await applyMutation(store, setStatus(STATUS_CLOSED), ACTOR, {
    shapes: await fixtureShapes(),
    mintIri: counterMinter(),
    now: FIXED_NOW,
  });

  const asserted = store.match(
    namedNode(TOPIC),
    namedNode(BCF_HAS_TOPIC_STATUS),
    null,
    null,
  );
  assert.equal(asserted.length, 1, "asserted-current: one current value");
  assert.equal(asserted[0]!.object.value, STATUS_CLOSED);
});

test("keeps the superseded value reachable as history", async () => {
  const store = createFixtureStore();
  await seedStatus(store);
  await applyMutation(store, setStatus(STATUS_CLOSED), ACTOR, {
    shapes: await fixtureShapes(),
    mintIri: counterMinter(),
    now: FIXED_NOW,
  });

  const statuses = store
    .match(null, namedNode(RDF_REIFIES), null, null)
    .filter((quad) => quad.object.termType === "Quad")
    .map((quad) => (quad.object as { object: { value: string } }).object.value);

  assert.ok(
    statuses.includes(STATUS_OPEN),
    "the old value survives inside a triple term",
  );
  assert.ok(statuses.includes(STATUS_CLOSED));
});

test("marks the old assertion invalidated and the new one a revision", async () => {
  const store = createFixtureStore();
  await seedStatus(store);
  await applyMutation(store, setStatus(STATUS_CLOSED), ACTOR, {
    shapes: await fixtureShapes(),
    mintIri: counterMinter(),
    now: FIXED_NOW,
  });

  assert.equal(
    store.match(null, namedNode(PROV_WAS_INVALIDATED_BY), null, null).length,
    1,
    "the superseded assertion is invalidated, never deleted",
  );
  assert.equal(
    store.match(null, namedNode(PROV_WAS_REVISION_OF), null, null).length,
    1,
    "the new assertion revises the old, which is what marks a modification",
  );
});

test("writing the same value again changes nothing", async () => {
  const store = createFixtureStore();
  await seedStatus(store);
  const before = store.size;

  const result = await applyMutation(store, setStatus(STATUS_OPEN), ACTOR, {
    shapes: await fixtureShapes(),
    mintIri: counterMinter(),
    now: FIXED_NOW,
  });

  assert.equal(result.unchanged, true);
  assert.equal(result.activityIri, undefined, "no activity for a no-op edit");
  assert.equal(store.size, before, "a no-op edit writes nothing");
});

test("clearing a field removes it and invalidates its assertion", async () => {
  const store = createFixtureStore();
  await seedStatus(store);

  await applyMutation(
    store,
    {
      kind: "update",
      resourceIri: TOPIC,
      label: "Topic status cleared",
      set: [BCF_HAS_TOPIC_STATUS],
      triples: [],
    },
    ACTOR,
    {
      shapes: await fixtureShapes(),
      mintIri: counterMinter(),
      now: FIXED_NOW,
    },
  );

  assert.equal(
    store.match(namedNode(TOPIC), namedNode(BCF_HAS_TOPIC_STATUS), null, null)
      .length,
    0,
  );
  assert.equal(
    store.match(null, namedNode(PROV_WAS_INVALIDATED_BY), null, null).length,
    1,
    "history survives a cleared field",
  );
});

test("leaves predicates the command does not name alone", async () => {
  const store = createFixtureStore();
  await seedStatus(store);

  await applyMutation(
    store,
    {
      kind: "update",
      resourceIri: TOPIC,
      label: "Topic retitled",
      set: [DCTERMS_TITLE],
      triples: [
        {
          subject: TOPIC,
          predicate: DCTERMS_TITLE,
          object: literal("A new title"),
          reify: true,
        },
      ],
    },
    ACTOR,
    {
      shapes: await fixtureShapes(),
      mintIri: counterMinter(),
      now: FIXED_NOW,
    },
  );

  // The status was seeded and not named in `set`, so it must still be there.
  assert.equal(
    store.match(namedNode(TOPIC), namedNode(BCF_HAS_TOPIC_STATUS), null, null)
      .length,
    1,
    "a partial update is partial",
  );
});

test("rejects an update to a value outside the project scheme", async () => {
  const store = createFixtureStore();
  await seedStatus(store);
  const before = store.size;

  await assert.rejects(() =>
    applyMutation(store, setStatus(STATUS_FOREIGN), ACTOR, {
      shapes: shapes,
      mintIri: counterMinter(),
      now: FIXED_NOW,
    }),
  );
  assert.equal(store.size, before, "a rejected update commits nothing");
});

const shapes = await fixtureShapes();
