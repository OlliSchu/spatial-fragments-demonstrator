import {
  BoxGeometry,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  Sphere,
  Vector3,
} from "three";
import type {
  Aabb3,
  Matrix4 as SpatialMatrix4,
} from "@spot-demonstrator/spatial-core";

/**
 * The shapes a pointer is actually tested against.
 *
 * The scene is drawn as wireframes, and a wireframe is a set of lines: hitting
 * one means putting the cursor on a one-pixel edge. The proxies are solid
 * bodies covering what each occurrence *means*, so the pointer only has to be
 * over the thing rather than on its outline (§2).
 *
 * They are never rendered. `visible = false` would also take them out of
 * `Raycaster.intersectObjects`, which is the opposite of what they are for, so
 * they live in a group that is not added to the scene at all and are
 * intersected directly.
 */

/** Material shared by every proxy: never drawn, so its settings only need to be cheap. */
const PROXY_MATERIAL = new MeshBasicMaterial({ visible: false });

/**
 * How thick a plane's pick body is, as a fraction of its own width.
 *
 * A picture or a plan region has no depth, and a zero-depth box cannot be hit
 * from the side. Thin enough that the proxy never reaches into the room in
 * front of it, thick enough to survive a grazing ray.
 */
const PLANE_THICKNESS_RATIO = 0.02;

/** Smallest world thickness a plane proxy is given, for a very small region. */
const MINIMUM_THICKNESS = 1e-3;

export interface SelectionProxy {
  object: Object3D;
  /** World-space volume, used to rank a small body over the box enclosing it. */
  volume: number;
}

/**
 * A solid body covering `bounds`, thickened on any axis that is flat.
 *
 * Covers the plane, picture and region cases together: what makes a plane
 * pickable is exactly that its collapsed axis is given a thickness, and a
 * volume that already has three dimensions is left as it is.
 */
export function boxProxy(
  bounds: Aabb3,
  worldMatrix: SpatialMatrix4,
  occurrenceKey: { occurrenceId?: string; projectedEntityId?: string },
): SelectionProxy {
  const extents = [0, 1, 2].map(
    (axis) => bounds.max[axis] - bounds.min[axis],
  ) as [number, number, number];
  // The reference for "flat": a face 2cm thick on a 5m wall is a plane, and
  // the same 2cm on a 3cm sample is not.
  const widest = Math.max(...extents.map(Math.abs), MINIMUM_THICKNESS);
  const thickness = Math.max(widest * PLANE_THICKNESS_RATIO, MINIMUM_THICKNESS);
  const size = extents.map((extent) =>
    Math.abs(extent) < thickness ? thickness : extent,
  ) as [number, number, number];

  const geometry = new BoxGeometry(size[0], size[1], size[2]);
  const mesh = new Mesh(geometry, PROXY_MATERIAL);
  mesh.position.set(
    (bounds.min[0] + bounds.max[0]) / 2,
    (bounds.min[1] + bounds.max[1]) / 2,
    (bounds.min[2] + bounds.max[2]) / 2,
  );
  mesh.applyMatrix4(new Matrix4().fromArray(worldMatrix));
  Object.assign(mesh.userData, occurrenceKey);
  // Three.js skips a mesh whose bounding sphere the ray misses, which is the
  // cheap rejection that keeps a scene of many boxes affordable (§17).
  geometry.computeBoundingSphere();
  mesh.updateMatrixWorld(true);
  return { object: mesh, volume: Math.abs(size[0] * size[1] * size[2]) };
}

/**
 * The pick body of a point marker: a sphere that is a fixed size on screen.
 *
 * A marker is drawn at a constant pixel size, so its pick radius has to be a
 * constant pixel size too — a world-radius sphere would be unhittable from
 * across the building and enormous from inside the room (§2). The world radius
 * is therefore recomputed per pick from the camera, not baked into geometry.
 */
export class MarkerProxy {
  readonly sphere = new Sphere();

  constructor(
    readonly position: Vector3,
    readonly key: { occurrenceId?: string; projectedEntityId?: string },
  ) {
    this.sphere.center.copy(position);
  }

  /**
   * Sizes the pick sphere for the current view.
   *
   * `worldPerPixel` is what one screen pixel spans in world units at this
   * marker's depth; the caller owns that conversion because only it knows
   * which projection is active.
   */
  setPickRadius(worldPerPixel: number, pixels: number): void {
    this.sphere.radius = Math.max(worldPerPixel * pixels, 1e-6);
  }
}

/**
 * Disposes proxy geometry.
 *
 * The material is shared and outlives every context, so only the geometries
 * are released — the proxies of a retired context are otherwise a leak that
 * grows with each context switch (§17).
 */
export function disposeProxies(proxies: Iterable<SelectionProxy>): void {
  for (const { object } of proxies) {
    if (object instanceof Mesh) object.geometry.dispose();
  }
}
