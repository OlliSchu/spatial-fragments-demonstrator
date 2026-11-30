import type { Aabb3 } from "@spot-demonstrator/spatial-core";

/**
 * The distance a "within distance" query opens on, in the context's own unit.
 *
 * A fixed 2 was a sensible metre-scale radius in an asset context and useless
 * on a drawing: a document context states its own length unit, and on a sheet
 * whose page is thousands of units across a radius of 2 reaches barely a pixel
 * and returns nothing. Units are shown and never converted (§14), so the
 * default cannot be stated in metres and converted per context — it is taken
 * from the size of what is on screen instead, which means the same thing on a
 * building and on a page.
 */

/** Used where the context declares no extent to scale against. */
export const FALLBACK_QUERY_DISTANCE = 2;

/** The fraction of the context's own extent a query opens at. */
const EXTENT_FRACTION = 0.04;

/**
 * Rounds to two significant figures, so the field opens on a number a user can
 * read and retype rather than on 37.41839999999.
 */
function twoSignificantFigures(value: number): number {
  const magnitude = 10 ** Math.floor(Math.log10(value) - 1);
  return Math.max(Math.round(value / magnitude) * magnitude, magnitude);
}

export function defaultQueryDistance(bounds: Aabb3 | undefined): number {
  if (!bounds) return FALLBACK_QUERY_DISTANCE;
  const span = Math.max(
    bounds.max[0] - bounds.min[0],
    bounds.max[1] - bounds.min[1],
    bounds.max[2] - bounds.min[2],
  );
  if (!Number.isFinite(span) || span <= 0) return FALLBACK_QUERY_DISTANCE;
  return twoSignificantFigures(span * EXTENT_FRACTION);
}

/**
 * How far along the view a crosshair that met nothing should reach.
 *
 * Along the view rather than around a point, so a wider reach than a query
 * radius — but taken from the same extent, for the same reason.
 */
export function defaultViewDepth(bounds: Aabb3 | undefined): number {
  return defaultQueryDistance(bounds) * 2.5;
}

/**
 * How far ahead of a camera its orbit pivot belongs, restoring a saved view.
 *
 * A view captured from the viewport records the distance outright. One that
 * came from BCF cannot: the format stores a unit direction and no target, so
 * the distance has to be recovered from what is being looked at — the scene's
 * centre, projected onto the view direction.
 *
 * The pivot must never land near the eye. OrbitControls turns about the target
 * and dollies in proportion to its distance, so a pivot at arm's length makes
 * a horizontal drag yaw in place — which reads as sliding sideways — and a
 * vertical drag zoom instead of orbit. Restoring a view then feels like the
 * controls changed, and the model's own scale is the only thing that keeps the
 * pivot honest wherever the camera happens to stand.
 */
export function pivotDistanceFor(
  camera: {
    position: [number, number, number];
    direction: [number, number, number];
    pivotDistance?: number;
  },
  bounds: Aabb3 | undefined,
): number {
  if (camera.pivotDistance && camera.pivotDistance > 0) {
    return camera.pivotDistance;
  }
  // No scene to measure against: one unit is as good a guess as any, and this
  // is the only case where nothing better can be said.
  if (!bounds) return 1;
  const centre = [0, 1, 2].map(
    (axis) => (bounds.min[axis]! + bounds.max[axis]!) / 2,
  );
  const length = Math.hypot(...camera.direction);
  if (length === 0) return 1;
  const ahead =
    [0, 1, 2].reduce(
      (total, axis) =>
        total +
        (centre[axis]! - camera.position[axis]!) * camera.direction[axis]!,
      0,
    ) / length;
  if (ahead > 0) return ahead;
  // Inside the model, or facing away from it: the centre is not ahead of this
  // view and cannot say what it turns around. Half the diagonal keeps the pivot
  // at the scale of the thing being looked at.
  const radius =
    Math.hypot(
      bounds.max[0] - bounds.min[0],
      bounds.max[1] - bounds.min[1],
      bounds.max[2] - bounds.min[2],
    ) / 2;
  return radius > 0 ? radius : 1;
}
