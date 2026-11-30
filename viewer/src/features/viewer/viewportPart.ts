import { SpatialViewport } from "../../scene/SpatialViewport.js";
import { element } from "./layout.js";
import { createViewportFiles } from "../../api/viewportFiles.js";
import {
  clearOccurrenceSelection,
  selectOccurrence,
  selectProjectedEntity,
} from "../selection/inspector.js";
import {
  moveQueryOrigin,
  openSpatialMenu,
  renderHoverTip,
} from "../spatial-query/spatialQuery.js";
import { renderFpsOverlay, updateFpsPosition } from "./fpsWalk.js";
/** The viewport of the page, with the features that answer its events. */

export function createViewport(): SpatialViewport {
  return new SpatialViewport(
    element("#viewport"),
    createViewportFiles(),
    (occurrenceId) => {
      if (occurrenceId) selectOccurrence(occurrenceId);
      else clearOccurrenceSelection();
    },
    (entityId) => selectProjectedEntity(entityId),
    (candidate) => renderHoverTip(candidate),
    (request) => openSpatialMenu(request),
    (active) => renderFpsOverlay(active),
    (position) => updateFpsPosition(position),
    (position) => moveQueryOrigin(position),
  );
}
