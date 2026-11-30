import assert from "node:assert/strict";
import test from "node:test";

import type { Aabb3 } from "@spot-demonstrator/spatial-core";

import {
  defaultQueryDistance,
  defaultViewDepth,
  pivotDistanceFor,
  FALLBACK_QUERY_DISTANCE,
} from "./queryDefaults.js";

const box = (size: number): Aabb3 => ({
  min: [0, 0, 0],
  max: [size, size, size],
});

test("a context with no declared extent falls back", () => {
  assert.equal(defaultQueryDistance(undefined), FALLBACK_QUERY_DISTANCE);
});

test("a context whose extent is a point falls back", () => {
  assert.equal(defaultQueryDistance(box(0)), FALLBACK_QUERY_DISTANCE);
});

// The bug this covers: the default was a fixed 2 in whatever unit the context
// declared. On a drawing sheet thousands of page units across, that reached
// about a pixel and every query came back empty.
test("a drawing sheet gets a radius that reaches across the page", () => {
  const sheet: Aabb3 = { min: [0, 0, 0], max: [2400, 1600, 0] };
  const distance = defaultQueryDistance(sheet);
  assert.ok(
    distance > 50,
    `expected a page-scale radius, got ${String(distance)}`,
  );
});

test("a building-scale context stays at a metre-scale radius", () => {
  const building: Aabb3 = { min: [0, 0, 0], max: [40, 25, 12] };
  const distance = defaultQueryDistance(building);
  assert.ok(
    distance >= 1 && distance <= 5,
    `expected a metre-scale radius, got ${String(distance)}`,
  );
});

test("the default scales with the context rather than being fixed", () => {
  assert.ok(defaultQueryDistance(box(1000)) > defaultQueryDistance(box(10)));
});

test("the default is rounded to something a user can retype", () => {
  // 937 * 0.04 = 37.48, which must not reach the field as 37.480000000000004.
  const distance = defaultQueryDistance(box(937));
  assert.equal(distance, Number(distance.toPrecision(2)));
});

test("the view depth reaches further than the query radius", () => {
  const bounds = box(40);
  assert.ok(defaultViewDepth(bounds) > defaultQueryDistance(bounds));
});

test("the largest axis decides, so a flat sheet is not measured by its thickness", () => {
  const flat: Aabb3 = { min: [0, 0, 0], max: [2400, 1600, 0] };
  assert.equal(defaultQueryDistance(flat), defaultQueryDistance(box(2400)));
});

/**
 * The orbit pivot. A target near the eye turns orbit into a yaw-in-place that
 * reads as sliding sideways, and collapses the dolly so a vertical drag zooms.
 * Every case here is about keeping the pivot away from the camera.
 */

const MODEL: Aabb3 = { min: [0, 0, 0], max: [20, 10, 3] };

test("a captured distance is used as it stands", () => {
  const distance = pivotDistanceFor(
    { position: [0, 0, 0], direction: [0, 1, 0], pivotDistance: 42 },
    MODEL,
  );
  assert.equal(distance, 42);
});

test("a BCF camera pivots on the scene centre it is looking at", () => {
  // Centre of MODEL is [10, 5, 1.5]; the camera is 10 back along +y from it.
  const distance = pivotDistanceFor(
    { position: [10, -5, 1.5], direction: [0, 1, 0] },
    MODEL,
  );
  assert.equal(distance, 10);
});

test("a direction that is not unit length still measures correctly", () => {
  const distance = pivotDistanceFor(
    { position: [10, -5, 1.5], direction: [0, 7, 0] },
    MODEL,
  );
  assert.equal(distance, 10);
});

// The regression: a fallback of 1 put the pivot at the eye, and the controls
// stopped behaving like orbit exactly where a user is most likely to be.
test("a camera inside the model pivots at the model's scale, not at the eye", () => {
  const distance = pivotDistanceFor(
    { position: [10, 5, 1.5], direction: [1, 0, 0] },
    MODEL,
  );
  assert.ok(distance > 1, `expected more than one unit, got ${distance}`);
  // Half the diagonal of MODEL.
  assert.equal(distance, Math.hypot(20, 10, 3) / 2);
});

test("a camera facing away from the model pivots at the model's scale", () => {
  const distance = pivotDistanceFor(
    { position: [10, -5, 1.5], direction: [0, -1, 0] },
    MODEL,
  );
  assert.equal(distance, Math.hypot(20, 10, 3) / 2);
});

test("a scene with no extent falls back to one unit", () => {
  const point: Aabb3 = { min: [1, 1, 1], max: [1, 1, 1] };
  assert.equal(
    pivotDistanceFor({ position: [1, 1, 1], direction: [0, 1, 0] }, point),
    1,
  );
});

test("no bounds at all falls back to one unit", () => {
  assert.equal(
    pivotDistanceFor({ position: [0, 0, 0], direction: [0, 1, 0] }, undefined),
    1,
  );
});

test("a zero-length direction cannot divide by zero", () => {
  assert.equal(
    pivotDistanceFor({ position: [0, 0, 0], direction: [0, 0, 0] }, MODEL),
    1,
  );
});
