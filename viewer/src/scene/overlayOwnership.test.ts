import assert from "node:assert/strict";
import test from "node:test";
import { Group, Line, BufferGeometry, LineBasicMaterial } from "three";

import { footprintBorder } from "./footprintBorder.js";

/**
 * The rule `applyState` follows, stated on its own.
 *
 * `overlays` holds two unrelated things: the Viewpoint markup `applyState`
 * builds, and every space `showProjectedSpaces` projects onto a plan sheet.
 * `applyState` used to clear the whole group, which deleted the projected rooms
 * and their borders on every context activation and every restored Viewpoint —
 * the reason the borders were never on screen no matter how they were drawn.
 *
 * This reproduces the group and the removal rule without a WebGL context, so
 * the ownership can be checked even though `SpatialViewport` needs a canvas.
 */
function removeViewpointMarkup(overlays: Group): void {
  for (const object of [...overlays.children]) {
    if (object.userData.viewpointMarkup === true) overlays.remove(object);
  }
}

function markupLine(): Line {
  const line = new Line(new BufferGeometry(), new LineBasicMaterial());
  line.userData.viewpointMarkup = true;
  return line;
}

const ROOM = {
  min: [-100, -80, 0] as [number, number, number],
  max: [100, 80, 0] as [number, number, number],
};
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const;

test("keeps projected spaces when Viewpoint markup is replaced", () => {
  const overlays = new Group();
  const projected = footprintBorder(ROOM, [...IDENTITY], 0x00ff00, 10);
  overlays.add(projected, markupLine(), markupLine());
  assert.equal(overlays.children.length, 3);

  removeViewpointMarkup(overlays);

  assert.deepEqual(overlays.children, [projected]);
});

test("removes every piece of Viewpoint markup", () => {
  const overlays = new Group();
  overlays.add(markupLine(), markupLine(), markupLine());

  removeViewpointMarkup(overlays);

  assert.equal(overlays.children.length, 0);
});

/** A projection is never tagged as markup, or it would delete itself. */
test("does not mark a projected border as Viewpoint markup", () => {
  const border = footprintBorder(ROOM, [...IDENTITY], 0x00ff00, 10);
  border.traverse((object) => {
    assert.notEqual(object.userData.viewpointMarkup, true);
  });
});
