import assert from "node:assert/strict";
import test from "node:test";

import type { EntityRole } from "./entityRoles.js";
import {
  assetViewFromPreset,
  assetViewOccurrenceIds,
  DEFAULT_VIEW_PRESET,
  latestPlaced,
  parseAssetView,
  presetMatching,
  serializeAssetView,
  supersededEntityIds,
  type VersionInput,
} from "./viewPresets.js";

/**
 * Two models, and three floor plans of the ground floor and one of the first
 * floor. The newest ground floor plan carries a picture, the oldest one a
 * picture and a damage. Another damage sits in a room.
 */
const roles = new Map<string, EntityRole>([
  ["model-old", "model"],
  ["model-new", "model"],
  ["eg-survey", "floorplan"],
  ["eg-design", "floorplan"],
  ["eg-numbered", "floorplan"],
  ["og-design", "floorplan"],
  ["site-plan", "floorplan"],
  ["picture-new", "observation"],
  ["picture-old", "observation"],
  ["room", "space"],
  ["damage", "damage"],
  ["damage-on-survey", "damage"],
]);

const placedAt = new Map([
  ["model-old", "2025-11-18T08:30:00Z"],
  ["model-new", "2026-03-01T08:30:00Z"],
  ["eg-survey", "2025-12-02T09:15:00Z"],
  ["eg-design", "2026-06-09T09:00:00Z"],
  ["eg-numbered", "2026-09-15T08:30:00Z"],
  ["og-design", "2026-06-09T09:00:00Z"],
  ["site-plan", "2025-12-02T09:15:00Z"],
]);

const storeys = new Map<string, string[]>([
  ["eg-survey", ["eg"]],
  ["eg-design", ["eg"]],
  ["eg-numbered", ["eg"]],
  ["og-design", ["og"]],
]);

const input: VersionInput = {
  occurrences: [
    { id: "o-model-old", entityId: "model-old" },
    { id: "o-model-new", entityId: "model-new" },
    { id: "o-eg-survey", entityId: "eg-survey" },
    { id: "o-eg-design", entityId: "eg-design" },
    { id: "o-eg-numbered", entityId: "eg-numbered" },
    { id: "o-og-design", entityId: "og-design" },
    { id: "o-site-plan", entityId: "site-plan" },
    {
      id: "o-picture-new",
      entityId: "picture-new",
      parentOccurrenceId: "o-eg-numbered",
    },
    {
      id: "o-picture-old",
      entityId: "picture-old",
      parentOccurrenceId: "o-eg-survey",
    },
    { id: "o-room", entityId: "room" },
    { id: "o-damage", entityId: "damage", parentOccurrenceId: "o-room" },
    {
      id: "o-damage-on-survey",
      entityId: "damage-on-survey",
      parentOccurrenceId: "o-eg-survey",
    },
  ],
  roleOf: (entityId) => roles.get(entityId) ?? "unclassified",
  placedAt,
  storeysOfPlan: (entityId) => storeys.get(entityId) ?? [],
};

test("the latest placed entities stay, and ties keep every one", () => {
  assert.deepEqual(
    latestPlaced(["model-old", "model-new"], placedAt),
    new Set(["model-new"]),
  );
  assert.deepEqual(
    latestPlaced(["eg-design", "og-design"], placedAt),
    new Set(["eg-design", "og-design"]),
  );
  assert.deepEqual(
    latestPlaced(["model-new", "unknown"], placedAt),
    new Set(["model-new"]),
  );
  assert.deepEqual(latestPlaced(["a", "b"], new Map()), new Set(["a", "b"]));
});

test("older models and older plans of the same storey are replaced", () => {
  assert.deepEqual(
    supersededEntityIds(input),
    new Set(["model-old", "eg-survey", "eg-design", "site-plan"]),
  );
});

test("without storeys, every floor plan is in one group", () => {
  const bridge: VersionInput = { ...input, storeysOfPlan: () => [] };
  assert.deepEqual(
    supersededEntityIds(bridge),
    new Set(["model-old", "eg-survey", "eg-design", "og-design", "site-plan"]),
  );
});

test("a plan in two storeys stays when it is the latest in one of them", () => {
  const twoStoreys: VersionInput = {
    ...input,
    storeysOfPlan: (entityId) =>
      entityId === "eg-design" ? ["eg", "og"] : (storeys.get(entityId) ?? []),
  };
  assert.equal(supersededEntityIds(twoStoreys).has("eg-design"), false);
});

test("a plan whose storeys are not known yet is hidden", () => {
  const pending: VersionInput = {
    ...input,
    storeysOfPlan: (entityId) =>
      entityId === "og-design" ? undefined : (storeys.get(entityId) ?? []),
  };
  assert.equal(supersededEntityIds(pending).has("og-design"), true);
});

test("the default view shows the latest model and the damages", () => {
  assert.equal(DEFAULT_VIEW_PRESET, "latest-model");
  assert.deepEqual(
    assetViewOccurrenceIds({
      ...input,
      ...assetViewFromPreset("latest-model"),
    }),
    new Set(["o-model-new", "o-damage", "o-damage-on-survey"]),
  );
});

test("the plan view shows the latest plan per storey with its pictures", () => {
  assert.deepEqual(
    assetViewOccurrenceIds({
      ...input,
      ...assetViewFromPreset("latest-plans"),
    }),
    new Set([
      "o-eg-numbered",
      "o-og-design",
      "o-picture-new",
      "o-damage",
      "o-damage-on-survey",
    ]),
  );
});

test("all plans shows every version", () => {
  assert.deepEqual(
    assetViewOccurrenceIds({ ...input, ...assetViewFromPreset("all-plans") }),
    new Set([
      "o-eg-survey",
      "o-eg-design",
      "o-eg-numbered",
      "o-og-design",
      "o-site-plan",
      "o-picture-new",
      "o-picture-old",
      "o-damage",
      "o-damage-on-survey",
    ]),
  );
});

test("a stored view is read back, and a bad entry gives the default", () => {
  const known = new Set<EntityRole>(["model", "damage", "space"]);
  assert.deepEqual(
    parseAssetView(serializeAssetView(assetViewFromPreset("all-plans")), known),
    assetViewFromPreset("all-plans"),
  );
  assert.deepEqual(
    parseAssetView(
      serializeAssetView({
        preset: "custom",
        roles: new Set(["space", "damage"]),
        latestOnly: false,
      }),
      known,
    ),
    {
      preset: "custom",
      roles: new Set(["space", "damage"]),
      latestOnly: false,
    },
  );
  assert.deepEqual(
    parseAssetView(
      '{"preset":"custom","roles":["bogus"],"latestOnly":true}',
      known,
    ),
    { preset: "custom", roles: new Set(), latestOnly: true },
  );
  assert.deepEqual(
    parseAssetView("not json", known),
    assetViewFromPreset("latest-model"),
  );
  assert.deepEqual(
    parseAssetView(null, known),
    assetViewFromPreset("latest-model"),
  );
});

test("a hand-made view that equals a preset is that preset", () => {
  assert.equal(
    presetMatching(new Set(["damage", "model"]), true),
    "latest-model",
  );
  assert.equal(presetMatching(new Set(["damage", "model"]), false), "custom");
  assert.equal(presetMatching(new Set(["model"]), true), "custom");
});
