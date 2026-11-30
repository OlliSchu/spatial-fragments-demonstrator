import {
  type MenuSection,
  openContextMenu,
} from "../../components/contextMenu.js";
import { renderQueryBuilder } from "../../components/queryBuilder.js";
import type { ContextMenuRequest } from "../../scene/SpatialViewport.js";
import type { HoverCandidate } from "../../domain/candidates.js";
import { ROLE_APPEARANCE } from "../../domain/entityRoles.js";
import { defaultQueryDistance as queryDistanceFor } from "../../domain/queryDefaults.js";
import { summarize } from "../../domain/queryFilter.js";
import type {
  SpatialQueryIntent,
  SpatialQueryOrigin,
  SpatialQueryResult,
  SpatialQueryScope,
  SpatialRelationship,
} from "../../domain/spatialQueryIntent.js";
import { bcfObservationActions } from "../bcf/viewpoints.js";
import { roleOf, visibleOccurrenceIds } from "../plans/planContents.js";
import {
  clearOccurrenceSelection,
  currentOccurrence,
  selectOccurrence,
  selectProjectedEntity,
  showInGraph,
} from "../selection/inspector.js";
import { spatialQueryClient } from "../viewer/clients.js";
import { element, hoverTip, inspector, viewerMenu } from "../viewer/layout.js";
import { parts, viewer } from "../viewer/state.js";
import {
  applyQueryFilter,
  isolateOccurrences,
  renderQueryResults,
} from "./queryFilter.js";

/**
 * Names what the pointer is on, beside the pointer (§2).
 *
 * The label carries the type as well as the name, because the highlight alone
 * cannot say whether the outline under the cursor is the room or the storey
 * around it.
 */
export function renderHoverTip(candidate: HoverCandidate | undefined): void {
  if (!candidate) {
    hoverTip.hidden = true;
    return;
  }
  hoverTip.replaceChildren();
  const name = document.createElement("strong");
  name.textContent = candidate.label;
  const kind = document.createElement("span");
  kind.textContent = ROLE_APPEARANCE[candidate.role].label;
  hoverTip.append(name, kind);
  hoverTip.hidden = false;
}

/** The reference space a picked point is expressed in (§14). */
export function referenceSpaceId(): string {
  return viewer.context.rootEntityId;
}

/** The distance a "within distance" query opens on, in the context's unit. */
export function defaultQueryDistance(): number {
  return queryDistanceFor(viewer.context.bounds);
}

