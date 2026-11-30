import {
  identityMatrix,
  invertAffineMatrix,
  multiplyMatrices,
  normalizeScene,
  normalizeVector,
  parseColumnMajorMatrixLiteral,
  resolveRelativeMatrices,
  transformLength,
  transformNormal,
  transformPoint,
  transformVector,
  type Matrix4,
  type QuadStore,
  type SpatialGraphAdapter,
  type SpatialScene,
  type Vec3,
} from "@spot-demonstrator/spatial-core";

import {
  instancesOf,
  namedNode,
  objectIris,
  singleIri,
  singleLiteralValue,
  unique,
} from "./graph.js";
import {
  BcfProjectionError,
  type BcfCamera,
  type BcfCameraProjection,
  type BcfPoint,
  type BcfViewpointGeometry,
  type BcfViewpointReframeSource,
  type RawViewpointGeometry,
  type ResolutionOutcome,
  type ResolvedPose,
  type SpatialFrame,
} from "./types.js";
import {
  BCF_HAS_ORTHOGONAL_CAMERA,
  BCF_HAS_PERSPECTIVE_CAMERA,
  BCF_HAS_PROJECT,
  BCF_HAS_TOPIC,
  BCF_REFERENCE_SPACE,
  BCF_VIEWPOINT,
  GOM_HAS_TRANSFORMATION_MATRIX,
  RDFS_LABEL,
  SPOT_HAS_APPEARANCE,
  SPOT_REPRESENTS,
} from "./vocabulary.js";

function asPoint(vector: Vec3): BcfPoint {
  return { x: vector.x, y: vector.y, z: vector.z };
}

/**
 * Reads the SPOT topology out of a normalized scene.
 *
 * `normalizeScene` already resolved spot-am placements into matrices, so the
 * adapter can present both the quantitative and the qualitative modelling to
 * `spatial-core` through one interface.
 */
function createSceneAdapter(scene: SpatialScene): SpatialGraphAdapter {
  return {
    getAppearanceForSpace: (spaceId) =>
      scene.entityPlacementIds.get(spaceId) ?? null,
    getParentSpaceForAppearance: (appearanceId) =>
      scene.placements.get(appearanceId)?.parentEntityId ?? null,
    getTransformationMatrixForAppearance: (appearanceId) =>
      scene.placements.get(appearanceId)?.localMatrixLiteral ?? null,
    getAllSpaces: () => [...scene.entities.keys()],
    getChildrenOfSpace: (spaceId) =>
      scene.childrenByEntityId.get(spaceId) ?? [],
    getType: (spaceId) => scene.entities.get(spaceId)?.type ?? null,
  };
}

interface PoseCandidate {
  viewpointIri: string;
  cameraIri: string;
  poseIri: string;
  targetSpaceIri: string;
}

/** The camera of a Viewpoint, with the projection kind it was declared under. */
export function cameraOfViewpoint(
  store: QuadStore,
  viewpointIri: string,
): { cameraIri: string; projection: BcfCameraProjection } | undefined {
  const perspective = unique(
    objectIris(store, viewpointIri, BCF_HAS_PERSPECTIVE_CAMERA),
  );
  const orthogonal = unique(
    objectIris(store, viewpointIri, BCF_HAS_ORTHOGONAL_CAMERA),
  );
  if (perspective.length + orthogonal.length > 1) {
    throw new BcfProjectionError(
      `Viewpoint ${JSON.stringify(viewpointIri)} declares more than one camera.`,
    );
  }
  if (perspective[0]) {
    return { cameraIri: perspective[0], projection: "perspective" };
  }
  if (orthogonal[0]) {
    return { cameraIri: orthogonal[0], projection: "orthogonal" };
  }
  return undefined;
}

/**
 * Indexes `?pose spot:represents ?camera` once, keyed by camera.
 *
 * A lookup with an unbound subject scans the whole store. Doing that per
 * Viewpoint is quadratic and dominates the build on a large dataset, so the
 * relation is inverted a single time instead.
 */
