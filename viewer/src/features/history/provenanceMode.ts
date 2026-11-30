import {
  applySpatialHistoryState,
  readSpatialHistory,
  spatialStateAt,
  storeAtStep,
} from "../../domain/history/index.js";
import {
  buildSpatialView,
  normalizeScene,
  type SpatialScene,
} from "@spot-demonstrator/spatial-core";
import {
  appearancesMovedAfter,
  cursorAtPosition,
  type HistoryScope,
  isLocatedOccurrence,
  scopedActivityIndices,
  scopedPosition,
  steppedCursor,
  unlocatedAppearanceIds,
} from "../../domain/historyScope.js";
import type { SpatialDataset } from "../../domain/types.js";
import { emptyViewportState } from "../../domain/viewpointActions.js";
import {
  leaveEvaluationMode,
  updateBcfPanelVisibility,
  updateModeSwitch,
} from "../viewer/modes.js";
import { activateContext } from "../plans/planContents.js";
import { activateGroup } from "../projects/projects.js";
import { selectOccurrence } from "../selection/inspector.js";
import { bcfClient } from "../viewer/clients.js";
import {
  bcfPanel,
  modal,
  provenanceTimeline,
  resetViewButton,
  status,
} from "../viewer/layout.js";
import { closeModal } from "../viewer/modal.js";
import { parts, viewer } from "../viewer/state.js";

/**
 * The scene as it stood at each history step, rebuilt from the graph at that
 * step so links the history retracted come back and SPOT-AM placements are
 * derived again. Cleared whenever the history is read anew.
 */
export const scenesAtStep = new Map<number, SpatialScene>();

function sceneAtStep(cursor: number): SpatialScene {
  let scene = scenesAtStep.get(cursor);
  if (!scene) {
    scene = normalizeScene(
      storeAtStep(viewer.store, viewer.spatialHistory, cursor),
    );
    scenesAtStep.set(cursor, scene);
  }
  return scene;
}

/**
 * `unlocated` names the appearances a history has not yet moved off their
 * stand-in position. They and everything below them are left out of every
 * context, so a sheet is neither drawn nor given content at the origin.
 */
export function datasetAtScene(
  scene: SpatialScene,
  unlocated: ReadonlySet<string> = new Set(),
): SpatialDataset {
  return {
    scene,
    labels: viewer.assertedDataset.labels,
    roles: viewer.assertedDataset.roles,
    modelFiles: viewer.assertedDataset.modelFiles,
    spacesByReferent: viewer.assertedDataset.spacesByReferent,
    groups: viewer.assertedDataset.groups.map((item) => ({
      ...item,
      contexts: item.contexts.map((candidate) => ({
        ...candidate,
        occurrences: scene.entities.has(candidate.rootEntityId)
          ? buildSpatialView(scene, candidate.rootEntityId).occurrences.filter(
              (occurrence) => isLocatedOccurrence(occurrence, unlocated),
            )
          : [],
      })),
    })),
  };
}

function stopAutoplay(): void {
  if (viewer.autoplay) clearInterval(viewer.autoplay);
  viewer.autoplay = undefined;
}

/**
 * What each document context drew the last time its plan loaded, keyed by the
 * context's root entity. The plan queries run again at every cursor, and the
 * event list must not shrink to the sheets alone while they are in flight.
 */
export const planScopeEntityIds = new Map<string, Set<string>>();

/**
 * The events worth showing in the active context.
 *
 * An asset context shows the whole history, so it has no scope. A document
 * shows what its sheets draw. Those entities live in the asset tree and are
 * projected onto the page, so the scope is read from the plan contents and
 * from the document's own placements, taken from the final scene because an
 * early cursor has not registered every space yet.
 */
function currentHistoryScope(): HistoryScope | undefined {
  if (viewer.context.kind !== "document") return undefined;
  const finalContext = viewer.assertedDataset.groups
    .flatMap((item) => item.contexts)
    .find((item) => item.rootEntityId === viewer.context.rootEntityId);
  const entityIds = new Set<string>(
    (finalContext ?? viewer.context).occurrences.map((item) => item.entityId),
  );
  for (const entityId of planScopeEntityIds.get(viewer.context.rootEntityId) ??
    [])
    entityIds.add(entityId);
  return {
    entityIds,
    entityOfPlacement: (resourceId) =>
      viewer.assertedDataset.scene.placements.get(resourceId)?.entityId,
  };
}

function scopedHistoryIndices(): number[] {
  return scopedActivityIndices(
    viewer.spatialHistory.activities,
    currentHistoryScope(),
  );
}

