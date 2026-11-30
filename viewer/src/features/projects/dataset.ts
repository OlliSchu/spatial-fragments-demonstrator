import { readSpatialHistory } from "../../domain/history/index.js";
import {
  fetchDatasetSnapshot,
  fetchProjectListing,
} from "../../api/datasets.js";
import { buildSpatialDataset } from "../../domain/buildDataset.js";
import { parseSnapshot } from "../../domain/rdfDataset.js";
import { activateContext, storeysOfPlans } from "../plans/planContents.js";
import { activateGroup, fillGroupSelect } from "./projects.js";
import { applyHistoryCursor, scenesAtStep } from "../history/provenanceMode.js";
import { renderScenarios } from "../scenarios/scenariosTab.js";
import { bcfClient } from "../viewer/clients.js";
import {
  contextSelect,
  groupSelect,
  reloadButton,
  status,
} from "../viewer/layout.js";
import { parts, viewer } from "../viewer/state.js";

/**
 * Fetches the snapshot again and rebuilds the scene from it.
 *
 * A reload keeps the selected group and context when the new snapshot still
 * contains them, so writing something and reloading does not throw the user
 * back to the first dataset. It falls back to the first context group when the
 * previous selection is gone.
 *
 * `keepBcfPanel` leaves the BCF panel alone. A reload triggered by a write
 * already knows which Topic it wants to show next; a reload triggered by the
 * toolbar button does not, and returns to the landing view.
 *
 * The camera survives the rebuild. Reloading is a data operation, and moving
 * the user's view is not part of it — least of all right after a capture, where
 * the whole point was the view they were looking at. The pose is read from the
 * viewport rather than from `viewportState`, because a view the user reached by
 * orbiting has no `camera` in that state: it is only ever set by playback.
 */
export async function loadDataset(keepBcfPanel = false): Promise<void> {
  const previousGroupId = groupSelect.value;
  const previousContextId = contextSelect.value;
  // Undefined on the very first load, when no scene has been shown yet.
  const previousCamera = viewer.started
    ? parts.viewport.readCamera()
    : undefined;
  const previousState = viewer.viewportState;
  reloadButton.disabled = true;
  status.classList.remove("error");
  status.textContent = "Loading dataset…";
  try {
    viewer.store = parseSnapshot(await fetchDatasetSnapshot());
    viewer.assertedDataset = buildSpatialDataset(viewer.store);
    viewer.dataset = viewer.assertedDataset;
    viewer.e2SnapshotShown = false;
    // The views of the Asset Space need the placement times in every mode.
    viewer.placementHistory = readSpatialHistory(viewer.store);
    viewer.placementTimesCache = undefined;
    viewer.storeyRequest?.abort();
    viewer.storeyRequest = undefined;
    storeysOfPlans.clear();
    if (viewer.dataset.groups.length === 0)
      throw new Error("The dataset has no Asset or Document Spaces.");
    const listing = await fetchProjectListing();
    viewer.loadedProject = listing?.current?.project;
    fillGroupSelect(listing);
    viewer.scenarioRequest?.abort();
    viewer.scenarioRequest = undefined;
    viewer.scenarioState = {};
    renderScenarios();
    viewer.bcfLoadError = undefined;
    if (viewer.mode === "bcf") {
      try {
        viewer.projects = await bcfClient.projects();
      } catch (error) {
        viewer.bcfLoadError =
          error instanceof Error ? error.message : String(error);
      }
    } else if (viewer.mode === "provenance") {
      viewer.spatialHistory = viewer.placementHistory;
      scenesAtStep.clear();
    }
    const next =
      viewer.dataset.groups.find((item) => item.id === previousGroupId) ??
      viewer.dataset.groups.find((item) =>
        item.contexts.some(({ kind }) => kind === "document"),
      ) ??
      viewer.dataset.groups[0];
    if (!next) throw new Error("The dataset has no context groups.");
    const restored = next.contexts.find(
      (item) => item.rootEntityId === previousContextId,
    );
    activateGroup(next, keepBcfPanel || viewer.mode !== "bcf");
    if (restored)
      activateContext(restored, keepBcfPanel || viewer.mode !== "bcf");
    // Only once the context that state belongs to is back on screen. Overlays
    // come from the previous state; the pose comes from the live camera, which
    // is what the user was actually looking at whether they got there by
    // playing a Viewpoint or by orbiting.
    if (restored && previousCamera) {
      viewer.viewportState = { ...previousState, camera: previousCamera };
      parts.viewport.applyState(viewer.viewportState);
    }
    viewer.started = true;
    if (viewer.mode === "provenance") {
      applyHistoryCursor(viewer.historyCursor);
    }
    status.textContent = viewer.bcfLoadError
      ? `${viewer.store.size.toLocaleString()} quads · BCF unavailable: ${viewer.bcfLoadError}`
      : `${viewer.store.size.toLocaleString()} quads`;
  } catch (error) {
    status.classList.add("error");
    status.textContent = error instanceof Error ? error.message : String(error);
  } finally {
    reloadButton.disabled = false;
  }
}

/** Binds the button that reloads the dataset from the graph gateway. */
export function bindReloadButton(): void {
  reloadButton.addEventListener("click", () => void loadDataset());
}
