import assert from "node:assert/strict";
import test from "node:test";

import {
  filteredOccurrenceIds,
  restoredOccurrenceIds,
  summarize,
  type QueryFilterState,
} from "../../domain/queryFilter.js";
import type { SpatialQueryIntent } from "../../domain/spatialQueryIntent.js";

const intent: SpatialQueryIntent = {
  origin: {
    kind: "occurrence",
    occurrenceId: "occurrence:room",
    entityId: "entity:room",
    geometryMode: "auto",
  },
  targetRoles: ["document"],
  relationship: "inside",
  scope: { kind: "project" },
};

function state(overrides: Partial<QueryFilterState> = {}): QueryFilterState {
  return {
    intent,
    summary: "Inside Room 1.14",
    originOccurrenceId: "occurrence:room",
    resultOccurrenceIds: ["occurrence:picture-2", "occurrence:picture-5"],
    resultEntityIds: [],
    restoreRoles: new Set(["space", "document"]),
    restoreVisibleOccurrenceIds: new Set([
      "occurrence:room",
      "occurrence:picture-2",
      "occurrence:picture-5",
      "occurrence:corridor",
    ]),
    ...overrides,
  };
}

test("the filter leaves only the origin and the results visible", () => {
  assert.deepEqual([...filteredOccurrenceIds(state())].sort(), [
    "occurrence:picture-2",
    "occurrence:picture-5",
    "occurrence:room",
  ]);
});

test("the origin stays visible even when it is not among the results", () => {
  const visible = filteredOccurrenceIds(
    state({ resultOccurrenceIds: ["occurrence:topic-8"] }),
  );
  assert.ok(visible.has("occurrence:room"));
});

test("a query with no origin occurrence shows only its results", () => {
  const visible = filteredOccurrenceIds(
    state({ originOccurrenceId: undefined }),
  );
  assert.deepEqual([...visible].sort(), [
    "occurrence:picture-2",
    "occurrence:picture-5",
  ]);
});

test("clearing restores what was visible, not everything", () => {
  // `occurrence:hidden-before` was already hidden when the query ran, so it
  // must not reappear when the filter is cleared (§10).
  const restored = restoredOccurrenceIds(state());
  assert.ok(restored.has("occurrence:corridor"));
  assert.ok(!restored.has("occurrence:hidden-before"));
});

test("clearing restores a copy, so the caller cannot mutate the filter", () => {
  const filter = state();
  const restored = restoredOccurrenceIds(filter);
  restored.add("occurrence:new");
  assert.ok(!filter.restoreVisibleOccurrenceIds.has("occurrence:new"));
});

test("the pill names the relation and the origin", () => {
  assert.equal(summarize(intent, "Room 1.14"), "Inside Room 1.14");
  assert.equal(
    summarize({ ...intent, relationship: "contains" }, "Picture-5"),
    "Containing Picture-5",
  );
  assert.equal(
    summarize({ ...intent, relationship: "touches" }, "Room 1.14"),
    "Touching Room 1.14",
  );
  assert.equal(
    summarize(
      { ...intent, relationship: "withinDistance", distance: 2 },
      "the picked point",
    ),
    "Within 2 of the picked point",
  );
  assert.equal(
    summarize(
      { ...intent, relationship: "nearest", nearestCount: 10 },
      "camera",
    ),
    "Nearest to camera",
  );
});
