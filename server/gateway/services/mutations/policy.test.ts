import assert from "node:assert/strict";
import test from "node:test";

import {
  assertCommandAllowed,
  assertUpdateAllowed,
  isProtectedGraph,
  MutationRejected,
} from "./index.js";
import { iri } from "#shared/mutation-commands/types.js";
import type { MutationCommand } from "#shared/mutation-commands/types.js";

/**
 * Network isolation is necessary but not sufficient, so tests must prove every
 * mutation entry point rejects protected graph operations. These are those
 * tests.
 */

test("recognises provenance graph names", () => {
  assert.equal(isProtectedGraph("https://example.org/graphs/provenance"), true);
  assert.equal(isProtectedGraph("https://example.org/graph#provenance"), true);
  assert.equal(isProtectedGraph("https://example.org/graphs/domain"), false);
});

const DESTRUCTIVE_FORMS: Record<string, string> = {
  DROP: "DROP GRAPH <https://example.org/g>",
  CLEAR: "CLEAR GRAPH <https://example.org/g>",
  MOVE: "MOVE GRAPH <https://example.org/a> TO GRAPH <https://example.org/b>",
  COPY: "COPY GRAPH <https://example.org/a> TO GRAPH <https://example.org/b>",
  LOAD: "LOAD <https://example.org/data.ttl>",
};

for (const [keyword, source] of Object.entries(DESTRUCTIVE_FORMS)) {
  test(`rejects SPARQL ${keyword}`, () => {
    assert.throws(
      () => assertUpdateAllowed(source),
      (error: unknown) => {
        assert.ok(error instanceof MutationRejected);
        assert.equal(error.kind, "unsupported-operation");
        return true;
      },
    );
  });
}

// AssertUpdateAllowed stops refusing DELETE. `POST /mutations` no
// longer exists to carry a typed command, so the ordinary SPARQL idiom for
// replacing a single-valued field — DELETE the old value, INSERT the new one
// — has to be permitted, or the write path stays closed.
test("allows an update containing DELETE", () => {
  assert.doesNotThrow(() =>
    assertUpdateAllowed(
      "DELETE { ?s <https://example.org/p> ?old } INSERT { ?s <https://example.org/p> <https://example.org/new> } WHERE { ?s <https://example.org/p> ?old }",
    ),
  );
  assert.doesNotThrow(() =>
    assertUpdateAllowed(
      "DELETE DATA { <https://example.org/s> <https://example.org/p> <https://example.org/o> }",
    ),
  );
});

test("rejects an update targeting a provenance graph", () => {
  assert.throws(
    () =>
      assertUpdateAllowed(
        "INSERT DATA { GRAPH <https://example.org/provenance> { <a> <b> <c> } }",
      ),
    (error: unknown) => {
      assert.ok(error instanceof MutationRejected);
      assert.equal(error.kind, "protected-graph");
      return true;
    },
  );
});

test("allows an ordinary insert into a domain graph", () => {
  assert.doesNotThrow(() =>
    assertUpdateAllowed(
      "INSERT DATA { GRAPH <https://example.org/domain> { <a> <b> <c> } }",
    ),
  );
});

test("does not trip on a resource whose name contains a keyword", () => {
  // A word-boundary match, so "dropbox" is not a DROP.
  assert.doesNotThrow(() =>
    assertUpdateAllowed(
      "INSERT DATA { <https://example.org/dropbox> <b> <c> }",
    ),
  );
});

test("rejects a command that asserts into the provenance namespace", () => {
  const command: MutationCommand = {
    kind: "create",
    resourceIri: "https://example.org/provenance/forged-assertion",
    label: "Forged",
    triples: [
      {
        subject: "https://example.org/provenance/forged-assertion",
        predicate: "https://example.org/p",
        object: iri("https://example.org/o"),
      },
    ],
  };

  assert.throws(
    () => assertCommandAllowed(command),
    (error: unknown) => {
      assert.ok(error instanceof MutationRejected);
      assert.equal(error.kind, "protected-graph");
      return true;
    },
  );
});
