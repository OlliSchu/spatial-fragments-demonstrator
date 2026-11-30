import assert from "node:assert/strict";
import test from "node:test";

import { normalizeScene } from "@spot-demonstrator/spatial-core";

import {
  readSpatialFrames,
  reframeViewpoint,
  resolveViewpointPoses,
} from "./index.js";
import { MemoryQuadStore, literal, quad } from "./memoryStore.test-support.js";

const BCF = "https://w3id.org/bcfOWL#";
const SPOT = "https://w3id.org/spot#";
const GOM = "https://w3id.org/gom#";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const COLUMN_MAJOR = `${GOM}columnMajorArray`;

const EX = "https://example.org/scene#";

/** A pure translation, in the column-major layout gom:columnMajorArray uses. */
function translation(x: number, y: number, z: number): string {
  return `[1,0,0,0,0,1,0,0,0,0,1,0,${x},${y},${z},1]`;
}

interface SceneOptions {
  /** Places the pose two levels below the reference space. */
  nested?: boolean;
  /** Omits the matrix on the pose appearance to test the identity default. */
  omitPoseMatrix?: boolean;
}

function buildScene(options: SceneOptions = {}): MemoryQuadStore {
  const store = new MemoryQuadStore();

  store.add(quad(`${EX}project`, RDF_TYPE, `${BCF}Project`));
  store.add(quad(`${EX}project`, `${BCF}referenceSpace`, `${EX}assetspace`));
  store.add(quad(`${EX}assetspace`, RDF_TYPE, `${SPOT}AssetSpace`));

  store.add(quad(`${EX}viewpoint`, RDF_TYPE, `${BCF}Viewpoint`));
  store.add(quad(`${EX}viewpoint`, `${BCF}hasProject`, `${EX}project`));
  store.add(quad(`${EX}viewpoint`, `${BCF}hasTopic`, `${EX}topic`));
  store.add(
    quad(`${EX}viewpoint`, `${BCF}hasPerspectiveCamera`, `${EX}camera`),
  );

  store.add(quad(`${EX}pose`, RDF_TYPE, `${SPOT}PointSpace`));
  store.add(quad(`${EX}pose`, `${SPOT}represents`, `${EX}camera`));
  store.add(quad(`${EX}pose`, `${SPOT}hasAppearance`, `${EX}pose-appearance`));

  if (options.nested) {
    // pose -> floor -> assetspace. The chain must compose both levels.
    store.add(quad(`${EX}pose-appearance`, `${SPOT}appearsIn`, `${EX}floor`));
    store.add(quad(`${EX}floor`, RDF_TYPE, `${SPOT}HorizontalAreaSpace`));
    store.add(
      quad(`${EX}floor`, `${SPOT}hasAppearance`, `${EX}floor-appearance`),
    );
    store.add(
      quad(`${EX}floor-appearance`, `${SPOT}appearsIn`, `${EX}assetspace`),
    );
    store.add(
      quad(
        `${EX}floor-appearance`,
        `${GOM}hasTransformationMatrix`,
        literal(translation(100, 0, 0), COLUMN_MAJOR),
      ),
    );
  } else {
    store.add(
      quad(`${EX}pose-appearance`, `${SPOT}appearsIn`, `${EX}assetspace`),
    );
  }

  if (!options.omitPoseMatrix) {
    store.add(
      quad(
        `${EX}pose-appearance`,
        `${GOM}hasTransformationMatrix`,
        literal(translation(1, 2, 3), COLUMN_MAJOR),
      ),
    );
  }

  return store;
}

test("resolves a single-level pose into the reference space", () => {
  const { resolved, failed } = resolveViewpointPoses({ store: buildScene() });

  assert.equal(failed.size, 0);
  const pose = resolved.get(`${EX}viewpoint`);
  assert.ok(pose, "expected the viewpoint to resolve");
  assert.deepEqual(
    [pose.worldMatrix[12], pose.worldMatrix[13], pose.worldMatrix[14]],
    [1, 2, 3],
  );
});

