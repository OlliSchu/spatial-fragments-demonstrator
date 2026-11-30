import assert from "node:assert/strict";
import test from "node:test";

import type {
  Matrix4,
  SpatialOccurrence,
} from "@spot-demonstrator/spatial-core";

import {
  hiddenWithDescendants,
  visibleOutlinerEntries,
} from "./outlinerTree.js";

const IDENTITY: Matrix4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function occurrence(
  id: string,
  entityId: string,
  parentOccurrenceId?: string,
): SpatialOccurrence {
  return {
    id,
    entityId,
    appearanceId: `${id}-appearance`,
    appearancePath: [`${id}-appearance`],
    parentOccurrenceId,
    worldMatrix: IDENTITY,
  };
}

// sheet -> damage-2, damage-3 (siblings, both depth 1)
const occurrences = [
  occurrence("occurrence:sheet", "sheet"),
  occurrence("occurrence:sheet/damage-2", "damage-2", "occurrence:sheet"),
  occurrence("occurrence:sheet/damage-3", "damage-3", "occurrence:sheet"),
];

test("without a visibility filter every occurrence is listed", () => {
  const entries = visibleOutlinerEntries(occurrences, new Set());
  assert.deepEqual(
    entries.map((entry) => entry.occurrence.id),
    [
      "occurrence:sheet",
      "occurrence:sheet/damage-2",
      "occurrence:sheet/damage-3",
    ],
  );
});

test("a visibility filter omits rows outside the visible set", () => {
  const entries = visibleOutlinerEntries(
    occurrences,
    new Set(),
    new Set(["occurrence:sheet/damage-2"]),
  );
  assert.deepEqual(
    entries.map((entry) => entry.occurrence.id),
    ["occurrence:sheet", "occurrence:sheet/damage-2"],
  );
});

test("a visibility filter keeps ancestors of a visible descendant even when the ancestor itself is not directly listed", () => {
  const entries = visibleOutlinerEntries(
    occurrences,
    new Set(),
    new Set(["occurrence:sheet/damage-3"]),
  );
  const ids = entries.map((entry) => entry.occurrence.id);
  assert.ok(ids.includes("occurrence:sheet"));
  assert.ok(ids.includes("occurrence:sheet/damage-3"));
  assert.ok(!ids.includes("occurrence:sheet/damage-2"));
});

test("an empty visible set omits every row", () => {
  const entries = visibleOutlinerEntries(occurrences, new Set(), new Set());
  assert.deepEqual(entries, []);
});

test("a hidden row takes every occurrence below it off screen", () => {
  assert.deepEqual(
    [...hiddenWithDescendants(occurrences, new Set(["occurrence:sheet"]))],
    [
      "occurrence:sheet",
      "occurrence:sheet/damage-2",
      "occurrence:sheet/damage-3",
    ],
  );
});

test("a hidden leaf leaves its parent and siblings on screen", () => {
  assert.deepEqual(
    [
      ...hiddenWithDescendants(
        occurrences,
        new Set(["occurrence:sheet/damage-2"]),
      ),
    ],
    ["occurrence:sheet/damage-2"],
  );
});
