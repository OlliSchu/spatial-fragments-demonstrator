import assert from "node:assert/strict";
import test from "node:test";

import { OrthographicCamera, PerspectiveCamera, Vector3 } from "three";

import { arrowOnScreen, poseViewDirection } from "./pointMarkers.js";

/**
 * A plan camera: it looks down -Z, with +Y up on the screen. The frustum has
 * the aspect of an 800 × 400 viewport, as the viewer keeps it.
 */
function planCamera(aspect = 2): OrthographicCamera {
  const camera = new OrthographicCamera(
    -10 * aspect,
    10 * aspect,
    10,
    -10,
    0.1,
    100,
  );
  camera.position.set(0, 0, 50);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  return camera;
}

test("a pose looks along its negative Z axis", () => {
  // Column-major: the Z column is (0, -1, 0), so the camera looks along +Y.
  const pose = [1, 0, 0, 0, 0, 0, 1, 0, 0, -2, 0, 0, 4, 5, 6, 1];
  const direction = poseViewDirection(pose);
  assert.ok(direction);
  assert.deepEqual(
    direction.map((value) => value + 0),
    [0, 1, 0],
  );
});

test("a pose with no Z axis states no direction", () => {
  const pose = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1];
  assert.equal(poseViewDirection(pose), undefined);
});

test("on a plan the arrow turns to the direction of the picture", () => {
  const camera = planCamera();
  const at = new Vector3(1, 2, 0);
  const east = arrowOnScreen(at, new Vector3(1, 0, 0), camera, 800, 400);
  const north = arrowOnScreen(at, new Vector3(0, 1, 0), camera, 800, 400);
  const west = arrowOnScreen(at, new Vector3(-1, 0, 0), camera, 800, 400);
  assert.ok(Math.abs(east.angle) < 1e-9);
  assert.ok(Math.abs(north.angle - Math.PI / 2) < 1e-9);
  assert.ok(Math.abs(Math.abs(west.angle) - Math.PI) < 1e-9);
  assert.equal(east.visibility, 1);
});

test("the angle is measured in pixels, not in clip space", () => {
  // A wide view stretches clip space: 45° in the world must stay 45° on screen.
  const camera = planCamera(4);
  const diagonal = new Vector3(1, 1, 0).normalize();
  const { angle } = arrowOnScreen(new Vector3(), diagonal, camera, 1600, 400);
  assert.ok(Math.abs(angle - Math.PI / 4) < 1e-9);
});

test("a picture taken along the line of sight has no arrow", () => {
  const camera = planCamera();
  const down = arrowOnScreen(
    new Vector3(),
    new Vector3(0, 0, -1),
    camera,
    800,
    400,
  );
  assert.equal(down.visibility, 0);
});

test("a perspective camera measures the line of sight at the point", () => {
  const camera = new PerspectiveCamera(60, 2, 0.1, 100);
  camera.position.set(0, 0, 0);
  camera.lookAt(0, 0, -1);
  camera.updateMatrixWorld();
  // The point is off to the side, and the picture looks straight away from
  // the camera: along the line of sight there, though not along the axis.
  const at = new Vector3(5, 0, -5);
  const away = at.clone().normalize();
  assert.equal(arrowOnScreen(at, away, camera, 800, 400).visibility, 0);
});
