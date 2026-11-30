/** Line and outline geometry for previews and highlights. */
import {
  BufferGeometry,
  LineBasicMaterial,
  LineSegments,
  Vector3,
} from "three";
import type { Aabb3 } from "@spot-demonstrator/spatial-core";
import { PREVIEW_COLOR } from "./viewportStyle.js";

/**
 * A closed rectangle with rounded corners around the origin, as points in a
 * plane: the half sizes `halfU` and `halfV`, and the corner `radius`. The last
 * point equals the first.
 */
export function roundedRectangle(
  halfU: number,
  halfV: number,
  radius: number,
): Array<[number, number]> {
  const steps = 12;
  const outline: Array<[number, number]> = [];
  for (const [su, sv, start] of [
    [1, 1, 0],
    [-1, 1, 0.5],
    [-1, -1, 1],
    [1, -1, 1.5],
  ] as const) {
    for (let step = 0; step <= steps; step += 1) {
      const angle = (start + (step / steps) * 0.5) * Math.PI;
      outline.push([
        su * halfU + radius * Math.cos(angle),
        sv * halfV + radius * Math.sin(angle),
      ]);
    }
  }
  outline.push(outline[0]!);
  return outline;
}

/** Line segments through the points of a closed outline. */
export function outlineSegments(points: Vector3[]): Vector3[] {
  return points.slice(1).flatMap((point, index) => [points[index]!, point]);
}

export function previewLines(points: Vector3[]): LineSegments {
  const lines = new LineSegments(
    new BufferGeometry().setFromPoints(points),
    new LineBasicMaterial({ color: PREVIEW_COLOR, depthTest: false }),
  );
  lines.renderOrder = 8;
  return lines;
}

/**
 * The region within `distance` of a box: the box grown by the distance on
 * every side, with quarter cylinders on the edges and eighth spheres on the
 * corners.
 *
 * This is the region that `spot-q:nearby` searches around a space. It is drawn
 * as contour lines, so that it reads as an extent and does not hide the scene:
 * horizontal rings at several heights and two vertical loops through the
 * middle. A full wireframe of a rounded box drew so many lines that the
 * results inside it disappeared.
 *
 * The cross-section at a height is a rectangle of the box, with corners
 * rounded by `sqrt(d² - dz²)`, where `dz` is the height above the box.
 */
export function roundedBuffer({
  aabb,
  distance,
}: {
  aabb: Aabb3;
  distance: number;
}): LineSegments {
  const center = [0, 1, 2].map(
    (axis) => (aabb.min[axis]! + aabb.max[axis]!) / 2,
  ) as [number, number, number];
  const half = [0, 1, 2].map(
    (axis) => (aabb.max[axis]! - aabb.min[axis]!) / 2,
  ) as [number, number, number];
  const points: Vector3[] = [];

  // A rounded rectangle in the plane of the axes `u` and `v`, at the
  // coordinate `at` on the third axis `w`.
  const loop = (
    u: number,
    v: number,
    w: number,
    at: number,
    radius: number,
  ): void => {
    const outline = roundedRectangle(half[u]!, half[v]!, radius).map(
      ([pu, pv]) => {
        const point = new Vector3();
        point.setComponent(u, center[u] + pu);
        point.setComponent(v, center[v] + pv);
        point.setComponent(w, at);
        return point;
      },
    );
    points.push(...outlineSegments(outline));
  };

  for (const degrees of [0, 30, 60, 80]) {
    const angle = (degrees / 180) * Math.PI;
    const radius = distance * Math.cos(angle);
    const above = half[2] + distance * Math.sin(angle);
    loop(0, 1, 2, center[2] + above, radius);
    if (above > 0) loop(0, 1, 2, center[2] - above, radius);
  }
  loop(0, 2, 1, center[1], distance);
  loop(1, 2, 0, center[0], distance);
  return previewLines(points);
}

export function vector(values: [number, number, number]): Vector3 {
  return new Vector3(...values);
}

/** The inverse of `vector`, for reading three.js state back out. */
export function tuple(value: Vector3): [number, number, number] {
  return [value.x, value.y, value.z];
}
