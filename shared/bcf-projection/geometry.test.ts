import assert from "node:assert/strict";
import test from "node:test";

import {
  invertAffineMatrix,
  multiplyMatrices,
  type Matrix4,
} from "@spot-demonstrator/spatial-core";

import {
  cameraFromWorldMatrix,
  projectViewpointGeometry,
  reframeViewpoint,
} from "./index.js";
import type {
  BcfViewpointReframeSource,
  RawViewpointGeometry,
} from "./index.js";

const IDENTITY: Matrix4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** Scales x by 2 and y by 8. A normal must not scale the same way a point does. */
const NON_UNIFORM_SCALE: Matrix4 = [
  2, 0, 0, 0, 0, 8, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
];

function close(actual: number, expected: number, message: string): void {
  assert.ok(
    Math.abs(actual - expected) < 1e-9,
    `${message}: expected ${expected}, received ${actual}`,
  );
}

test("reads camera vectors out of a world matrix", () => {
  // A yaw of 90 degrees: the camera looks along -X and keeps +Y as up.
  const rotated: Matrix4 = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 10, 20, 30, 1];

  const camera = cameraFromWorldMatrix(rotated);

  assert.deepEqual(camera.cameraViewPoint, { x: 10, y: 20, z: 30 });
  close(camera.cameraDirection.x, -1, "direction x");
  close(camera.cameraDirection.y, 0, "direction y");
  close(camera.cameraDirection.z, 0, "direction z");
  close(camera.cameraUpVector.x, 0, "up x");
  close(camera.cameraUpVector.y, 1, "up y");
  close(camera.cameraUpVector.z, 0, "up z");
});

test("a non-uniform scale skews a point but not a plane normal", () => {
  // This is the test that separates transformNormal from transformVector. Under
  // a scale of (2, 8, 1) a point moves with the scale, while a plane normal
  // moves with the inverse transpose and therefore tilts the other way.
  const raw: RawViewpointGeometry = {
    lines: [],
    clippingPlanes: [
      {
        key: "plane",
        location: { x: 1, y: 1, z: 0 },
        direction: { x: 1, y: 1, z: 0 },
      },
    ],
    bitmaps: [],
  };

  const projected = projectViewpointGeometry(raw, NON_UNIFORM_SCALE);
  const plane = projected.clippingPlanes[0];
  assert.ok(plane, "expected one clipping plane");

  assert.deepEqual(plane.location, { x: 2, y: 8, z: 0 });

  // Inverse transpose of diag(2, 8, 1) is diag(1/2, 1/8, 1), so (1,1,0) becomes
  // (0.5, 0.125, 0) and normalizes to a vector dominated by x. A plain linear
  // transform would instead be dominated by y — the failure this guards.
  const magnitude = Math.hypot(0.5, 0.125);
  close(plane.direction.x, 0.5 / magnitude, "normal x");
  close(plane.direction.y, 0.125 / magnitude, "normal y");
  assert.ok(
    plane.direction.x > plane.direction.y,
    "the inverse transpose must dominate in x, not y",
  );
});

test("a bitmap up vector scales with the image and its height follows", () => {
  const raw: RawViewpointGeometry = {
    lines: [],
    clippingPlanes: [],
    bitmaps: [
      {
        key: "bitmap",
        bitmapType: "png",
        location: { x: 0, y: 0, z: 0 },
        normal: { x: 0, y: 0, z: 1 },
        up: { x: 0, y: 1, z: 0 },
        height: 3,
      },
    ],
  };

  const projected = projectViewpointGeometry(raw, NON_UNIFORM_SCALE);
  const bitmap = projected.bitmaps[0];
  assert.ok(bitmap, "expected one bitmap");

  // The up vector is a direction that scales with the image, so it uses the
  // linear part and stays +Y after normalization.
  close(bitmap.up.y, 1, "up y");
  // The height is a magnitude along that direction, so the y scale of 8 applies.
  close(bitmap.height, 24, "height");
  // The normal uses the inverse transpose; +Z is unaffected by this scale.
  close(bitmap.normal.z, 1, "normal z");
});

