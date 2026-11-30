import { locateOccurrence } from "../../domain/viewpointActions.js";
import { visibleOccurrenceIds } from "../plans/planContents.js";
import {
  applyQueryFilter,
  clearQueryFilter,
} from "../spatial-query/queryFilter.js";
import { viewer } from "../viewer/state.js";

/**
 * Hides each picture of `pictures` in the scene, except the selected picture,
 * which gets the result highlight. It is a filter over the scene, as the
 * result of an evaluation query is: clearing the filter shows the pictures
 * again.
 */
export function showOnlyPicture(
  entityId: string,
  pictures: readonly string[],
  summary: string,
): void {
  clearQueryFilter();
  const others = new Set(pictures.filter((picture) => picture !== entityId));
  const visible = visibleOccurrenceIds();
  const selected = locateOccurrence(viewer.context, entityId);
  viewer.queryFilter = {
    summary,
    resultOccurrenceIds: selected ? [selected] : [],
    resultEntityIds: [],
    contextOccurrenceIds: viewer.context.occurrences
      .filter(
        (occurrence) =>
          visible.has(occurrence.id) &&
          occurrence.id !== selected &&
          !others.has(occurrence.entityId),
      )
      .map((occurrence) => occurrence.id),
    restoreRoles: new Set(viewer.planFilterRoles),
    restoreVisibleOccurrenceIds: visible,
  };
  applyQueryFilter();
}