function indexPosesByCamera(store: QuadStore): Map<string, string[]> {
  const posesByCamera = new Map<string, string[]>();
  for (const quad of store.getQuads(
    null,
    namedNode(SPOT_REPRESENTS),
    null,
    null,
  )) {
    if (
      quad.subject.termType !== "NamedNode" ||
      quad.object.termType !== "NamedNode"
    ) {
      continue;
    }
    const poses = posesByCamera.get(quad.object.value);
    if (poses) {
      if (!poses.includes(quad.subject.value)) poses.push(quad.subject.value);
    } else {
      posesByCamera.set(quad.object.value, [quad.subject.value]);
    }
  }
  return posesByCamera;
}

/** The SPOT pose that represents a camera, if the graph models one. */
function poseOfCamera(
  posesByCamera: ReadonlyMap<string, string[]>,
  cameraIri: string,
): string | undefined {
  const poses = posesByCamera.get(cameraIri) ?? [];
  if (poses.length > 1) {
    throw new BcfProjectionError(
      `Camera ${JSON.stringify(cameraIri)} is represented by more than one pose.`,
    );
  }
  return poses[0];
}

/** The local placement matrix of a pose. A missing matrix is an identity. */
function localMatrixOfPose(store: QuadStore, poseIri: string): Matrix4 {
  const appearance = singleIri(store, poseIri, SPOT_HAS_APPEARANCE);
  if (!appearance) return identityMatrix();
  const literal = singleLiteralValue(
    store,
    appearance,
    GOM_HAS_TRANSFORMATION_MATRIX,
  );
  // spot-sg states that the absence of a matrix means an implicit identity.
  if (!literal) return identityMatrix();
  return parseColumnMajorMatrixLiteral(literal);
}

/**
 * Resolves every camera-backed Viewpoint pose into the reference space of its
 * Project.
 *
 * This is the shared resolver. A REST binding and a SPARQL `SERVICE` binding
 * both call it, so both produce the same numbers from the same graph.
 *
 * Poses are grouped by target space and resolved in bulk, so the target world
 * matrix is inverted once per reference space rather than once per Viewpoint.
 */