test("lines transform as points", () => {
  const raw: RawViewpointGeometry = {
    lines: [
      {
        key: "line",
        startPoint: { x: 1, y: 2, z: 3 },
        endPoint: { x: 4, y: 5, z: 6 },
      },
    ],
    clippingPlanes: [],
    bitmaps: [],
  };

  const translate: Matrix4 = [
    1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 100, 200, 300, 1,
  ];

  const projected = projectViewpointGeometry(raw, translate);

  assert.deepEqual(projected.lines[0], {
    startPoint: { x: 101, y: 202, z: 303 },
    endPoint: { x: 104, y: 205, z: 306 },
  });
});

test("an identity context leaves geometry unchanged", () => {
  const raw: RawViewpointGeometry = {
    lines: [
      {
        key: "line",
        startPoint: { x: 1, y: 2, z: 3 },
        endPoint: { x: 4, y: 5, z: 6 },
      },
    ],
    clippingPlanes: [],
    bitmaps: [],
  };

  const projected = projectViewpointGeometry(raw, IDENTITY);

  assert.deepEqual(projected.lines[0], {
    startPoint: { x: 1, y: 2, z: 3 },
    endPoint: { x: 4, y: 5, z: 6 },
  });
});

test("a bitmap guid survives projection and an absent one stays absent", () => {
  const withGuid = projectViewpointGeometry(
    {
      lines: [],
      clippingPlanes: [],
      bitmaps: [
        {
          key: "a",
          bitmapType: "jpg",
          location: { x: 0, y: 0, z: 0 },
          normal: { x: 0, y: 0, z: 1 },
          up: { x: 0, y: 1, z: 0 },
          height: 1,
          guid: "bitmap-1",
        },
      ],
    },
    IDENTITY,
  );
  assert.equal(withGuid.bitmaps[0]?.guid, "bitmap-1");

  const withoutGuid = projectViewpointGeometry(
    {
      lines: [],
      clippingPlanes: [],
      bitmaps: [
        {
          key: "a",
          bitmapType: "jpg",
          location: { x: 0, y: 0, z: 0 },
          normal: { x: 0, y: 0, z: 1 },
          up: { x: 0, y: 1, z: 0 },
          height: 1,
        },
      ],
    },
    IDENTITY,
  );
  // The BCF contract distinguishes an absent guid from an empty one.
  assert.ok(!("guid" in (withoutGuid.bitmaps[0] ?? {})));
});

/** A pure translation matrix, column-major. */
function translationMatrix(x: number, y: number, z: number): Matrix4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
}

test("reframeViewpoint under an identity frame is a no-op", () => {
  const source: BcfViewpointReframeSource = {
    worldMatrix: translationMatrix(101, 2, 3),
    contextMatrix: IDENTITY,
    raw: {
      lines: [
        {
          key: "line",
          startPoint: { x: 1, y: 2, z: 3 },
          endPoint: { x: 4, y: 5, z: 6 },
        },
      ],
      clippingPlanes: [],
      bitmaps: [],
    },
  };

  const { camera, geometry } = reframeViewpoint(source, IDENTITY);

  assert.deepEqual(camera.cameraViewPoint, { x: 101, y: 2, z: 3 });
  assert.deepEqual(geometry.lines[0], {
    startPoint: { x: 1, y: 2, z: 3 },
    endPoint: { x: 4, y: 5, z: 6 },
  });
});

test("reframeViewpoint under a pure translation moves the view point but not the direction", () => {
  const source: BcfViewpointReframeSource = {
    worldMatrix: translationMatrix(101, 2, 3),
    contextMatrix: translationMatrix(101, 2, 3),
    raw: { lines: [], clippingPlanes: [], bitmaps: [] },
  };
  const inverseFrame = invertAffineMatrix(translationMatrix(100, 0, 0));

  const { camera } = reframeViewpoint(source, inverseFrame);

  // The pose's own coordinates inside the frame at (100,0,0): (1,2,3).
  assert.deepEqual(camera.cameraViewPoint, { x: 1, y: 2, z: 3 });
  // A pure translation carries no rotation, so the view direction is
  // unaffected regardless of which frame it is expressed in.
  close(camera.cameraDirection.x, 0, "direction x");
  close(camera.cameraDirection.y, 0, "direction y");
  close(camera.cameraDirection.z, -1, "direction z");
});

