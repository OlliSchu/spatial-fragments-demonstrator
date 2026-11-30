import assert from "node:assert/strict";
import test from "node:test";

import type { SpatialHistoryActivity } from "./history/index.js";

import {
  cursorAtPosition,
  isLocatedOccurrence,
  unlocatedAppearanceIds,
  appearancesMovedAfter,
  scopedActivityIndices,
  scopedPosition,
  steppedCursor,
  type HistoryScope,
} from "./historyScope.js";

function activity(
  id: string,
  ...resourceIds: string[]
): SpatialHistoryActivity {
  return {
    id,
    label: id,
    time: "2026-01-01T00:00:00Z",
    changes: resourceIds.map((resourceId) => ({
      type: "placement-updated" as const,
      resourceId,
      assertionId: `${id}-${resourceId}`,
    })),
    affectedResourceIds: resourceIds,
  };
}

const activities = [
  activity("a0", "wall-1"),
  activity("a1", "placement-room-2"),
  activity("a2", "room-1"),
  activity("a3", "wall-9", "room-1"),
];

const scope: HistoryScope = {
  entityIds: new Set(["room-1", "room-2"]),
  entityOfPlacement: (id) => (id === "placement-room-2" ? "room-2" : undefined),
};

test("an undefined scope offers every event", () => {
  assert.deepEqual(scopedActivityIndices(activities, undefined), [0, 1, 2, 3]);
});

test("keeps the events that touch an entity of the scope", () => {
  assert.deepEqual(scopedActivityIndices(activities, scope), [1, 2, 3]);
});

test("resolves a placement to the entity it places", () => {
  const onlyRoom2: HistoryScope = { ...scope, entityIds: new Set(["room-2"]) };
  assert.deepEqual(scopedActivityIndices(activities, onlyRoom2), [1]);
});

test("an empty scope offers no event", () => {
  const empty: HistoryScope = { ...scope, entityIds: new Set() };
  assert.deepEqual(scopedActivityIndices(activities, empty), []);
});

test("steps over events outside the scope", () => {
  assert.equal(steppedCursor([1, 3], -1, "next"), 1);
  assert.equal(steppedCursor([1, 3], 1, "next"), 3);
  assert.equal(steppedCursor([1, 3], 3, "next"), undefined);
  assert.equal(steppedCursor([1, 3], 2, "previous"), 1);
});

test("stepping back from the first scoped event reaches the start", () => {
  assert.equal(steppedCursor([1, 3], 1, "previous"), -1);
  assert.equal(steppedCursor([1, 3], -1, "previous"), undefined);
});

test("a slider position and its cursor map to each other", () => {
  const scoped = [1, 3];
  assert.equal(scopedPosition(scoped, -1), -1);
  assert.equal(scopedPosition(scoped, 0), -1);
  assert.equal(scopedPosition(scoped, 2), 0);
  assert.equal(scopedPosition(scoped, 3), 1);
  assert.equal(cursorAtPosition(scoped, -1), -1);
  assert.equal(cursorAtPosition(scoped, 1), 3);
});

const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const moved = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 7, 0, 1];

test("a corrected placement at the identity has no place yet", () => {
  const unlocated = unlocatedAppearanceIds(
    new Set(["sheet-a", "sheet-b", "sheet-c"]),
    new Map([
      ["sheet-a", identity],
      ["sheet-b", moved],
    ]),
    new Set(["sheet-a", "sheet-b", "sheet-c"]),
  );
  assert.deepEqual([...unlocated], ["sheet-a"]);
});

test("an identity no later event moves is a real place", () => {
  // A span centred on its bridge, or one whose offset lies in its box.
  const unlocated = unlocatedAppearanceIds(
    new Set(["span"]),
    new Map([["span", identity]]),
    new Set(),
  );
  assert.equal(unlocated.size, 0);
});

test("the identity of an IFC model is the frame of its file", () => {
  // The model is first drawn in its own coordinates, then placed.
  const unlocated = unlocatedAppearanceIds(
    new Set(["model", "sheet-a"]),
    new Map([
      ["model", identity],
      ["sheet-a", identity],
    ]),
    new Set(["model", "sheet-a"]),
    new Set(["model"]),
  );
  assert.deepEqual([...unlocated], ["sheet-a"]);
});

test("a placement the history has not reached yet is not reported", () => {
  const unlocated = unlocatedAppearanceIds(
    new Set(["sheet-c"]),
    new Map(),
    new Set(["sheet-c"]),
  );
  assert.equal(unlocated.size, 0);
});

test("the appearances a later event moves", () => {
  const placed = (
    id: string,
    appearanceId: string,
  ): SpatialHistoryActivity => ({
    ...activity(id, appearanceId),
    changes: [
      {
        type: "placement-updated",
        resourceId: appearanceId,
        assertionId: `${id}-assertion`,
        appearanceId,
      },
    ],
  });
  const activities = [placed("a", "sheet"), placed("b", "span")];
  assert.deepEqual([...appearancesMovedAfter(activities, 0)], ["span"]);
  assert.deepEqual([...appearancesMovedAfter(activities, -1)].sort(), [
    "sheet",
    "span",
  ]);
  assert.equal(appearancesMovedAfter(activities, 1).size, 0);
});

test("an occurrence below an unlocated appearance is not located", () => {
  const unlocated = new Set(["sheet-a"]);
  assert.equal(
    isLocatedOccurrence({ appearancePath: ["sheet-a", "damage"] }, unlocated),
    false,
  );
  assert.equal(
    isLocatedOccurrence({ appearancePath: ["sheet-b", "damage"] }, unlocated),
    true,
  );
});
