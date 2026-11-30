import { RESULT_HIGHLIGHT_COLOR } from "../../scene/viewportStyle.js";
import {
  filteredOccurrenceIds,
  restoredOccurrenceIds,
} from "../../domain/queryFilter.js";
import type { SpatialQueryResult } from "../../domain/spatialQueryIntent.js";
import {
  isTextEntry,
  renderOutliner,
  showOccurrences,
} from "../outliner/outliner.js";
import { renderPlanFilter } from "../plans/assetView.js";
import {
  showPlanProjections,
  visibleOccurrenceIds,
} from "../plans/planContents.js";
import { renderScenarios } from "../scenarios/scenariosTab.js";
import {
  clearSpatialHighlight,
  coordinate,
  selectOccurrence,
  selectProjectedEntity,
} from "../selection/inspector.js";
import { inspector, modal, queryPill, viewerMenu } from "../viewer/layout.js";
import { parts, viewer } from "../viewer/state.js";
import { unitLabel } from "./spatialQuery.js";

/**
 * Drops the filter without restoring its visibility.
 *
 * Used when the scene underneath is being replaced anyway: restoring a set of
 * occurrence ids into a context that no longer contains them would hide
 * everything.
 */
export function discardQueryFilter(): void {
  viewer.queryRequest?.abort();
  viewer.queryRequest = undefined;
  viewer.queryBuilderOpen = false;
  viewer.queryFilter = undefined;
  viewer.selectedResultEntityId = undefined;
  parts.viewport.showQueryPreview(undefined);
  highlightFilterResults();
  renderQueryPill();
}

/** Applies the filter's visibility and highlighting to the viewport (§8, §16). */
export function applyQueryFilter(): void {
  if (!viewer.queryFilter) return;
  showOccurrences(filteredOccurrenceIds(viewer.queryFilter));
  if (viewer.context.kind === "document") showPlanProjections();
  renderQueryPill();
  renderOutliner();
  // The origin stays selected so it is told apart from its own results, and
  // the results are highlighted together beneath it.
  highlightFilterResults();
  showFilterPreview();
}

/** Draws the origin and the search region of the filter. */
export function showFilterPreview(): void {
  if (!viewer.queryFilter) return;
  parts.viewport.showQueryPreview(
    viewer.queryFilter.preview ??
      (viewer.queryFilter.intent?.origin.kind === "pickedPoint"
        ? { point: viewer.queryFilter.intent.origin.position }
        : viewer.queryFilter.originOccurrenceId
          ? { originOccurrenceId: viewer.queryFilter.originOccurrenceId }
          : undefined),
  );
}

/**
 * Marks the results of the filter, in the colour that the filter needs, or
 * removes the marks when no filter is active. A result without an occurrence
 * is marked where a plan sheet draws it as a projection.
 */
export function highlightFilterResults(): void {
  parts.viewport.showResultHighlights(
    viewer.queryFilter
      ? {
          occurrenceIds: viewer.queryFilter.resultOccurrenceIds,
          projectedEntityIds: viewer.queryFilter.resultEntityIds,
          ...(viewer.queryFilter.distinctResults
            ? { color: RESULT_HIGHLIGHT_COLOR }
            : {}),
        }
      : undefined,
  );
}

/**
 * Restores the visibility that was in force before the query (§10).
 *
 * Not "show everything": the plan filter's roles and the exact visible set are
 * both put back, so an occurrence the user had already hidden stays hidden.
 */
export function clearQueryFilter(): void {
  if (!viewer.queryFilter) return;
  const restored = restoredOccurrenceIds(viewer.queryFilter);
  // In place: the set belongs to the Asset Space view or to the documents.
  viewer.planFilterRoles.clear();
  for (const role of viewer.queryFilter.restoreRoles)
    viewer.planFilterRoles.add(role);
  viewer.queryFilter = undefined;
  viewer.selectedResultEntityId = undefined;
  viewer.queryBuilderOpen = false;
  viewer.queryRequest?.abort();
  viewer.queryRequest = undefined;
  // The result of a query scenario is this filter, so the scenario ends too.
  // While a scenario runs, its own query clears the old filter first.
  if (viewer.scenarioState.status === "done" && viewer.scenarioState.results) {
    viewer.scenarioState = {};
    renderScenarios();
  }
  showOccurrences(restored);
  if (viewer.context.kind === "document") showPlanProjections();
  highlightFilterResults();
  parts.viewport.showQueryPreview(undefined);
  renderQueryPill();
  renderPlanFilter();
  renderOutliner();
}