test("reframing composes associatively across two frame hops", () => {
  // Reframing directly into a frame two hops away from the reference space
  // must agree with reframing through the intermediate frame.
  const poseWorldMatrix = translationMatrix(150, 4, 3);
  const source: BcfViewpointReframeSource = {
    worldMatrix: poseWorldMatrix,
    contextMatrix: poseWorldMatrix,
    raw: { lines: [], clippingPlanes: [], bitmaps: [] },
  };

  const frameAWorld = translationMatrix(100, 0, 0);
  const frameBWorldInFrameA = translationMatrix(20, 0, 0);
  const frameBWorldInReference = multiplyMatrices(
    frameAWorld,
    frameBWorldInFrameA,
  );

  const direct = reframeViewpoint(
    source,
    invertAffineMatrix(frameBWorldInReference),
  );

  // Composed the same way resolveRelativeMatrices composes a chain: from the
  // reference space, through frame A, into frame B.
  const composedInverse = multiplyMatrices(
    invertAffineMatrix(frameBWorldInFrameA),
    invertAffineMatrix(frameAWorld),
  );
  const composed = reframeViewpoint(source, composedInverse);

  close(
    direct.camera.cameraViewPoint.x,
    composed.camera.cameraViewPoint.x,
    "associativity x",
  );
  close(
    direct.camera.cameraViewPoint.y,
    composed.camera.cameraViewPoint.y,
    "associativity y",
  );
  close(
    direct.camera.cameraViewPoint.z,
    composed.camera.cameraViewPoint.z,
    "associativity z",
  );
});

test("a plane normal under a non-uniform frame uses the inverse transpose, not the linear part", () => {
  // This is the test that fails if reframing re-transforms already-projected
  // output (which has already lost the magnitude a linear transform would
  // need) instead of re-projecting from the retained raw geometry.
  const source: BcfViewpointReframeSource = {
    worldMatrix: IDENTITY,
    contextMatrix: IDENTITY,
    raw: {
      lines: [],
      clippingPlanes: [
        {
          key: "plane",
          location: { x: 1, y: 1, z: 0 },
          direction: { x: 1, y: 1, z: 0 },
        },
      ],
      bitmaps: [],
    },
  };

  const inverseFrame = invertAffineMatrix(NON_UNIFORM_SCALE);
  const { geometry } = reframeViewpoint(source, inverseFrame);
  const plane = geometry.clippingPlanes[0];
  assert.ok(plane, "expected one clipping plane");

  // Inverse transpose of inverseFrame (diag(1/2,1/8,1)) is diag(2,8,1), so
  // (1,1,0) becomes (2,8,0) and normalizes dominated by y.
  const magnitude = Math.hypot(2, 8);
  close(plane.direction.x, 2 / magnitude, "normal x");
  close(plane.direction.y, 8 / magnitude, "normal y");
  assert.ok(
    plane.direction.y > plane.direction.x,
    "the inverse transpose must dominate in y under this inverse frame",
  );
});

test("a mirroring frame preserves camera handedness", () => {
  // Mirrors X. The X column of the world matrix is gone once a pose is
  // stored decomposed (direction and up only), so handedness under a
  // mirroring frame can only survive if reframing recomposes the full
  // matrix and re-derives the camera vectors from it, rather than
  // re-normalizing the already-normalized direction/up under the mirror.
  const mirrorX: Matrix4 = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const rotated: Matrix4 = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 10, 20, 30, 1];
  const source: BcfViewpointReframeSource = {
    worldMatrix: rotated,
    contextMatrix: rotated,
    raw: { lines: [], clippingPlanes: [], bitmaps: [] },
  };

  const { camera } = reframeViewpoint(source, mirrorX);
  const expected = cameraFromWorldMatrix(multiplyMatrices(mirrorX, rotated));

  close(camera.cameraDirection.x, expected.cameraDirection.x, "direction x");
  close(camera.cameraDirection.y, expected.cameraDirection.y, "direction y");
  close(camera.cameraDirection.z, expected.cameraDirection.z, "direction z");
  close(camera.cameraUpVector.x, expected.cameraUpVector.x, "up x");
  close(camera.cameraUpVector.y, expected.cameraUpVector.y, "up y");
  close(camera.cameraUpVector.z, expected.cameraUpVector.z, "up z");
});