export function resolveViewpointPoses(input: {
  store: QuadStore;
  scene?: SpatialScene;
}): ResolutionOutcome {
  const { store } = input;
  const scene = input.scene ?? normalizeScene(store);
  const adapter = createSceneAdapter(scene);

  const resolved = new Map<string, ResolvedPose>();
  const failed = new Map<string, Error>();
  const byTargetSpace = new Map<string, PoseCandidate[]>();
  // Built once. A per-Viewpoint scan of this relation is quadratic.
  const posesByCamera = indexPosesByCamera(store);

  for (const viewpointIri of instancesOf(store, BCF_VIEWPOINT)) {
    try {
      const camera = cameraOfViewpoint(store, viewpointIri);
      // A snapshot-only Viewpoint has no camera and needs no transformation.
      if (!camera) continue;

      const topicIri = singleIri(store, viewpointIri, BCF_HAS_TOPIC);
      const projectIri =
        singleIri(store, viewpointIri, BCF_HAS_PROJECT) ??
        (topicIri ? singleIri(store, topicIri, BCF_HAS_PROJECT) : undefined);
      if (!projectIri) {
        throw new BcfProjectionError(
          `Viewpoint ${JSON.stringify(viewpointIri)} has no Project.`,
        );
      }
      const targetSpaceIri = singleIri(store, projectIri, BCF_REFERENCE_SPACE);
      if (!targetSpaceIri) {
        throw new BcfProjectionError(
          `Project ${JSON.stringify(projectIri)} has no reference space.`,
        );
      }
      const poseIri = poseOfCamera(posesByCamera, camera.cameraIri);
      if (!poseIri) {
        throw new BcfProjectionError(
          `Camera ${JSON.stringify(camera.cameraIri)} has no SPOT pose.`,
        );
      }

      const candidates = byTargetSpace.get(targetSpaceIri) ?? [];
      candidates.push({
        viewpointIri,
        cameraIri: camera.cameraIri,
        poseIri,
        targetSpaceIri,
      });
      byTargetSpace.set(targetSpaceIri, candidates);
    } catch (error) {
      failed.set(viewpointIri, asError(error));
    }
  }

  for (const [targetSpaceIri, candidates] of byTargetSpace) {
    let batch: ReturnType<typeof resolveRelativeMatrices>;
    try {
      batch = resolveRelativeMatrices(
        candidates.map(({ poseIri }) => poseIri),
        targetSpaceIri,
        adapter,
      );
    } catch (error) {
      // An unknown target space fails the whole group, not the whole ingest.
      for (const candidate of candidates) {
        failed.set(candidate.viewpointIri, asError(error));
      }
      continue;
    }

    for (const candidate of candidates) {
      const worldMatrix = batch.matrices.get(candidate.poseIri);
      const error = batch.errors.get(candidate.poseIri);
      if (error) {
        failed.set(candidate.viewpointIri, error);
        continue;
      }
      if (!worldMatrix) {
        failed.set(
          candidate.viewpointIri,
          new BcfProjectionError(
            `No matrix was produced for pose ${JSON.stringify(candidate.poseIri)}.`,
          ),
        );
        continue;
      }
      try {
        const localMatrix = localMatrixOfPose(store, candidate.poseIri);
        resolved.set(candidate.viewpointIri, {
          viewpointIri: candidate.viewpointIri,
          cameraIri: candidate.cameraIri,
          poseIri: candidate.poseIri,
          targetSpaceIri,
          worldMatrix,
          contextMatrix: multiplyMatrices(
            worldMatrix,
            invertAffineMatrix(localMatrix),
          ),
        });
      } catch (cause) {
        failed.set(candidate.viewpointIri, asError(cause));
      }
    }
  }

  return { resolved, failed };
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * Every spatial frame a `.bcfzip` export could be reframed into, resolved
 * against one Project's reference space.
 *
 * A space that cannot be resolved (unknown, disconnected, non-invertible) is
 * still recorded, with its error, rather than dropped. That is what lets the
 * export route distinguish "not a space" (404) from "a space, but unusable"
 * (409), and what lets `/frames` explain a space it declines to offer.
 *
 * One bulk `resolveRelativeMatrices` call resolves every candidate, so the
 * cost is proportional to the entity count once, not once per request.
 *
 * `resolveRelativeMatrices` throws once, for the whole call, when the
 * reference space itself is not a resolvable target — for example a
 * `bcfOWL:referenceSpace` that carries no placement of its own and so never
 * became a scene entity. That is not a per-space failure this function can
 * attribute to a candidate frame, so it is caught here and yields an empty
 * table: the project simply has no spaces resolvable as a frame yet, which
 * is not a reason to fail the whole projection build.
 */
export function readSpatialFrames(
  store: QuadStore,
  referenceSpaceIri: string,
  scene: SpatialScene,
): Map<string, SpatialFrame | Error> {
  const adapter = createSceneAdapter(scene);
  const frames = new Map<string, SpatialFrame | Error>();

  let matrices: Map<string, Matrix4>;
  let errors: Map<string, Error>;
  try {
    ({ matrices, errors } = resolveRelativeMatrices(
      scene.entities.keys(),
      referenceSpaceIri,
      adapter,
    ));
  } catch {
    return frames;
  }

  for (const [spaceIri, worldMatrix] of matrices) {
    const entity = scene.entities.get(spaceIri);
    const label = singleLiteralValue(store, spaceIri, RDFS_LABEL);
    frames.set(spaceIri, {
      spaceIri,
      worldMatrix,
      types: entity?.types ?? [],
      ...(label ? { label } : {}),
    });
  }
  for (const [spaceIri, error] of errors) {
    frames.set(spaceIri, error);
  }

  return frames;
}

/**
 * Reads the BCF camera vectors out of a world matrix.
 *
 * The pose matrix is a coordinate frame: its translation column is the camera
 * position, its negated Z column is the view direction, and its Y column is the
 * up vector.
 */
export function cameraFromWorldMatrix(
  matrix: Matrix4,
): Pick<BcfCamera, "cameraViewPoint" | "cameraDirection" | "cameraUpVector"> {
  return {
    cameraViewPoint: { x: matrix[12], y: matrix[13], z: matrix[14] },
    cameraDirection: asPoint(
      normalizeVector([-matrix[8], -matrix[9], -matrix[10]]),
    ),
    cameraUpVector: asPoint(normalizeVector([matrix[4], matrix[5], matrix[6]])),
  };
}

/**
 * Projects viewpoint geometry into the reference space.
 *
 * Each geometry kind uses the transformation that is correct for it:
 *
 * - a point moves with the full affine matrix;
 * - a plane normal uses the inverse transpose, so a non-uniform scale does not
 *   skew the plane;
 * - a bitmap up vector scales with the image, so it uses the linear part;
 * - a height is a magnitude along a direction, not a coordinate.
 *
 * Mixing these up produces geometry that looks plausible and is wrong.
 */
export function projectViewpointGeometry(
  raw: RawViewpointGeometry,
  contextMatrix: Matrix4,
): BcfViewpointGeometry {
  return {
    lines: raw.lines.map((line) => ({
      startPoint: asPoint(transformPoint(contextMatrix, line.startPoint)),
      endPoint: asPoint(transformPoint(contextMatrix, line.endPoint)),
    })),
    clippingPlanes: raw.clippingPlanes.map((plane) => ({
      location: asPoint(transformPoint(contextMatrix, plane.location)),
      direction: asPoint(
        normalizeVector(transformNormal(contextMatrix, plane.direction)),
      ),
    })),
    bitmaps: raw.bitmaps.map((bitmap) => ({
      bitmapType: bitmap.bitmapType,
      location: asPoint(transformPoint(contextMatrix, bitmap.location)),
      normal: asPoint(
        normalizeVector(transformNormal(contextMatrix, bitmap.normal)),
      ),
      up: asPoint(normalizeVector(transformVector(contextMatrix, bitmap.up))),
      height: transformLength(contextMatrix, bitmap.height, bitmap.up),
      ...(bitmap.guid ? { guid: bitmap.guid } : {}),
    })),
  };
}

/**
 * Re-projects a Viewpoint's camera and geometry into a different spatial
 * frame, in one step from the retained pre-projection sources.
 *
 * `inverseFrameWorld` is `invertAffineMatrix(frame.worldMatrix)`, composed
 * with the reference-space matrices once here rather than by the caller, so
 * every call site composes the same way `resolveViewpointPoses` already does.
 *
 * This never touches already-projected numbers: the camera vectors are
 * re-derived from a freshly composed `cameraFromWorldMatrix`, and the
 * geometry is re-run through `projectViewpointGeometry` from `source.raw`.
 * Re-transforming projected output would reuse a normalized direction whose
 * magnitude and, for a mirroring frame, handedness are already gone.
 */
export function reframeViewpoint(
  source: BcfViewpointReframeSource,
  inverseFrameWorld: Matrix4,
): {
  camera: Pick<
    BcfCamera,
    "cameraViewPoint" | "cameraDirection" | "cameraUpVector"
  >;
  geometry: BcfViewpointGeometry;
} {
  const cameraFromWorld = multiplyMatrices(
    inverseFrameWorld,
    source.worldMatrix,
  );
  const contextMatrix = multiplyMatrices(
    inverseFrameWorld,
    source.contextMatrix,
  );
  return {
    camera: cameraFromWorldMatrix(cameraFromWorld),
    geometry: projectViewpointGeometry(source.raw, contextMatrix),
  };
}