/** Isolates a set of entities as a query-style filter, from the scene tree. */
export function isolateOccurrences(entityIds: string[], label: string): void {
  const wanted = new Set(entityIds);
  const occurrenceIds = viewer.context.occurrences
    .filter((occurrence) => wanted.has(occurrence.entityId))
    .map((occurrence) => occurrence.id);
  viewer.queryFilter = {
    intent: {
      origin: {
        kind: "occurrence",
        occurrenceId: occurrenceIds[0] ?? "",
        entityId: entityIds[0] ?? "",
        geometryMode: "auto",
      },
      targetRoles: [],
      relationship: "inside",
      scope: { kind: "project" },
    },
    summary: `Isolated ${label}`,
    resultOccurrenceIds: occurrenceIds,
    resultEntityIds: [],
    restoreRoles: new Set(viewer.planFilterRoles),
    restoreVisibleOccurrenceIds: visibleOccurrenceIds(),
  };
  applyQueryFilter();
}

/**
 * The pill over the viewport while a filter is active (§9).
 *
 * It sits over the scene rather than in the inspector, so it is still there
 * when the panel is collapsed, and it says how many results there are as well
 * as what the query was.
 */
function renderQueryPill(): void {
  queryPill.replaceChildren();
  if (!viewer.queryFilter) {
    queryPill.hidden = true;
    return;
  }
  const count =
    viewer.queryFilter.resultOccurrenceIds.length +
    viewer.queryFilter.resultEntityIds.length;
  const summary = document.createElement("span");
  summary.className = "query-pill-summary";
  summary.textContent = `${viewer.queryFilter.summary} · ${count} ${count === 1 ? "result" : "results"}`;
  const clear = document.createElement("button");
  clear.type = "button";
  clear.className = "query-pill-clear";
  clear.textContent = "Clear";
  clear.setAttribute("aria-label", "Clear the spatial filter");
  clear.addEventListener("click", () => clearQueryFilter());
  queryPill.append(summary, clear);
  queryPill.hidden = false;
}

/** Lists the results in the inspector, each selectable (§16). */
export function renderQueryResults(results: SpatialQueryResult[]): void {
  inspector.className = "";
  inspector.replaceChildren();
  const title = document.createElement("h3");
  title.textContent = viewer.queryFilter?.summary ?? "Spatial query";
  const count = document.createElement("p");
  count.className = "inspector-note";
  count.textContent = `${results.length} ${results.length === 1 ? "result" : "results"}.`;
  inspector.append(title, count);

  if (results.length === 0) {
    const empty = document.createElement("p");
    empty.className = "inspector-note";
    empty.textContent = "Nothing matched this query.";
    inspector.append(empty);
    return;
  }

  const list = document.createElement("ul");
  list.className = "query-results";
  for (const result of results) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "query-result";
    if (viewer.selectedResultEntityId === result.entityId) {
      button.classList.add("selected");
    }
    const name = document.createElement("span");
    name.textContent =
      viewer.dataset.labels.get(result.entityId) ?? result.entityId;
    button.append(name);
    if (result.distance !== undefined) {
      const distance = document.createElement("span");
      distance.className = "query-result-distance";
      distance.textContent = `${coordinate(result.distance)} ${unitLabel()}`;
      button.append(distance);
    }
    button.addEventListener("pointerenter", () =>
      parts.viewport.highlightEntityIds([result.entityId]),
    );
    button.addEventListener("pointerleave", clearSpatialHighlight);
    button.addEventListener("click", () => {
      viewer.selectedResultEntityId = result.entityId;
      const occurrence = viewer.context.occurrences.find(
        (candidate) => candidate.entityId === result.entityId,
      );
      // Selecting a result must not tear down the filter it came from, so the
      // list is redrawn afterwards rather than replaced by the inspector.
      if (occurrence) selectOccurrence(occurrence.id);
      else selectProjectedEntity(result.entityId);
      renderQueryResults(results);
    });
    item.append(button);
    list.append(item);
  }
  inspector.append(list);
}

/**
 * Escape clears the active spatial filter (§9).
 *
 * Only when nothing else owns the key: a modal, a field being typed into, or
 * an open menu each have a prior claim on Escape, and the viewer's own
 * candidate cycle cancels on it too. Registered once, at the document level,
 * because the pill it clears is not focusable.
 */
export function bindEscapeClearsFilter(): void {
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !viewer.queryFilter) return;
    if (modal.open) return;
    if (!viewerMenu.hidden) return;
    if (isTextEntry(event.target)) return;
    clearQueryFilter();
  });
}