test("composes a multi-level transformation chain", () => {
  // The pose sits at (1,2,3) inside a floor that sits at (100,0,0). Truncating
  // the chain at one level would yield (1,2,3) and be silently wrong.
  const { resolved, failed } = resolveViewpointPoses({
    store: buildScene({ nested: true }),
  });

  assert.equal(failed.size, 0);
  const pose = resolved.get(`${EX}viewpoint`);
  assert.ok(pose, "expected the viewpoint to resolve");
  assert.deepEqual(
    [pose.worldMatrix[12], pose.worldMatrix[13], pose.worldMatrix[14]],
    [101, 2, 3],
  );
});

test("treats a missing matrix as an implicit identity", () => {
  // spot-sg states that the absence of a matrix means an identity transform.
  const { resolved, failed } = resolveViewpointPoses({
    store: buildScene({ omitPoseMatrix: true }),
  });

  assert.equal(failed.size, 0);
  const pose = resolved.get(`${EX}viewpoint`);
  assert.ok(pose, "expected the viewpoint to resolve");
  assert.deepEqual(
    [pose.worldMatrix[12], pose.worldMatrix[13], pose.worldMatrix[14]],
    [0, 0, 0],
  );
});

test("the context matrix cancels the local placement of the pose", () => {
  // Viewpoint geometry is authored in the local frame of the camera. The
  // context matrix maps it into the reference space, so a pose whose only
  // placement is its own translation yields an identity context.
  const { resolved } = resolveViewpointPoses({ store: buildScene() });
  const pose = resolved.get(`${EX}viewpoint`);
  assert.ok(pose, "expected the viewpoint to resolve");

  for (const [index, expected] of [
    [12, 0],
    [13, 0],
    [14, 0],
  ] as const) {
    assert.ok(
      Math.abs(pose.contextMatrix[index] - expected) < 1e-9,
      `context matrix element ${index} should be ${expected}`,
    );
  }
});

test("a camera without a pose fails that viewpoint only", () => {
  const store = buildScene();
  // A second viewpoint whose camera has no SPOT pose at all.
  store.add(quad(`${EX}viewpoint-2`, RDF_TYPE, `${BCF}Viewpoint`));
  store.add(quad(`${EX}viewpoint-2`, `${BCF}hasProject`, `${EX}project`));
  store.add(quad(`${EX}viewpoint-2`, `${BCF}hasTopic`, `${EX}topic`));
  store.add(
    quad(`${EX}viewpoint-2`, `${BCF}hasPerspectiveCamera`, `${EX}camera-2`),
  );

  const { resolved, failed } = resolveViewpointPoses({ store });

  // Fail-closed and isolated: the healthy viewpoint still resolves.
  assert.ok(resolved.has(`${EX}viewpoint`));
  assert.ok(failed.has(`${EX}viewpoint-2`));
  assert.match(String(failed.get(`${EX}viewpoint-2`)), /no SPOT pose/u);
});

test("a snapshot-only viewpoint neither resolves nor fails", () => {
  const store = buildScene();
  store.add(quad(`${EX}viewpoint-snap`, RDF_TYPE, `${BCF}Viewpoint`));
  store.add(quad(`${EX}viewpoint-snap`, `${BCF}hasProject`, `${EX}project`));
  store.add(quad(`${EX}viewpoint-snap`, `${BCF}hasTopic`, `${EX}topic`));

  const { resolved, failed } = resolveViewpointPoses({ store });

  // Without a camera there is nothing to transform, which is not an error.
  assert.ok(!resolved.has(`${EX}viewpoint-snap`));
  assert.ok(!failed.has(`${EX}viewpoint-snap`));
});

test("a project without a reference space fails its viewpoints", () => {
  const store = new MemoryQuadStore();
  store.add(quad(`${EX}project`, RDF_TYPE, `${BCF}Project`));
  store.add(quad(`${EX}viewpoint`, RDF_TYPE, `${BCF}Viewpoint`));
  store.add(quad(`${EX}viewpoint`, `${BCF}hasProject`, `${EX}project`));
  store.add(
    quad(`${EX}viewpoint`, `${BCF}hasPerspectiveCamera`, `${EX}camera`),
  );
  store.add(quad(`${EX}pose`, `${SPOT}represents`, `${EX}camera`));

  const { resolved, failed } = resolveViewpointPoses({ store });

  assert.equal(resolved.size, 0);
  assert.match(String(failed.get(`${EX}viewpoint`)), /reference space/u);
});

