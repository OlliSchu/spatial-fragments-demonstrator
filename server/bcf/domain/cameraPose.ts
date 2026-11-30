import {
  matrixToColumnMajorLiteral,
  normalizeVector,
  type Matrix4,
  type Vec3,
} from "@spot-demonstrator/spatial-core";

/**
 * BCF camera coordinates to a SPOT pose matrix.
 *
 * This is the inverse of `cameraFromWorldMatrix` in `bcf-projection`, which
 * reads a pose and produces BCF camera coordinates. The two must agree, because
 * a Viewpoint written here is read back through that function: capture a view,
 * replay it, and the camera has to land where it started.
 *
 * The basis follows the read side's convention: the camera looks along -Z, up
 * is +Y, and +X completes a right-handed frame. A column-major 4x4 affine
 * matrix places that frame in the reference space.
 *
 * That last part is an assumption, not a check: `camera_view_point` is always
 * treated as already being in the project's reference space, the same
 * assumption `buildCommand.ts` makes when it writes `spot:appearsIn
 * referenceSpaceIri`. The frame-parametric BCF XML export can serve a
 * Viewpoint's coordinates in a different space; this write path has no
 * matching input, so posting coordinates read back from a reframed export
 * would silently place the pose wrong. Out of scope today (export-only, no
 * API integration), but a write path that accepts a frame would need to
 * invert it here before calling `poseMatrix`.
 */

export interface CameraInput {
  camera_view_point?: unknown;
  camera_direction?: unknown;
  camera_up_vector?: unknown;
  aspect_ratio?: unknown;
  field_of_view?: unknown;
  view_to_world_scale?: unknown;
}

export class CameraPoseError extends Error {
  override readonly name = "CameraPoseError";
}

function readPoint(value: unknown, field: string): Vec3 {
  if (typeof value !== "object" || value === null) {
    throw new CameraPoseError(`The camera needs a ${field}.`);
  }
  const point = value as { x?: unknown; y?: unknown; z?: unknown };
  for (const axis of ["x", "y", "z"] as const) {
    if (typeof point[axis] !== "number" || !Number.isFinite(point[axis])) {
      throw new CameraPoseError(`${field}.${axis} must be a finite number.`);
    }
  }
  return { x: point.x as number, y: point.y as number, z: point.z as number };
}

function cross(left: Vec3, right: Vec3): Vec3 {
  return {
    x: left.y * right.z - left.z * right.y,
    y: left.z * right.x - left.x * right.z,
    z: left.x * right.y - left.y * right.x,
  };
}

function length(vector: Vec3): number {
  return Math.hypot(vector.x, vector.y, vector.z);
}

/**
 * Builds the world matrix of a camera pose.
 *
 * Direction and up are orthogonalized rather than trusted: BCF does not require
 * them to be perpendicular, and a non-orthogonal basis would produce a matrix
 * that shears the scene when it is applied.
 */
export function poseMatrix(camera: CameraInput): Matrix4 {
  const position = readPoint(camera.camera_view_point, "camera_view_point");
  const direction = readPoint(camera.camera_direction, "camera_direction");
  const up = readPoint(camera.camera_up_vector, "camera_up_vector");

  if (length(direction) === 0) {
    throw new CameraPoseError("camera_direction must not be a zero vector.");
  }
  if (length(up) === 0) {
    throw new CameraPoseError("camera_up_vector must not be a zero vector.");
  }

  const forward = normalizeVector(direction);
  const right = cross(forward, up);
  if (length(right) === 0) {
    throw new CameraPoseError(
      "camera_direction and camera_up_vector must not be parallel.",
    );
  }
  const xAxis = normalizeVector(right);
  // Recovering up from the other two guarantees an orthonormal basis.
  const yAxis = cross(xAxis, forward);
  // The camera looks along -Z, so +Z points behind it.
  const zAxis = { x: -forward.x, y: -forward.y, z: -forward.z };

  return [
    xAxis.x,
    xAxis.y,
    xAxis.z,
    0,
    yAxis.x,
    yAxis.y,
    yAxis.z,
    0,
    zAxis.x,
    zAxis.y,
    zAxis.z,
    0,
    position.x,
    position.y,
    position.z,
    1,
  ] as Matrix4;
}

export function poseMatrixLiteral(camera: CameraInput): string {
  return matrixToColumnMajorLiteral(poseMatrix(camera));
}
