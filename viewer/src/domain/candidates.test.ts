import assert from "node:assert/strict";
import test from "node:test";

import {
  candidateKey,
  cycleCandidate,
  dedupeCandidates,
  rankCandidates,
  type CandidateClass,
  type HoverCandidate,
} from "./candidates.js";

function candidate(
  id: string,
  candidateClass: CandidateClass,
  overrides: Partial<HoverCandidate> = {},
): HoverCandidate {
  return {
    occurrenceId: id,
    entityId: id,
    label: id,
    role: "unclassified",
    candidateClass,
    rayDistance: 10,
    volume: 1,
    ...overrides,
  };
}

test("a marker outranks every body under the same pointer", () => {
  const ordered = rankCandidates([
    candidate("asset", "container", { rayDistance: 1, volume: 1e6 }),
    candidate("storey", "storey", { rayDistance: 2, volume: 1e4 }),
    candidate("picture", "marker", { rayDistance: 40, volume: 0 }),
  ]);
  assert.equal(ordered[0]?.entityId, "picture");
});

test("a large enclosing box never blocks the smaller occurrence inside it", () => {
  // The storey's near face is closer to the camera than the room it contains,
  // which is exactly the case that made depth-ordered picking unusable.
  const ordered = rankCandidates([
    candidate("storey", "storey", { rayDistance: 1, volume: 1e4 }),
    candidate("room", "space", { rayDistance: 30, volume: 60 }),
  ]);
  assert.deepEqual(
    ordered.map((item) => item.entityId),
    ["room", "storey"],
  );
});

test("within one class the smaller body wins before depth decides", () => {
  const ordered = rankCandidates([
    candidate("corridor", "space", { rayDistance: 5, volume: 500 }),
    candidate("closet", "space", { rayDistance: 20, volume: 8 }),
  ]);
  assert.equal(ordered[0]?.entityId, "closet");
});

test("the active storey wins a tie against an identical candidate outside it", () => {
  const ordered = rankCandidates([
    candidate("other", "space", { volume: 10 }),
    candidate("active", "space", { volume: 10, inActiveContext: true }),
  ]);
  assert.equal(ordered[0]?.entityId, "active");
});

test("two markers are separated by distance from the cursor, not from the camera", () => {
  const ordered = rankCandidates([
    candidate("far-from-cursor", "marker", {
      volume: 0,
      rayDistance: 1,
      screenDistance: 9,
    }),
    candidate("under-cursor", "marker", {
      volume: 0,
      rayDistance: 80,
      screenDistance: 1,
    }),
  ]);
  assert.equal(ordered[0]?.entityId, "under-cursor");
});

test("the order is total, so a redraw cannot reshuffle equal candidates", () => {
  const equal = [
    candidate("b", "space"),
    candidate("a", "space"),
    candidate("c", "space"),
  ];
  assert.deepEqual(
    rankCandidates(equal).map(candidateKey),
    rankCandidates([...equal].reverse()).map(candidateKey),
  );
});

test("the several hits one box produces collapse to its nearest", () => {
  const deduped = dedupeCandidates([
    candidate("room", "space", { rayDistance: 12 }),
    candidate("room", "space", { rayDistance: 4 }),
    candidate("room", "space", { rayDistance: 30 }),
  ]);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0]?.rayDistance, 4);
});

test("Tab steps forward and wraps at the end of the list", () => {
  const ordered = [
    candidate("picture-5", "marker"),
    candidate("room-1-14", "space"),
    candidate("storey-1og", "storey"),
  ];
  assert.equal(cycleCandidate(ordered, "picture-5", 1)?.entityId, "room-1-14");
  assert.equal(cycleCandidate(ordered, "room-1-14", 1)?.entityId, "storey-1og");
  assert.equal(cycleCandidate(ordered, "storey-1og", 1)?.entityId, "picture-5");
});

test("Shift+Tab steps backward and wraps at the start", () => {
  const ordered = [
    candidate("picture-5", "marker"),
    candidate("room-1-14", "space"),
  ];
  assert.equal(cycleCandidate(ordered, "picture-5", -1)?.entityId, "room-1-14");
});

test("cycling from no active candidate starts at the best-ranked one", () => {
  const ordered = [candidate("first", "marker"), candidate("second", "space")];
  assert.equal(cycleCandidate(ordered, undefined, 1)?.entityId, "first");
});

test("a projected space is keyed by its entity when it has no occurrence", () => {
  assert.equal(
    candidateKey({
      ...candidate("x", "space"),
      occurrenceId: undefined,
      projectedEntityId: "projected-room",
    }),
    "projected-room",
  );
});