test("a viewpoint with two cameras is rejected", () => {
  const store = buildScene();
  store.add(
    quad(`${EX}viewpoint`, `${BCF}hasOrthogonalCamera`, `${EX}camera-b`),
  );

  const { failed } = resolveViewpointPoses({ store });

  assert.match(String(failed.get(`${EX}viewpoint`)), /more than one camera/u);
});

test("prefers an asset placement over a document placement", () => {
  // A floor plan is placed twice: once inside the document it was drawn on,
  // and once inside the building. Only the building branch reaches the project
  // reference space. The appearance type decides, so the type has to be
  // present in the graph; without it the choice falls to load order and the
  // pose resolves as disconnected.
  const store = new MemoryQuadStore();

  store.add(quad(`${EX}project`, RDF_TYPE, `${BCF}Project`));
  store.add(quad(`${EX}project`, `${BCF}referenceSpace`, `${EX}assetspace`));
  store.add(quad(`${EX}assetspace`, RDF_TYPE, `${SPOT}AssetSpace`));
  // The document space is a root of its own and never reaches the asset space.
  store.add(quad(`${EX}documentspace`, RDF_TYPE, `${SPOT}DocumentSpace`));

  store.add(quad(`${EX}viewpoint`, RDF_TYPE, `${BCF}Viewpoint`));
  store.add(quad(`${EX}viewpoint`, `${BCF}hasProject`, `${EX}project`));
  store.add(
    quad(`${EX}viewpoint`, `${BCF}hasPerspectiveCamera`, `${EX}camera`),
  );

  store.add(quad(`${EX}pose`, RDF_TYPE, `${SPOT}PointSpace`));
  store.add(quad(`${EX}pose`, `${SPOT}represents`, `${EX}camera`));
  store.add(quad(`${EX}pose`, `${SPOT}hasAppearance`, `${EX}pose-app`));
  store.add(quad(`${EX}pose-app`, RDF_TYPE, `${SPOT}EntityAppearance`));
  store.add(quad(`${EX}pose-app`, `${SPOT}appearsIn`, `${EX}floor`));
  store.add(
    quad(
      `${EX}pose-app`,
      `${GOM}hasTransformationMatrix`,
      literal(translation(1, 2, 3), COLUMN_MAJOR),
    ),
  );

  store.add(quad(`${EX}floor`, RDF_TYPE, `${SPOT}HorizontalAreaSpace`));
  // The document placement is listed first, so a resolver that takes the first
  // edge it sees would pick the branch that goes nowhere.
  store.add(quad(`${EX}floor`, `${SPOT}hasAppearance`, `${EX}floor-in-doc`));
  store.add(quad(`${EX}floor-in-doc`, RDF_TYPE, `${SPOT}DocumentAppearance`));
  store.add(
    quad(`${EX}floor-in-doc`, `${SPOT}appearsIn`, `${EX}documentspace`),
  );
  store.add(
    quad(
      `${EX}floor-in-doc`,
      `${GOM}hasTransformationMatrix`,
      literal(translation(7, 7, 7), COLUMN_MAJOR),
    ),
  );

  store.add(quad(`${EX}floor`, `${SPOT}hasAppearance`, `${EX}floor-in-asset`));
  store.add(quad(`${EX}floor-in-asset`, RDF_TYPE, `${SPOT}AssetAppearance`));
  store.add(quad(`${EX}floor-in-asset`, `${SPOT}appearsIn`, `${EX}assetspace`));
  store.add(
    quad(
      `${EX}floor-in-asset`,
      `${GOM}hasTransformationMatrix`,
      literal(translation(100, 0, 0), COLUMN_MAJOR),
    ),
  );

  const { resolved, failed } = resolveViewpointPoses({ store });

  assert.equal(failed.size, 0, `unexpected failure: ${[...failed.values()]}`);
  const pose = resolved.get(`${EX}viewpoint`);
  assert.ok(pose, "expected the viewpoint to resolve");
  // Through the asset branch: (1,2,3) inside a floor at (100,0,0).
  assert.deepEqual(
    [pose.worldMatrix[12], pose.worldMatrix[13], pose.worldMatrix[14]],
    [101, 2, 3],
  );
});