function affectedEntityIds(): string[] {
  const activity = viewer.spatialHistory.activities[viewer.historyCursor];
  if (!activity) return [];
  return [
    ...new Set(
      activity.changes.map(
        (change) =>
          viewer.assertedDataset.scene.placements.get(change.resourceId)
            ?.entityId ?? change.resourceId,
      ),
    ),
  ];
}

export function applyHistoryCursor(cursor: number): void {
  const playbackCamera = viewer.started
    ? parts.viewport.readCamera()
    : undefined;
  const selectedOccurrenceId = viewer.viewportState.selectedOccurrenceId;
  const state = spatialStateAt(viewer.store, viewer.spatialHistory, cursor);
  viewer.historyCursor = state.cursor;
  const nextGroupId = viewer.group?.id ?? viewer.savedBcfContext?.groupId;
  const nextContextId =
    viewer.context?.rootEntityId ?? viewer.savedBcfContext?.contextId;
  viewer.dataset = datasetAtScene(
    applySpatialHistoryState(sceneAtStep(state.cursor), state),
    unlocatedAppearanceIds(
      state.historicalAppearanceIds,
      state.activeMatrices,
      appearancesMovedAfter(viewer.spatialHistory.activities, state.cursor),
      new Set(
        [...viewer.assertedDataset.scene.placements]
          .filter(([, placement]) =>
            viewer.assertedDataset.modelFiles.has(placement.entityId),
          )
          .map(([id]) => id),
      ),
    ),
  );
  const nextGroup =
    viewer.dataset.groups.find((item) => item.id === nextGroupId) ??
    viewer.dataset.groups[0];
  if (!nextGroup) return;
  const nextContext = nextGroup.contexts.find(
    (item) => item.rootEntityId === nextContextId,
  );
  activateGroup(nextGroup, true);
  if (nextContext) activateContext(nextContext, true);
  viewer.viewportState = {
    ...emptyViewportState(),
    ...(playbackCamera ? { camera: playbackCamera } : {}),
  };
  parts.viewport.applyState(viewer.viewportState);
  if (
    selectedOccurrenceId &&
    viewer.context.occurrences.some((item) => item.id === selectedOccurrenceId)
  ) {
    selectOccurrence(selectedOccurrenceId);
  }
  const changed = affectedEntityIds();
  parts.viewport.highlightEntityIds(changed);
  if (viewer.highlightTimer) clearTimeout(viewer.highlightTimer);
  viewer.highlightTimer = setTimeout(
    () => parts.viewport.highlightEntityIds([]),
    900,
  );
  renderProvenancePanel();
}

export function renderProvenancePanel(): void {
  bcfPanel.replaceChildren();
  provenanceTimeline.replaceChildren();
  provenanceTimeline.hidden = false;
  const controls = document.createElement("div");
  controls.className = "provenance-controls";
  const previous = document.createElement("button");
  previous.textContent = "Previous";
  const scoped = scopedHistoryIndices();
  const previousCursor = steppedCursor(
    scoped,
    viewer.historyCursor,
    "previous",
  );
  const nextCursor = steppedCursor(scoped, viewer.historyCursor, "next");
  previous.disabled = previousCursor === undefined;
  previous.addEventListener("click", () => {
    if (previousCursor !== undefined) applyHistoryCursor(previousCursor);
  });
  const play = document.createElement("button");
  play.textContent = viewer.autoplay ? "❚❚" : "▶";
  play.title = viewer.autoplay ? "Pause" : "Play";
  play.setAttribute("aria-label", viewer.autoplay ? "Pause" : "Play");
  play.addEventListener("click", () => {
    if (viewer.autoplay) {
      stopAutoplay();
      renderProvenancePanel();
      return;
    }
    if (
      steppedCursor(scopedHistoryIndices(), viewer.historyCursor, "next") ===
      undefined
    )
      applyHistoryCursor(-1);
    viewer.autoplay = setInterval(() => {
      const following = steppedCursor(
        scopedHistoryIndices(),
        viewer.historyCursor,
        "next",
      );
      if (following === undefined) {
        stopAutoplay();
        renderProvenancePanel();
      } else {
        applyHistoryCursor(following);
      }
    }, 1500);
    renderProvenancePanel();
  });
  const next = document.createElement("button");
  next.textContent = "▶▶";
  next.title = "Next activity";
  next.setAttribute("aria-label", "Next activity");
  next.disabled = nextCursor === undefined;
  next.addEventListener("click", () => {
    if (nextCursor !== undefined) applyHistoryCursor(nextCursor);
  });
  const final = document.createElement("button");
  final.textContent = "Reset to final";
  final.addEventListener("click", () => {
    stopAutoplay();
    applyHistoryCursor(viewer.spatialHistory.activities.length - 1);
  });
  previous.textContent = "◀◀";
  previous.title = "Previous activity";
  previous.setAttribute("aria-label", "Previous activity");
  const transport = document.createElement("div");
  transport.className = "provenance-transport";
  transport.append(previous, play, next);

  const activity = viewer.spatialHistory.activities[viewer.historyCursor];
  const time = document.createElement("time");
  time.className = "provenance-time";
  time.textContent = activity
    ? new Date(activity.time).toLocaleString()
    : "Before first activity";
  controls.append(final, transport, time);

  const slider = document.createElement("input");
  slider.className = "provenance-slider";
  slider.type = "range";
  slider.min = "-1";
  slider.max = String(Math.max(-1, scoped.length - 1));
  slider.step = "1";
  slider.value = String(scopedPosition(scoped, viewer.historyCursor));
  slider.setAttribute("aria-label", "Spatial provenance event");
  slider.addEventListener("input", () => {
    stopAutoplay();
    applyHistoryCursor(cursorAtPosition(scoped, Number(slider.value)));
  });

  const list = document.createElement("ol");
  list.className = "provenance-list";
  for (const index of scoped) {
    const item = viewer.spatialHistory.activities[index];
    if (!item) continue;
    const row = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = index === viewer.historyCursor ? "selected" : "";
    button.textContent = `${new Date(item.time).toLocaleTimeString()} · ${item.label}`;
    if (index === viewer.historyCursor) {
      const metadata = document.createElement("small");
      metadata.className = "provenance-event-meta";
      const actor = item.agentLabel ?? item.agentId ?? "Unknown actor";
      const resources = item.affectedResourceIds
        .map((id) => viewer.assertedDataset.labels.get(id) ?? id)
        .join(", ");
      metadata.textContent = `${actor} · ${resources}`;
      button.append(metadata);
    }
    button.addEventListener("click", () => {
      stopAutoplay();
      applyHistoryCursor(index);
    });
    row.append(button);
    list.append(row);
  }
  if (scoped.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "Nothing on this page has a recorded event.";
    bcfPanel.append(empty);
  }
  provenanceTimeline.append(controls, slider);
  bcfPanel.append(list);
  for (const message of viewer.spatialHistory.warnings) {
    const item = document.createElement("p");
    item.className = "error";
    item.textContent = message;
    bcfPanel.append(item);
  }
}

