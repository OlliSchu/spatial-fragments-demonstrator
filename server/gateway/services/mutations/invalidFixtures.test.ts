import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { Store } from "oxigraph";

import { MutationRejected } from "#shared/mutation-commands/types.js";
import { validateCandidate } from "./validate.js";
import { fixtureShapes } from "./fixture.test-support.js";

/**
 * Proves the shapes reject.
 *
 * A validation suite that only checks conforming data cannot tell a working
 * shape from one whose target never matches. Each fixture breaks exactly one
 * rule, so a failure here names the rule that stopped working.
 */

const fixtureRoot = new URL(
  "../../../../vendor/bcf-shapes/test-data/",
  import.meta.url,
);

const CASES: ReadonlyArray<{
  file: string;
  focusNode: string;
  expected: RegExp;
}> = [
  {
    file: "topic-missing-title.ttl",
    focusNode: "https://example.org/fixture#topic-no-title",
    expected: /dcterms:title/u,
  },
  {
    file: "topic-two-statuses.ttl",
    focusNode: "https://example.org/fixture#topic-two-statuses",
    // The shape states no sh:message for this property, so the engine's own
    // wording is what a caller sees.
    expected: /More than 1 values/u,
  },
  {
    file: "topic-status-outside-scheme.ttl",
    focusNode: "https://example.org/fixture#topic-foreign-status",
    expected: /not a member/u,
  },
  {
    file: "viewpoint-two-cameras.ttl",
    focusNode: "https://example.org/fixture#viewpoint-two-cameras",
    // sh:not reports generically: the Viewpoint matched the "both cameras"
    // shape it was required not to match.
    expected: /does have shape/u,
  },
  {
    file: "comment-without-topic.ttl",
    focusNode: "https://example.org/fixture#comment-orphan",
    expected: /exactly one Topic/u,
  },
];

async function loadFixture(file: string): Promise<Store> {
  const store = new Store();
  store.load(
    await readFile(
      fileURLToPath(new URL("valid-project.ttl", fixtureRoot)),
      "utf8",
    ),
    { format: "text/turtle" },
  );
  store.load(
    await readFile(
      fileURLToPath(new URL(`invalid/${file}`, fixtureRoot)),
      "utf8",
    ),
    { format: "text/turtle" },
  );
  return store;
}

for (const testCase of CASES) {
  test(`rejects ${testCase.file}`, async () => {
    const candidate = await loadFixture(testCase.file);
    const shapes = await fixtureShapes();
    await assert.rejects(
      () =>
        validateCandidate({
          candidate,
          shapes,
          affectedResources: [testCase.focusNode],
        }),
      (error: unknown) => {
        assert.ok(error instanceof MutationRejected);
        assert.equal(error.kind, "shape-violation");
        const messages = error.violations
          .map((violation) => violation.message)
          .join(" | ");
        assert.match(messages, testCase.expected);
        return true;
      },
    );
  });
}

test("accepts the shared valid project on its own", async () => {
  // If the base fixture were itself invalid, every case above would pass for
  // the wrong reason.
  const store = new Store();
  store.load(
    await readFile(
      fileURLToPath(new URL("valid-project.ttl", fixtureRoot)),
      "utf8",
    ),
    { format: "text/turtle" },
  );
  await validateCandidate({
    candidate: store,
    shapes: await fixtureShapes(),
    affectedResources: ["https://example.org/fixture#project"],
  });
});
