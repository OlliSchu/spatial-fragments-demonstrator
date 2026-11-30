import type { Aabb3, Matrix4 } from "@spot-demonstrator/spatial-core";

import type { EntityRole } from "./entityRoles.js";
import type { SpatialQueryIntent } from "./spatialQueryIntent.js";

/**
 * The temporary visibility layer a query result puts over the scene (§8, §10).
 *
 * It is a layer, not an edit: the viewer's own visibility configuration — the
 * plan filter's roles — is captured before the query and put back when it is
 * cleared. Clearing therefore restores what was on screen rather than showing
 * everything, so an occurrence the user had already hidden stays hidden.
 */
export interface QueryFilterState {
  /**
   * The intent the form ran. Absent for a filter from the evaluation mode,
   * whose query is SPARQL text, not an intent.
   */
  intent?: SpatialQueryIntent;
  /**
   * The origin and buffer to draw. Without it, the viewer derives them from
   * the intent.
   */
  preview?: {
    point?: [number, number, number];
    radius?: number;
    originOccurrenceId?: string;
    /** The region within a distance of a box, for `spot-q:nearby`. */
    buffer?: { aabb: Aabb3; distance: number };
    /** The footprint of `buffer` on the sheet that draws `entityId`. */
    sheetBuffer?: {
      entityId: string;
      entityToAsset: Matrix4;
      aabb: Aabb3;
      distance: number;
    };
  };
  /** Words for the pill, e.g. `Inside Room 1.14`. */
  summary: string;
  /** The occurrence the query started from, kept visible beside the results. */
  originOccurrenceId?: string;
  /** Occurrence ids of the results, in the order the service returned them. */
  resultOccurrenceIds: string[];
  /** Entity ids of results with no occurrence in this context. */
  resultEntityIds: string[];
  /**
   * Occurrences shown beside the results without the result highlight, for
   * example the storey that limits a query and the candidates it excluded.
   */
  contextOccurrenceIds?: string[];
  /**
   * The spaces that a plan sheet may draw as projections while the filter is
   * active. Without it, the plan filter's roles decide, as before a query.
   */
  projectedEntityIds?: ReadonlySet<string>;
  /**
   * What the camera frames when the filter applies, and again when the plan
   * contents of the context arrive: occurrences, and spaces that a sheet
   * draws as projections. The preview of the filter is framed too. Without
   * it, the camera does not move.
   */
  fitView?: {
    occurrenceIds: readonly string[];
    projectedEntityIds: readonly string[];
  };
  /**
   * True when resources of the same kind as the results stay on screen, for
   * example the candidates that a query excluded. The results then need a
   * highlight colour that no marker has.
   */
  distinctResults?: boolean;
  /** The plan filter's roles at the moment the query ran. */
  restoreRoles: ReadonlySet<EntityRole>;
  /** What was on screen at that moment, so a restore is exact. */
  restoreVisibleOccurrenceIds: ReadonlySet<string>;
}

/**
 * What the viewport should show while a filter is active.
 *
 * The origin comes first so it is never dropped by a result cap, and the two
 * are kept apart by the caller's highlighting rather than merged here: §16
 * needs "origin", "result" and "selected result" to stay distinguishable.
 */
export function filteredOccurrenceIds(state: QueryFilterState): Set<string> {
  const visible = new Set<string>();
  if (state.originOccurrenceId) visible.add(state.originOccurrenceId);
  for (const id of state.contextOccurrenceIds ?? []) visible.add(id);
  for (const id of state.resultOccurrenceIds) visible.add(id);
  return visible;
}

/**
 * The visibility to return to when the filter is cleared.
 *
 * The set captured before the query, not a recomputation: the plan filter can
 * be restored from its roles, but an occurrence hidden for any other reason
 * would be silently revealed by recomputing (§10).
 */
export function restoredOccurrenceIds(state: QueryFilterState): Set<string> {
  return new Set(state.restoreVisibleOccurrenceIds);
}

/** Short words for the pill, from the intent that produced the results. */
export function summarize(
  intent: SpatialQueryIntent,
  originLabel: string,
): string {
  switch (intent.relationship) {
    case "inside":
      return `Inside ${originLabel}`;
    case "contains":
      return `Containing ${originLabel}`;
    case "intersects":
      return `Intersecting ${originLabel}`;
    case "touches":
      return `Touching ${originLabel}`;
    case "nearest":
      return `Nearest to ${originLabel}`;
    case "withinDistance":
      return `Within ${intent.distance} of ${originLabel}`;
  }
}
