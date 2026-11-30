import type { SpatialHistory } from "./types.js";

/** The space that an appearance places, and the space it places it in. */
export interface PlacementTarget {
  entityId: string;
  parentEntityId?: string;
}

export interface PlacementTimeOptions {
  /**
   * Finds the space and the parent of an appearance. A placement change names
   * the appearance, not the space.
   */
  placementOf: (appearanceId: string) => PlacementTarget | undefined;
  /**
   * Counts only placements in these spaces, for example the Asset Space and
   * the spaces in it. A registration counts in every case.
   */
  withinEntityIds?: ReadonlySet<string>;
  /**
   * The last activity to read, as an index into `history.activities`. Without
   * it, the function reads the full history.
   */
  cursor?: number;
}

/**
 * The time at which each space was placed.
 *
 * The time is the end time of the first activity that placed the space. If no
 * activity placed the space after its registration, the time is the time of
 * the registration: a space that is registered with its appearance is placed
 * at the same time.
 *
 * A correction (`placement-updated`) does not change the time. A corrected
 * plan is the same plan, and it must not become newer than a plan that was
 * placed after it.
 */
export function placementTimes(
  history: SpatialHistory,
  options: PlacementTimeOptions,
): Map<string, string> {
  const last =
    options.cursor === undefined
      ? history.activities.length - 1
      : Math.min(options.cursor, history.activities.length - 1);
  const registered = new Map<string, string>();
  const placed = new Map<string, string>();
  for (let index = 0; index <= last; index += 1) {
    const activity = history.activities[index];
    if (!activity) continue;
    for (const change of activity.changes) {
      if (change.type === "space-registered") {
        if (!registered.has(change.resourceId))
          registered.set(change.resourceId, activity.time);
        continue;
      }
      if (change.type !== "placement-created" || !change.appearanceId) continue;
      const target = options.placementOf(change.appearanceId);
      if (!target) continue;
      if (
        options.withinEntityIds &&
        (target.parentEntityId === undefined ||
          !options.withinEntityIds.has(target.parentEntityId))
      )
        continue;
      if (!placed.has(target.entityId))
        placed.set(target.entityId, activity.time);
    }
  }
  const times = new Map(registered);
  for (const [entityId, time] of placed) times.set(entityId, time);
  return times;
}
