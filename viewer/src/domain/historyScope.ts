import type { SpatialHistoryActivity } from "./history/index.js";

/**
 * What a context shows, as far as history is concerned.
 *
 * A document has no history of its own for most of what it shows: a wall that
 * moves in the asset space changes its drawing, and no document-space event is
 * written. Its history is therefore the asset-space history, narrowed to the
 * entities the document draws.
 */
export interface HistoryScope {
  /** Entities the context shows. */
  entityIds: ReadonlySet<string>;
  /** Maps a placement to the entity it places, when the scene knows it. */
  entityOfPlacement: (resourceId: string) => string | undefined;
}

/**
 * The positions in `activities` that touch the scope, in order.
 *
 * Positions refer to the full list on purpose. The scene at a cursor is built
 * from every earlier event, so playback state stays global and only the events
 * that are offered shrink. An undefined scope offers all of them.
 */
export function scopedActivityIndices(
  activities: readonly SpatialHistoryActivity[],
  scope: HistoryScope | undefined,
): number[] {
  const indices: number[] = [];
  activities.forEach((activity, index) => {
    if (!scope || activityTouchesScope(activity, scope)) indices.push(index);
  });
  return indices;
}

function activityTouchesScope(
  activity: SpatialHistoryActivity,
  scope: HistoryScope,
): boolean {
  return activity.changes.some(
    (change) =>
      scope.entityIds.has(change.resourceId) ||
      scope.entityIds.has(scope.entityOfPlacement(change.resourceId) ?? ""),
  );
}

/**
 * The cursor one scoped event away from `cursor`, or -1 before the first.
 * Returns undefined when there is no event in that direction.
 */
export function steppedCursor(
  scoped: readonly number[],
  cursor: number,
  direction: "previous" | "next",
): number | undefined {
  if (direction === "next") return scoped.find((index) => index > cursor);
  const earlier = scoped.filter((index) => index < cursor);
  if (earlier.length > 0) return earlier[earlier.length - 1];
  return cursor >= 0 ? -1 : undefined;
}

/** The slider position of `cursor`: -1 before the first scoped event. */
export function scopedPosition(
  scoped: readonly number[],
  cursor: number,
): number {
  return scoped.filter((index) => index <= cursor).length - 1;
}

/** The cursor a slider position stands for. */
export function cursorAtPosition(
  scoped: readonly number[],
  position: number,
): number {
  return position < 0 ? -1 : (scoped[position] ?? -1);
}

const IDENTITY_MATRIX = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/**
 * The appearances whose recorded placement is still the identity matrix, and
 * which a later event of the history moves.
 *
 * A history creates such a placement as a stand-in at the origin and moves it
 * once its place is known, so until then the appearance is not located
 * anywhere. Drawing it anyway puts the sheet, and everything projected onto
 * it, at the origin. An identity that no later event moves is a real place:
 * a space centred on its parent, or one whose offset lies in its box.
 *
 * The appearances in `modelAppearanceIds` belong to spaces that show an IFC
 * model. Their identity is a real place too: the model in the coordinates of
 * its file, before a later event places it.
 */
export function unlocatedAppearanceIds(
  historicalAppearanceIds: ReadonlySet<string>,
  activeMatrices: ReadonlyMap<string, readonly number[]>,
  movedLater: ReadonlySet<string>,
  modelAppearanceIds: ReadonlySet<string> = new Set(),
): Set<string> {
  const unlocated = new Set<string>();
  for (const id of historicalAppearanceIds) {
    const matrix = activeMatrices.get(id);
    if (
      matrix &&
      movedLater.has(id) &&
      !modelAppearanceIds.has(id) &&
      matrix.every((value, i) => value === IDENTITY_MATRIX[i])
    )
      unlocated.add(id);
  }
  return unlocated;
}

/** The appearances whose placement an event after `cursor` changes. */
export function appearancesMovedAfter(
  activities: readonly SpatialHistoryActivity[],
  cursor: number,
): Set<string> {
  const moved = new Set<string>();
  for (const activity of activities.slice(cursor + 1)) {
    for (const change of activity.changes) {
      if (change.appearanceId) moved.add(change.appearanceId);
    }
  }
  return moved;
}

/** Whether an occurrence stands on, or below, an appearance without a place. */
export function isLocatedOccurrence(
  occurrence: { appearancePath: readonly string[] },
  unlocated: ReadonlySet<string>,
): boolean {
  return !occurrence.appearancePath.some((id) => unlocated.has(id));
}
