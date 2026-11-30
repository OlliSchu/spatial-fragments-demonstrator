import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import { projectDir, serve } from "../services.js";
import { runE1 } from "./e1.js";

/**
 * Evaluation E1 on `data/domhof-6`. The expected numbers are the result of
 * the current graph. If a change of the graph or of a query changes them,
 * compare the new result with the files, and change the numbers only when
 * the new result is correct.
 */
describe("E1: implicit links in Domhof 6", async () => {
  const graph = await serve(projectDir("domhof-6"));
  after(() => graph.close());
  const result = await runE1(graph);

  it("finds pictures near the damage from the AssetSpace", () => {
    assert.equal(result.assetSpace.length, 8);
  });

  it("finds the same pictures from the DocumentSpace", () => {
    assert.deepEqual(result.documentSpace, result.assetSpace);
  });

  it("excludes the pictures of other storeys", () => {
    assert.equal(result.excluded.length, 3);
    for (const picture of result.excluded) {
      assert.ok(result.metricOnly.includes(picture));
      assert.ok(!result.assetSpace.includes(picture));
    }
  });
});