export async function enterProvenanceMode(): Promise<void> {
  if (viewer.mode === "provenance" || !viewer.started) return;
  if (bcfClient.writeInProgress) {
    status.classList.add("error");
    status.textContent = "Finish the active BCF write before changing mode.";
    return;
  }
  if (modal.open && !window.confirm("Discard the unsaved BCF form?")) return;
  if (viewer.mode === "evaluation") leaveEvaluationMode();
  viewer.savedBcfContext = {
    groupId: viewer.group.id,
    contextId: viewer.context.rootEntityId,
    camera: parts.viewport.readCamera(),
    activeCameraEntityId: viewer.activeCameraEntityId,
    viewportState: viewer.viewportState,
  };
  closeModal();
  bcfClient.suspend();
  viewer.mode = "provenance";
  updateModeSwitch();
  updateBcfPanelVisibility();
  resetViewButton.hidden = true;
  viewer.viewportState = emptyViewportState();
  viewer.activeCameraEntityId = undefined;
  viewer.spatialHistory = readSpatialHistory(viewer.store);
  scenesAtStep.clear();
  applyHistoryCursor(viewer.spatialHistory.activities.length - 1);
}

/**
 * Leaves the history and shows the asserted graph again, in the group,
 * context, and camera that the user left for Provenance mode.
 */
export function restoreAssertedScene(): void {
  stopAutoplay();
  provenanceTimeline.hidden = true;
  provenanceTimeline.replaceChildren();
  viewer.dataset = viewer.assertedDataset;
  const restoredGroup =
    viewer.dataset.groups.find(
      (item) => item.id === viewer.savedBcfContext?.groupId,
    ) ?? viewer.dataset.groups[0];
  if (restoredGroup) {
    activateGroup(restoredGroup, true);
    const restoredContext = restoredGroup.contexts.find(
      (item) => item.rootEntityId === viewer.savedBcfContext?.contextId,
    );
    if (restoredContext) activateContext(restoredContext, true);
  }
  if (viewer.savedBcfContext) {
    viewer.activeCameraEntityId = viewer.savedBcfContext.activeCameraEntityId;
    viewer.viewportState = {
      ...viewer.savedBcfContext.viewportState,
      camera: viewer.savedBcfContext.camera,
    };
    parts.viewport.applyState(viewer.viewportState);
    if (viewer.viewportState.selectedOccurrenceId)
      selectOccurrence(viewer.viewportState.selectedOccurrenceId);
  }
}
