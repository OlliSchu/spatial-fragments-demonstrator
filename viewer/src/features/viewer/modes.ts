import { emptyViewportState } from "../../domain/viewpointActions.js";
import { renderBcfLanding, setBcfError } from "../bcf/topics.js";
import { e2ModelEntityIds } from "../evaluation/e2Scene.js";
import { activateContext } from "../plans/planContents.js";
import { activateGroup } from "../projects/projects.js";
import {
  enterProvenanceMode,
  restoreAssertedScene,
} from "../history/provenanceMode.js";
import { bcfClient } from "./clients.js";
import {
  bcfPanelSection,
  modal,
  modeBcfButton,
  modeEvaluationButton,
  modePanelTitle,
  modeProvenanceButton,
  modeSwitch,
  resetViewButton,
  status,
  workspace,
} from "./layout.js";
import { closeModal } from "./modal.js";
import { parts, viewer } from "./state.js";
import { clearQueryFilter } from "../spatial-query/queryFilter.js";

export async function enterBcfMode(): Promise<void> {
  if (viewer.mode === "bcf") return;
  const previous = viewer.mode;
  if (previous === "evaluation") leaveEvaluationMode();
  viewer.mode = "bcf";
  updateModeSwitch();
  updateBcfPanelVisibility();
  resetViewButton.hidden = false;
  // The evaluation mode shows the asserted graph already, and the user keeps
  // the scene that the last query opened. Only the history needs a restore.
  if (previous === "provenance") restoreAssertedScene();
  bcfClient.resume();
  try {
    viewer.projects = await bcfClient.projects();
    if (viewer.mode === "bcf") renderBcfLanding();
  } catch (error) {
    if (viewer.mode === "bcf") setBcfError(error);
  }
}

/**
 * Opens the evaluation mode: the scenario queries in an aside on the left,
 * and the viewport on the right.
 *
 * The mode reads the asserted graph, like the Asset View. The BCF panel and
 * its reads stop as in Provenance mode. Only the E3 tab sends BCF requests:
 * the user sends each one by hand, and the tab shows what it wrote.
 */
export function enterEvaluationMode(): void {
  if (viewer.mode === "evaluation" || !viewer.started) return;
  if (bcfClient.writeInProgress) {
    status.classList.add("error");
    status.textContent = "Finish the active BCF write before changing mode.";
    return;
  }
  if (modal.open && !window.confirm("Discard the unsaved BCF form?")) return;
  const previous = viewer.mode;
  viewer.mode = "evaluation";
  if (previous === "provenance") {
    restoreAssertedScene();
  } else {
    viewer.savedBcfContext = {
      groupId: viewer.group.id,
      contextId: viewer.context.rootEntityId,
      camera: parts.viewport.readCamera(),
      activeCameraEntityId: viewer.activeCameraEntityId,
      viewportState: viewer.viewportState,
    };
    closeModal();
    bcfClient.suspend();
  }
  workspace.classList.add("evaluation-mode");
  parts.evaluationPanel.mount();
  updateModeSwitch();
  updateBcfPanelVisibility();
  resetViewButton.hidden = true;
}

/** Hides the aside and removes the filter of the last evaluation query. */
export function leaveEvaluationMode(): void {
  viewer.evaluationRequest?.abort();
  viewer.evaluationRequest = undefined;
  workspace.classList.remove("evaluation-mode");
  clearQueryFilter();
  showAssertedState();
}

/**
 * Shows the dataset of before again, in the group and the context of
 * before, after the dataset changed.
 */
export function reactivateContext(): void {
  const camera = viewer.started ? parts.viewport.readCamera() : undefined;
  const nextGroup =
    viewer.dataset.groups.find((item) => item.id === viewer.group?.id) ??
    viewer.dataset.groups[0];
  if (!nextGroup) return;
  const nextContext = nextGroup.contexts.find(
    (item) => item.rootEntityId === viewer.context?.rootEntityId,
  );
  activateGroup(nextGroup, true);
  if (nextContext) activateContext(nextContext, true);
  viewer.viewportState = {
    ...emptyViewportState(),
    ...(camera ? { camera } : {}),
  };
  parts.viewport.applyState(viewer.viewportState);
}

/**
 * Draws the asserted graph again, with every resource, and hides the IFC
 * models that E2 has shown.
 */
export function showAssertedState(): void {
  for (const occurrence of viewer.context?.occurrences ?? []) {
    if (!e2ModelEntityIds.has(occurrence.entityId)) continue;
    void parts.viewport.setModelVisible(occurrence.id, false);
  }
  e2ModelEntityIds.clear();
  if (!viewer.e2SnapshotShown) return;
  viewer.e2SnapshotShown = false;
  clearQueryFilter();
  viewer.dataset = viewer.assertedDataset;
  reactivateContext();
}

/**
 * Shows the BCF panel only where BCF means something.
 *
 * A Topic's Viewpoint is a camera in the Project Asset Space: `captureViewpoint`
 * already refuses in a document context because the coordinates are not defined
 * there, and `restoreViewpoint` switches to the asset context before it restores
 * one. The panel was therefore offering, on a drawing sheet, a list whose every
 * action either refused or navigated away from the page being read.
 *
 * Provenance mode is not affected: the same panel carries the event log there,
 * and a document context has a history like any other.
 */
export function updateBcfPanelVisibility(): void {
  bcfPanelSection.hidden =
    viewer.mode === "bcf" && viewer.context?.kind === "document";
}

/**
 * Names the modes after the context they are read in.
 *
 * "BCF" named the panel after the protocol behind it rather than after what the
 * mode shows. The default mode shows an Asset Space, so it is the Asset View; a
 * document context shows a page, so it is the Documents View. Both contexts
 * offer Provenance.
 */
export function updateModeSwitch(): void {
  const documentContext = viewer.context?.kind === "document";
  const assertedMode = documentContext ? "Documents View" : "Asset View";
  modeBcfButton.textContent = assertedMode;
  modeBcfButton.setAttribute("aria-pressed", String(viewer.mode === "bcf"));
  modeProvenanceButton.setAttribute(
    "aria-pressed",
    String(viewer.mode === "provenance"),
  );
  modeEvaluationButton.setAttribute(
    "aria-pressed",
    String(viewer.mode === "evaluation"),
  );
  // A document has a history like any other: it is the asset history narrowed
  // to what the page draws, so both modes are offered in every context.
  modeSwitch.hidden = false;
  modePanelTitle.textContent =
    viewer.mode === "provenance" ? "Event log" : assertedMode;
}

/** Binds the buttons of the viewer modes. */
export function bindModeButtons(): void {
  modeProvenanceButton.addEventListener(
    "click",
    () => void enterProvenanceMode(),
  );

  modeBcfButton.addEventListener("click", () => void enterBcfMode());

  modeEvaluationButton.addEventListener("click", () => enterEvaluationMode());
}
