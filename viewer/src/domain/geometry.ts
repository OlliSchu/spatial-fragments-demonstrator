import {
  SPATIAL_EPSILON,
  type Aabb3,
  type SpatialOccurrence,
  type Vec3Tuple,
} from "@spot-demonstrator/spatial-core";

export interface SpatialGuideLayout {
  center: Vec3Tuple;
  floorZ: number;
  size: number;
  divisions: number;
  axisOrigin: Vec3Tuple;
  axisLength: number;
}

export function worldOrigin(
  matrix: SpatialOccurrence["worldMatrix"],
): Vec3Tuple {
  return [matrix[12], matrix[13], matrix[14]];
}

export function nextOccurrenceAlongRay(
  selectedOccurrenceId: string | undefined,
  intersectedOccurrenceIds: Iterable<string>,
): string | undefined {
  const occurrenceIds = [...new Set(intersectedOccurrenceIds)];
  if (occurrenceIds.length === 0) return undefined;
  const selectedIndex = selectedOccurrenceId
    ? occurrenceIds.indexOf(selectedOccurrenceId)
    : -1;
  return occurrenceIds[(selectedIndex + 1) % occurrenceIds.length];
}

export function hasRegionExtent(bounds: Aabb3 | undefined): boolean {
  if (!bounds) return false;
  return bounds.max.some(
    (value, axis) => Math.abs(value - bounds.min[axis]) > SPATIAL_EPSILON,
  );
}

export function spatialGuideLayout(
  contextBounds: Aabb3 | undefined,
  occurrences: SpatialOccurrence[],
): SpatialGuideLayout {
  const boxes = [
    ...(contextBounds ? [contextBounds] : []),
    ...occurrences.flatMap(({ worldAabb }) => (worldAabb ? [worldAabb] : [])),
  ];
  if (boxes.length === 0) {
    return {
      center: [0, 0, 0],
      floorZ: 0,
      size: 10,
      divisions: 20,
      axisOrigin: [0, 0, 0],
      axisLength: 1.5,
    };
  }

  // Keep the context origin inside the navigation guides even when all
  // declared geometry lies on one side of it.
  const min: Vec3Tuple = [0, 0, 0];
  const max: Vec3Tuple = [0, 0, 0];
  for (const box of boxes) {
    for (const axis of [0, 1, 2] as const) {
      min[axis] = Math.min(min[axis], box.min[axis]);
      max[axis] = Math.max(max[axis], box.max[axis]);
    }
  }
  const horizontalSpan = Math.max(max[0] - min[0], max[1] - min[1], 1);
  const size = horizontalSpan * 1.2;
  return {
    center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, min[2]],
    floorZ: min[2],
    size,
    divisions: 20,
    axisOrigin: [0, 0, 0],
    axisLength: size * 0.12,
  };
}

export function areaRectangleCorners(bounds: Aabb3): Vec3Tuple[] {
  const { min, max } = bounds;
  const varying = [0, 1, 2].filter(
    (axis) => Math.abs(max[axis] - min[axis]) > SPATIAL_EPSILON,
  );
  const first = varying[0] ?? 0;
  const second = varying[1] ?? (first === 0 ? 1 : 0);
  const corner = (firstMax: boolean, secondMax: boolean): Vec3Tuple => {
    const values: Vec3Tuple = [
      (min[0] + max[0]) / 2,
      (min[1] + max[1]) / 2,
      (min[2] + max[2]) / 2,
    ];
    values[first] = firstMax ? max[first] : min[first];
    values[second] = secondMax ? max[second] : min[second];
    return values;
  };
  return [
    corner(false, false),
    corner(true, false),
    corner(true, true),
    corner(false, true),
    corner(false, false),
  ];
}