/** The unit the scene declares. Shown, never converted. */
export function unitLabel(): string {
  const unit = viewer.context.unitId;
  if (!unit) return "units";
  return unit.split(/[\/#]/u).at(-1) ?? "units";
}

/** The scopes a query can be confined to, from the contexts that exist. */
export function availableScopes(): Array<{
  scope: SpatialQueryScope;
  label: string;
}> {
  const scopes: Array<{ scope: SpatialQueryScope; label: string }> = [];
  const assetContext = viewer.group.contexts.find(
    (item) => item.kind === "asset",
  );
  if (assetContext) {
    scopes.push({
      scope: { kind: "asset", occurrenceId: assetContext.rootEntityId },
      label: `Current asset — ${assetContext.label}`,
    });
  }
  scopes.push({ scope: { kind: "project" }, label: "Entire project" });
  return scopes;
}

/**
 * The selection, as a menu target.
 *
 * Built from the viewport state rather than from a pick, because the point of
 * it is to answer a right click that landed somewhere else. `undefined` when
 * nothing is selected, which is when the pick is the only answer there is.
 */
function selectionCandidate(): HoverCandidate | undefined {
  const occurrenceId = viewer.viewportState.selectedOccurrenceId;
  if (occurrenceId) {
    const occurrence = currentOccurrence(occurrenceId);
    if (!occurrence) return undefined;
    return {
      occurrenceId,
      entityId: occurrence.entityId,
      label:
        viewer.dataset.labels.get(occurrence.entityId) ?? occurrence.entityId,
      role: roleOf(occurrence.entityId),
      // The menu reads the label, the ids and the role, and nothing else. The
      // ranking fields exist to order a list of picks; a selection is not in
      // one, so they carry the neutral values rather than invented distances.
      candidateClass: "space",
      rayDistance: 0,
      volume: 0,
    };
  }
  const entityId = viewer.selectedProjectedEntityId;
  if (!entityId) return undefined;
  return {
    projectedEntityId: entityId,
    entityId,
    label: viewer.dataset.labels.get(entityId) ?? entityId,
    role: roleOf(entityId),
    candidateClass: "space",
    rayDistance: 0,
    volume: 0,
  };
}

/**
 * Opens the spatial-query menu for whatever the right click landed on (§5).
 *
 * The picked point and the picked occurrence are offered as separate origins,
 * because they are separate questions: "what is near this spot on the wall" is
 * not "what is inside this room".
 *
 * A selection outranks the pick. Right-clicking with something selected used to
 * build the menu from whatever happened to be under the cursor — usually the
 * storey or the asset box the selection sits inside — so the actions named a
 * thing the user had not chosen while their choice stayed highlighted on
 * screen. The picked *point* still comes from the click, because that is a
 * position rather than a thing and the selection has no opinion about it.
 */
export function openSpatialMenu(request: ContextMenuRequest): void {
  viewer.closeViewerMenu?.();
  const selected = selectionCandidate();
  const candidate = selected ?? request.candidate;
  const scopes = availableScopes();
  const defaultScope = scopes[0]?.scope ?? { kind: "project" };
  const sections: MenuSection[] = [];

  if (request.point) {
    const point = request.point;
    // What the ray met, never the selection: these say where the point landed,
    // and a point does not land on something the user selected elsewhere.
    const hit = request.candidate;
    const pointOrigin = (): SpatialQueryOrigin => ({
      kind: "pickedPoint",
      position: point,
      ...(hit?.occurrenceId ? { hitOccurrenceId: hit.occurrenceId } : {}),
      ...(hit ? { hitEntityId: hit.entityId } : {}),
      referenceSpaceId: referenceSpaceId(),
    });
    const where = hit ? ` on ${hit.label}` : "";
    sections.push({
      title: "From picked point",
      actions: [
        {
          label: "Find within distance…",
          run: () =>
            openQueryBuilder(
              {
                origin: pointOrigin(),
                targetRoles: [],
                relationship: "withinDistance",
                distance: defaultQueryDistance(),
                scope: defaultScope,
              },
              `Picked point${where}`,
            ),
        },
        {
          label: "Find nearest…",
          run: () =>
            openQueryBuilder(
              {
                origin: pointOrigin(),
                targetRoles: [],
                relationship: "nearest",
                nearestCount: 10,
                scope: defaultScope,
              },
              `Picked point${where}`,
            ),
        },
        {
          label: "Find intersecting a sphere around this point…",
          // Offered but refused, rather than left out: the operation is in the
          // spec, and a reader who looks for it should learn why it is absent
          // instead of assuming the viewer forgot it (§15).
          run: () => undefined,
          disabledReason:
            "The spatial service compares a point only by distance. Use “Find within distance”, which returns the same set for box geometry.",
        },
      ],
    });
  }

  if (candidate?.entityId) {
    const occurrenceOrigin = (): SpatialQueryOrigin => ({
      kind: "occurrence",
      occurrenceId: candidate.occurrenceId ?? candidate.entityId,
      entityId: candidate.entityId,
      geometryMode: "auto",
    });
    const open = (
      relationship: SpatialRelationship,
      extra: Partial<SpatialQueryIntent> = {},
    ): void =>
      openQueryBuilder(
        {
          origin: occurrenceOrigin(),
          targetRoles: [],
          relationship,
          scope: defaultScope,
          ...extra,
        },
        candidate.label,
      );

    sections.push({
      title: `From “${candidate.label}”`,
      actions: [
        {
          label: "Find everything inside this object",
          run: () => open("inside"),
        },
        {
          label: "Find everything intersecting this object",
          run: () => open("intersects"),
        },
        {
          label: "Find everything touching this object",
          run: () => open("touches"),
        },
        {
          label: "Find everything within distance…",
          run: () =>
            open("withinDistance", { distance: defaultQueryDistance() }),
        },
        {
          label: "Find nearest objects…",
          run: () => open("nearest", { nearestCount: 10 }),
        },
        {
          label: "Find objects containing this object",
          run: () => open("contains"),
        },
      ],
    });

    const observationActions = bcfObservationActions(
      candidate.entityId,
      candidate.label,
    );
    if (observationActions.length > 0) {
      sections.push({ title: "BCF", actions: observationActions });
    }

    sections.push({
      title: "Other",
      actions: [
        {
          label: "Select occurrence",
          run: () => {
            if (candidate.occurrenceId)
              selectOccurrence(candidate.occurrenceId);
            else selectProjectedEntity(candidate.entityId);
          },
        },
        {
          label: "Isolate",
          run: () => isolateOccurrences([candidate.entityId], candidate.label),
        },
        {
          label: "Show in graph",
          run: () => showInGraph(candidate.entityId),
        },
      ],
    });
  }

  viewer.closeViewerMenu = openContextMenu({
    host: element("#viewport"),
    menu: viewerMenu,
    clientX: request.clientX,
    clientY: request.clientY,
    sections,
  });
}

/**
 * Drops a query preview that nobody is editing any more.
 *
 * The preview belongs to the form in the inspector, and the form is abandoned
 * by anything that takes the inspector over — selecting an occurrence,
 * clicking empty space, opening a Topic. Without this the origin marker and its
 * buffer stayed on the scene with no way to clear them: the pill only appears
 * once a query has run, so a query that was set up and never run left a
 * highlight the user could not get rid of.
 *
 * A preview that a live filter is drawing is left alone — that one belongs to
 * a result set, not to a form, and `clearQueryFilter` owns it.
 */
export function abandonQueryPreview(): void {
  if (!viewer.queryBuilderOpen) return;
  viewer.queryBuilderOpen = false;
  viewer.queryBuilder = undefined;
  viewer.queryRequest?.abort();
  viewer.queryRequest = undefined;
  if (viewer.queryFilter) applyQueryFilter();
  else parts.viewport.showQueryPreview(undefined);
}

/**
 * Puts the query form in the inspector and previews it as it is edited (§6).
 */
export function openQueryBuilder(
  intent: SpatialQueryIntent,
  originLabel: string,
): void {
  // A form opened over another one — a second right-click elsewhere — starts
  // from a clean preview, so the gizmo cannot be left attached to the marker of
  // the origin that was being edited a moment ago.
  parts.viewport.showQueryPreview(undefined);
  viewer.queryBuilderOpen = true;
  inspector.className = "";
  viewer.queryBuilder = renderQueryBuilder({
    intent,
    originLabel: `Origin: ${originLabel}`,
    unitLabel: unitLabel(),
    scopes: availableScopes(),
    onPreview: (next) => previewQuery(next),
    onRun: (next) => void runSpatialQuery(next, originLabel),
    onCancel: () => {
      abandonQueryPreview();
      clearOccurrenceSelection();
    },
  });
  inspector.replaceChildren(viewer.queryBuilder.element);
}

/**
 * The origin gizmo was dragged: the form and the preview follow it.
 *
 * The form is told first, so the point the preview is redrawn from is the one
 * the form now holds rather than one the two could disagree about.
 */
export function moveQueryOrigin(position: [number, number, number]): void {
  if (!viewer.queryBuilderOpen) return;
  viewer.queryBuilder?.setOrigin(position);
}

/** Draws the origin and the generated region for the intent being edited (§7). */
function previewQuery(intent: SpatialQueryIntent): void {
  const radius =
    intent.relationship === "withinDistance" ? intent.distance : undefined;
  if (intent.origin.kind === "occurrence") {
    parts.viewport.showQueryPreview({
      originOccurrenceId: intent.origin.occurrenceId,
      ...(radius !== undefined ? { radius } : {}),
    });
    return;
  }
  parts.viewport.showQueryPreview({
    point: intent.origin.position,
    ...(radius !== undefined ? { radius } : {}),
    // Only while a form owns the point. The same preview is redrawn to show a
    // filter that has already run, and a handle there would offer to move an
    // origin whose results are on screen and would not follow it.
    draggable: viewer.queryBuilderOpen,
  });
}

/**
 * Runs a query and puts its results over the scene as a temporary filter.
 *
 * The visibility in force is captured first, so clearing can put it back
 * exactly rather than revealing everything (§8, §10).
 */
async function runSpatialQuery(
  intent: SpatialQueryIntent,
  originLabel: string,
): Promise<void> {
  viewer.queryRequest?.abort();
  const request = new AbortController();
  viewer.queryRequest = request;

  let results: SpatialQueryResult[];
  try {
    results = await spatialQueryClient.runSpatialQuery(intent, request.signal);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return;
    setQueryError(error);
    return;
  }
  if (viewer.queryRequest !== request) return;

  // The graph answers with entity spaces; the viewport shows occurrences. A
  // result with no occurrence in this context is still reported, because it is
  // a true answer to the question the user asked (§16).
  const occurrenceByEntity = new Map<string, string>();
  for (const occurrence of viewer.context.occurrences) {
    if (!occurrenceByEntity.has(occurrence.entityId)) {
      occurrenceByEntity.set(occurrence.entityId, occurrence.id);
    }
  }
  const resultOccurrenceIds: string[] = [];
  const resultEntityIds: string[] = [];
  for (const result of results) {
    const occurrenceId = occurrenceByEntity.get(result.entityId);
    if (occurrenceId) resultOccurrenceIds.push(occurrenceId);
    else resultEntityIds.push(result.entityId);
  }

  const originOccurrenceId =
    intent.origin.kind === "occurrence"
      ? occurrenceByEntity.get(intent.origin.entityId)
      : intent.origin.kind === "pickedPoint"
        ? intent.origin.hitOccurrenceId
        : undefined;

  viewer.queryFilter = {
    intent,
    summary: summarize(intent, originLabel),
    ...(originOccurrenceId ? { originOccurrenceId } : {}),
    resultOccurrenceIds,
    resultEntityIds,
    restoreRoles: new Set(viewer.planFilterRoles),
    restoreVisibleOccurrenceIds: visibleOccurrenceIds(),
  };
  viewer.selectedResultEntityId = undefined;
  // The form has been answered: the preview on screen is now the filter's, and
  // selecting a result must not take it away.
  viewer.queryBuilderOpen = false;
  applyQueryFilter();
  renderQueryResults(results);
}

export function setQueryError(error: unknown): void {
  abandonQueryPreview();
  inspector.className = "";
  inspector.replaceChildren();
  const title = document.createElement("h3");
  title.textContent = "Spatial query";
  const message = document.createElement("p");
  message.className = "query-unsupported";
  message.setAttribute("role", "status");
  message.textContent = error instanceof Error ? error.message : String(error);
  inspector.append(title, message);
}
