import assert from "node:assert/strict";
import test from "node:test";

import {
  BCF_HAS_COMMENT_TEXT,
  resolveCommentModification,
  XSD_STRING,
} from "#shared/bcf-projection/index.js";
import type {
  QuadStore,
  RdfQuad,
  RdfTerm,
} from "@spot-demonstrator/spatial-core";

import {
  generateCreationProvenance,
  generateRevisionProvenance,
} from "./provenance.js";
import { serializeDelta } from "#shared/mutation-commands/serialize.js";
import { literal } from "#shared/mutation-commands/types.js";
import type { CommandTriple } from "#shared/mutation-commands/types.js";
import { Store } from "oxigraph";

/**
 * The generated provenance must be readable by the code that already consumes
 * hand-authored provenance. `resolveCommentModification` is the BCF service's
 * source of `modified_date` and `modified_author`, so if the writer and that
 * reader disagree, every modified Comment is served wrong.
 */

const COMMENT = "https://example.org/domhof/bcf#comment-1";
const ANNA = "https://example.org/domhof/bcf#anna";
const BOB = "https://example.org/domhof/bcf#bob";

/** Adapts an Oxigraph store to the QuadStore the projection reads. */
function asQuadStore(store: Store): QuadStore {
  return {
    get size() {
      return store.size;
    },
    getQuads(
      subject: RdfTerm | null,
      predicate: RdfTerm | null,
      object: RdfTerm | null,
      graph: RdfTerm | null,
    ): RdfQuad[] {
      return store.match(
        subject as never,
        predicate as never,
        object as never,
        graph as never,
      ) as unknown as RdfQuad[];
    },
  };
}

function storeFrom(triples: CommandTriple[]): Store {
  const store = new Store();
  store.load(serializeDelta(triples), { format: "application/trig" });
  return store;
}

test("a created Comment reports no modification", () => {
  let counter = 0;
  const provenance = generateCreationProvenance(
    {
      kind: "create",
      resourceIri: COMMENT,
      label: "Comment created",
      triples: [
        {
          subject: COMMENT,
          predicate: BCF_HAS_COMMENT_TEXT,
          object: literal("First text", XSD_STRING),
          reify: true,
        },
      ],
    },
    { iri: ANNA },
    {
      mintIri: (hint) => `https://example.org/gen#${hint}-${++counter}`,
      now: () => new Date("2026-08-03T10:00:00.000Z"),
    },
  );

  const store = storeFrom(provenance.triples);
  const modification = resolveCommentModification(asQuadStore(store), COMMENT);

  assert.equal(
    modification.modifiedDate,
    undefined,
    "a first assertion is a creation, not a modification",
  );
});

test("a revised Comment reports the reviser and the revision time", () => {
  let counter = 0;
  const mintIri = (hint: string) =>
    `https://example.org/gen#${hint}-${++counter}`;

  const creation = generateCreationProvenance(
    {
      kind: "create",
      resourceIri: COMMENT,
      label: "Comment created",
      triples: [
        {
          subject: COMMENT,
          predicate: BCF_HAS_COMMENT_TEXT,
          object: literal("First text", XSD_STRING),
          reify: true,
        },
      ],
    },
    { iri: ANNA },
    { mintIri, now: () => new Date("2026-08-03T10:00:00.000Z") },
  );

  // The creation's reifier is the one the revision supersedes.
  const previousAssertion = creation.triples.find((triple) =>
    triple.predicate.endsWith("reifies"),
  )!.subject;

  const revision = generateRevisionProvenance({
    statement: {
      subject: COMMENT,
      predicate: BCF_HAS_COMMENT_TEXT,
      object: literal("Second text", XSD_STRING),
      reify: true,
    },
    previousAssertionIri: previousAssertion,
    actor: { iri: BOB },
    label: "Comment text revised",
    options: { mintIri, now: () => new Date("2026-08-04T09:30:00.000Z") },
  });

  const store = storeFrom([
    ...creation.triples,
    ...revision.triples,
    // Asserted-current: only the newest value stays asserted.
    {
      subject: COMMENT,
      predicate: BCF_HAS_COMMENT_TEXT,
      object: literal("Second text", XSD_STRING),
    },
    {
      subject: BOB,
      predicate: "http://xmlns.com/foaf/0.1/name",
      object: literal("Bob"),
    },
  ]);

  const modification = resolveCommentModification(asQuadStore(store), COMMENT);
  assert.equal(modification.modifiedDate, "2026-08-04T09:30:00Z");
  assert.equal(modification.modifiedAuthor, "Bob");
});
