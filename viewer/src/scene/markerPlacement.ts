/** Where the viewport places point markers and the context plan. */
import { Vector3 } from "three";
import { SPOT_POINT_SPACE } from "../domain/vocabulary.js";
import { hasRegionExtent } from "../domain/geometry.js";
import { transformPoint } from "@spot-demonstrator/spatial-core";
import type {
  Aabb3,
  Matrix4 as SpatialMatrix4,
  Vec3Tuple,
} from "@spot-demonstrator/spatial-core";
import { AREA_TYPES, VOLUME_TYPES } from "./viewportStyle.js";

/** The reserved surface key for the page of the context itself. */
export const CONTEXT_PLAN_ID = "context-plan";

/**
 * Collapses a box onto the sheet's plane (local z = 0), keeping a sliver of
 * depth so the outline still renders as edges rather than degenerating.
 */
export function flattenOntoSheet(aabb: Aabb3): Aabb3 {
  const depth = Math.max(
    (aabb.max[0] - aabb.min[0] + (aabb.max[1] - aabb.min[1])) * 0.0005,
    1e-4,
  );
  return {
    min: [aabb.min[0], aabb.min[1], -depth],
    max: [aabb.max[0], aabb.max[1], depth],
  };
}

/**
 * Whether `show` draws this entity as a screen-sized marker.
 *
 * A point space always is one: the dot is what carries a location at any zoom,
 * whether or not a region is also stated for it. Anything else becomes a
 * marker only when it states no extent to draw instead. The highlight pass
 * asks the same question, so a halo can never land on something that is on
 * screen as a box.
 */
export function isMarkerEntity(
  entity: { types: string[]; localAabb?: Aabb3 } | undefined,
): boolean {
  if (!entity) return true;
  if (entity.types.includes(SPOT_POINT_SPACE)) return true;
  const shaped =
    entity.types.some(
      (type) => VOLUME_TYPES.has(type) || AREA_TYPES.has(type),
    ) && Boolean(entity.localAabb);
  return !shaped;
}

/**
 * Where a point's marker belongs in the world.
 *
 * A point space asserted on a plan sheet still carries a region — the crop of
 * the page it was pinned to — and its occurrence matrix places that page, not
 * the point within it. The centre of the region is then the location the point
 * means. Without a region the local origin is the point itself.
 */
export function markerOrigin(
  region: Aabb3 | undefined,
  worldMatrix: SpatialMatrix4,
): Vector3 {
  const point = transformPoint(worldMatrix, regionCentre(region));
  return new Vector3(point.x, point.y, point.z);
}

/**
 * The local point a marker sits at: the centre of the region when one is
 * stated, and the frame's own origin when none is. Shared by the two places a
 * marker is built — an occurrence in `show` and a projection onto a sheet — so
 * the same point space cannot land in two different spots on one page.
 */
export function regionCentre(region: Aabb3 | undefined): Vec3Tuple {
  if (!region || !hasRegionExtent(region)) return [0, 0, 0];
  return [
    (region.min[0] + region.max[0]) / 2,
    (region.min[1] + region.max[1]) / 2,
    (region.min[2] + region.max[2]) / 2,
  ];
}
