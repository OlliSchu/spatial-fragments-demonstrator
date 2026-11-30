import assert from "node:assert/strict";
import test from "node:test";

import { placementTimes } from "./index.js";
import type {
  SpatialHistory,
  SpatialHistoryActivity,
  SpatialHistoryChange,
} from "./types.js";

const MATRIX = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const;

function activity(
  id: string,
  time: string,
  changes: SpatialHistoryChange[],
): SpatialHistoryActivity {
  return {
    id,
    label: id,
    time,
    changes,
    affectedResourceIds: changes.map((change) => change.resourceId),
  };
}

const registered = (resourceId: string): SpatialHistoryChange => ({
  type: "space-registered",
  resourceId,
  assertionId: resourceId,
});

const placement = (
  type: "placement-created" | "placement-updated",
  appearanceId: string,
): SpatialHistoryChange => ({
  type,
  resourceId: appearanceId,
  appearanceId,
  assertionId: `${appearanceId}-${type}`,
  matrix: [...MATRIX],
});

/**
 * Plan A is registered with its appearance. Plan B is registered first and
 * placed in the building later. Plan A is then corrected after plan C was
 * placed.
 */
function history(): SpatialHistory {
  return {
    activities: [
      activity("a1", "2026-01-01T09:00:00Z", [
        registered("plan-a"),
        registered("plan-b"),
      ]),
      activity("a2", "2026-02-01T09:00:00Z", [
        placement("placement-created", "plan-b-in-building"),
        placement("placement-created", "plan-b-in-document"),
      ]),
      activity("a3", "2026-03-01T09:00:00Z", [registered("plan-c")]),
      activity("a4", "2026-04-01T09:00:00Z", [
        placement("placement-updated", "plan-a-in-building"),
      ]),
    ],
    registeredSpaceIds: new Set(["plan-a", "plan-b", "plan-c"]),
    spaceIds: new Set(["plan-a", "plan-b", "plan-c"]),
    historicalAppearanceIds: new Set(),
    warnings: [],
  };
}

const placements = new Map([
  ["plan-a-in-building", { entityId: "plan-a", parentEntityId: "building" }],
  ["plan-b-in-building", { entityId: "plan-b", parentEntityId: "building" }],
  ["plan-b-in-document", { entityId: "plan-b", parentEntityId: "document" }],
]);
const placementOf = (appearanceId: string) => placements.get(appearanceId);

test("a space is placed when it is registered or when it is placed later", () => {
  assert.deepEqual(
    placementTimes(history(), {
      placementOf,
      withinEntityIds: new Set(["building"]),
    }),
    new Map([
      ["plan-a", "2026-01-01T09:00:00Z"],
      ["plan-b", "2026-02-01T09:00:00Z"],
      ["plan-c", "2026-03-01T09:00:00Z"],
    ]),
  );
});

test("a correction does not make a space newer", () => {
  const times = placementTimes(history(), { placementOf });
  assert.equal(times.get("plan-a"), "2026-01-01T09:00:00Z");
});

test("a placement in another space does not count", () => {
  const onlyDocument = new Map([
    ["plan-b-in-document", { entityId: "plan-b", parentEntityId: "document" }],
  ]);
  const times = placementTimes(history(), {
    placementOf: (appearanceId) => onlyDocument.get(appearanceId),
    withinEntityIds: new Set(["building"]),
  });
  assert.equal(times.get("plan-b"), "2026-01-01T09:00:00Z");
});

test("the cursor stops the reading at an activity", () => {
  assert.deepEqual(
    placementTimes(history(), { placementOf, cursor: 0 }),
    new Map([
      ["plan-a", "2026-01-01T09:00:00Z"],
      ["plan-b", "2026-01-01T09:00:00Z"],
    ]),
  );
  assert.equal(placementTimes(history(), { placementOf, cursor: -1 }).size, 0);
});
