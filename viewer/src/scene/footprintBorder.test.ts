import assert from "node:assert/strict";
import test from "node:test";
import { Mesh } from "three";

import {
  darken,
  footprintBorder,
  projectedBorderThickness,
} from "./footprintBorder.js";

/** The Obergeschoss sheet frame: a room projected onto a plan, in page units. */
const ROOM = {
  min: [-1740.553, -1749.084, -0.0001] as [number, number, number],
  max: [1740.553, 1749.084, 0.0001] as [number, number, number],
};

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const;

function meshes(object: ReturnType<typeof footprintBorder>): Mesh[] {
  const found: Mesh[] = [];
  object.traverse((child) => {
    if (child instanceof Mesh) found.push(child);
  });
  return found;
}

test("draws four sides", () => {
  const border = footprintBorder(ROOM, [...IDENTITY], 0x0000ff, 60);
  assert.equal(meshes(border).length, 4);
});

/**
 * The bug that kept the borders invisible through three attempts.
 *
 * `clearHighlightGroup` disposes the material of every mesh it walks, and the
 * overlays are cleared on every plan-filter change. One material shared between
 * the four sides was therefore disposed by the first side, leaving the other
 * three — and every later rebuild — drawing with a dead material.
 */
test("gives each side its own material", () => {
  const border = footprintBorder(ROOM, [...IDENTITY], 0x0000ff, 60);
  const materials = meshes(border).map((mesh) => mesh.material);
  assert.equal(new Set(materials).size, 4);
});

/**
 * The border must sit in the transparent render list, at full opacity.
 *
 * three.js draws the whole opaque list before the whole transparent one, and
 * `renderOrder` only sorts within a list. An opaque border was drawn before
 * every translucent room fill, so any fill overlapping it painted over it — the
 * reason the line looked washed out and nearly the colour of the fill. Marking
 * it transparent puts it in the same list as the fills, where its higher
 * `renderOrder` means "after"; opacity 1 keeps it solid.
 */
test("draws in the transparent pass at full opacity, depth test off", () => {
  const border = footprintBorder(ROOM, [...IDENTITY], 0x0000ff, 60);
  for (const mesh of meshes(border)) {
    const material = mesh.material as {
      transparent: boolean;
      depthTest: boolean;
      opacity: number;
    };
    assert.equal(material.transparent, true);
    assert.equal(material.opacity, 1);
    assert.equal(material.depthTest, false);
  }
});

/** Every side has to enclose real area, or nothing is rasterised. */
test("gives every side a non-zero extent", () => {
  const border = footprintBorder(ROOM, [...IDENTITY], 0x0000ff, 60);
  for (const mesh of meshes(border)) {
    mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox!;
    assert.ok(box.max.x - box.min.x > 0, "a side needs width");
    assert.ok(box.max.y - box.min.y > 0, "a side needs height");
  }
});

/**
 * The line straddles the room's edge, half inside and half outside.
 *
 * Drawn wholly inside, each room lost a band of its own area and two rooms
 * sharing a wall drew two parallel bands with fill between them — a plan that
 * looked like a bar chart. Centred, a shared wall carries a single line.
 */
test("centres the sides on the edges of the footprint", () => {
  const stroke = 60;
  const border = footprintBorder(ROOM, [...IDENTITY], 0x0000ff, stroke);
  border.updateMatrixWorld(true);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const mesh of meshes(border)) {
    mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox!.clone();
    box.applyMatrix4(mesh.matrixWorld);
    minX = Math.min(minX, box.min.x);
    maxX = Math.max(maxX, box.max.x);
    minY = Math.min(minY, box.min.y);
    maxY = Math.max(maxY, box.max.y);
  }
  const half = stroke / 2;
  assert.ok(Math.abs(minX - (ROOM.min[0] - half)) < 1e-6);
  assert.ok(Math.abs(maxX - (ROOM.max[0] + half)) < 1e-6);
  assert.ok(Math.abs(minY - (ROOM.min[1] - half)) < 1e-6);
  assert.ok(Math.abs(maxY - (ROOM.max[1] + half)) < 1e-6);
});

/**
 * A drawing has one pen width.
 *
 * Sized from the room, a small WC got a line a third the weight of the living
 * room's, which reads as a hierarchy the plan does not have. Sized from the
 * sheet, every room on a page gets the same stroke.
 */
test("gives every room on a sheet the same stroke", () => {
  const sheet = {
    min: [-2073, -1085, 0] as [number, number, number],
    max: [2073, 1085, 0] as [number, number, number],
  };
  const large = {
    min: [-600, -900, 0] as [number, number, number],
    max: [600, 900, 0] as [number, number, number],
  };
  const small = {
    min: [-160, -250, 0] as [number, number, number],
    max: [160, 250, 0] as [number, number, number],
  };
  assert.equal(
    projectedBorderThickness(large, sheet),
    projectedBorderThickness(small, sheet),
  );
});

/** Dark green, not near-black: the hue has to survive the darkening. */
test("keeps the hue and saturation of the role colour", () => {
  const border = darken(0x69d2b0, 0.22);
  const red = (border >> 16) & 0xff;
  const green = (border >> 8) & 0xff;
  const blue = border & 0xff;
  assert.ok(green > red, "green must stay the dominant channel");
  assert.ok(green > blue, "green must stay the dominant channel");
  // Scaling every channel towards black collapsed this gap to a few points and
  // produced a black with a tint; a real dark green keeps them well apart.
  assert.ok(green - red > 40, `expected a saturated green, got ${green - red}`);
});

/** A cupboard must not be filled solid by its own outline. */
test("never lets a border eat more than a third of a small room", () => {
  const small = {
    min: [-30, -20, 0] as [number, number, number],
    max: [30, 20, 0] as [number, number, number],
  };
  // The room is 60 × 40, so the stroke is capped at height / 3.
  const border = footprintBorder(small, [...IDENTITY], 0x0000ff, 500);
  const capped = 40 / 3;
  for (const mesh of meshes(border)) {
    mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox!;
    const thinner = Math.min(box.max.x - box.min.x, box.max.y - box.min.y);
    assert.ok(
      thinner <= capped + 1e-6,
      `a side is ${thinner} across, wider than the ${capped} cap`,
    );
  }
});