test("readSpatialFrames resolves every space into the reference space, recording failures", () => {
  const store = buildScene({ nested: true });
  // A space with no path back to the reference space at all.
  store.add(quad(`${EX}island`, RDF_TYPE, `${SPOT}HorizontalAreaSpace`));

  const scene = normalizeScene(store);
  const frames = readSpatialFrames(store, `${EX}assetspace`, scene);

  const assetFrame = frames.get(`${EX}assetspace`);
  assert.ok(
    assetFrame && !(assetFrame instanceof Error),
    "expected the reference space itself to resolve",
  );
  assert.deepEqual(
    [
      assetFrame.worldMatrix[12],
      assetFrame.worldMatrix[13],
      assetFrame.worldMatrix[14],
    ],
    [0, 0, 0],
  );

  const floorFrame = frames.get(`${EX}floor`);
  assert.ok(
    floorFrame && !(floorFrame instanceof Error),
    "expected the floor to resolve",
  );
  assert.deepEqual(
    [
      floorFrame.worldMatrix[12],
      floorFrame.worldMatrix[13],
      floorFrame.worldMatrix[14],
    ],
    [100, 0, 0],
  );

  const islandEntry = frames.get(`${EX}island`);
  assert.ok(
    islandEntry instanceof Error,
    "expected a disconnected space to fail",
  );
});

test("readSpatialFrames returns an empty table rather than throwing when the reference space itself is unresolvable", () => {
  // `ex:assetspace` never appears in the graph at all, so it is not a scene
  // entity and `resolveRelativeMatrices` cannot resolve it as a target: it
  // throws once for the whole call. That must not propagate out of
  // `readSpatialFrames` and abort the projection build. A transiently or
  // permanently unresolvable reference space must simply mean this project
  // offers no frames yet, not a crash.
  const store = new MemoryQuadStore();
  store.add(quad(`${EX}unrelated`, RDF_TYPE, `${SPOT}HorizontalAreaSpace`));

  const scene = normalizeScene(store);
  const frames = readSpatialFrames(store, `${EX}assetspace`, scene);

  assert.equal(frames.size, 0);
});

test("reframeViewpoint composes with the inverse frame matrix instead of re-transforming projected output", () => {
  const store = buildScene({ nested: true });
  const { resolved } = resolveViewpointPoses({ store });
  const pose = resolved.get(`${EX}viewpoint`);
  assert.ok(pose, "expected the viewpoint to resolve");

  const scene = normalizeScene(store);
  const frames = readSpatialFrames(store, `${EX}assetspace`, scene);
  const floorFrame = frames.get(`${EX}floor`);
  assert.ok(floorFrame && !(floorFrame instanceof Error));

  const raw = {
    lines: [],
    clippingPlanes: [
      {
        key: "plane",
        location: { x: 0, y: 0, z: 0 },
        direction: { x: 0, y: 0, z: 1 },
      },
    ],
    bitmaps: [],
  };

  const { camera } = reframeViewpoint(
    { worldMatrix: pose.worldMatrix, contextMatrix: pose.contextMatrix, raw },
    // identity: the assetspace frame.
    [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
  );
  // Same numbers resolveViewpointPoses produced: reframing to the reference
  // space itself is a no-op.
  assert.deepEqual(
    [
      camera.cameraViewPoint.x,
      camera.cameraViewPoint.y,
      camera.cameraViewPoint.z,
    ],
    [101, 2, 3],
  );

  const inverseFloorWorld: [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -100, 0, 0, 1];
  const reframedToFloor = reframeViewpoint(
    { worldMatrix: pose.worldMatrix, contextMatrix: pose.contextMatrix, raw },
    inverseFloorWorld,
  );
  // The pose's own coordinates inside the floor: (1,2,3).
  assert.deepEqual(
    [
      reframedToFloor.camera.cameraViewPoint.x,
      reframedToFloor.camera.cameraViewPoint.y,
      reframedToFloor.camera.cameraViewPoint.z,
    ],
    [1, 2, 3],
  );
});
