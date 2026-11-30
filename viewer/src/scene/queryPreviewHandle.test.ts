import assert from "node:assert/strict";
import test from "node:test";

import { BufferGeometry, Group, LineBasicMaterial, LineSegments } from "three";

import { clearHighlightGroup } from "./sceneObjects.js";

/**
 * The origin marker of a query survives the redraws of the preview around it.
 *
 * The gizmo that places the point is attached to that marker, so a redraw that
 * disposed it — which every redraw did before the gizmo existed — would detach
 * the gizmo mid-drag and kill the gesture under the pointer.
 */

function line(): LineSegments {
  return new LineSegments(new BufferGeometry(), new LineBasicMaterial());
}

test("clearing a group without a spare empties it", () => {
  const group = new Group();
  group.add(line(), line());
  clearHighlightGroup(group);
  assert.equal(group.children.length, 0);
});

test("the spared object is the only one left in the group", () => {
  const group = new Group();
  const handle = line();
  group.add(line(), handle, line());

  clearHighlightGroup(group, handle);

  assert.deepEqual(group.children, [handle]);
});

test("everything that is not spared is removed", () => {
  const group = new Group();
  const handle = line();
  const other = line();
  group.add(handle, other);

  clearHighlightGroup(group, handle);

  assert.equal(group.children.includes(other), false);
});

test("a spare that is not in the group still ends up in it", () => {
  // The preview is redrawn from a point the handle already left; re-adding it
  // is what keeps one marker rather than accumulating one per redraw.
  const group = new Group();
  const handle = line();
  group.add(line());

  clearHighlightGroup(group, handle);

  assert.deepEqual(group.children, [handle]);
});

test("children of the spared object survive with it", () => {
  const group = new Group();
  const handle = new Group();
  const child = line();
  handle.add(child);
  group.add(handle, line());

  clearHighlightGroup(group, handle);

  assert.deepEqual(group.children, [handle]);
  assert.deepEqual(handle.children, [child]);
});
