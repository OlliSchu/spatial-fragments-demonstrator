import type { EvaluationPanelHandle } from "../../components/evaluation/evaluationPanel.js";
import { renderEvaluationPanel } from "../../components/evaluation/evaluationPanel.js";
import { customQueryStore } from "./customQueryStore.js";
import {
  evaluationScenarios,
  runEvaluation,
  setEvaluationModelsVisible,
  showEvaluationEntity,
} from "./evaluationMode.js";
import { customQueryTemplate } from "./scenarioFiles.js";
import { parts, viewer } from "../viewer/state.js";
import { scenarioRecord } from "../../domain/e2Fixtures.js";
import { endpoints } from "../../api/endpoints.js";
import { entityImage } from "../viewer/entityImage.js";
import { renderE3Workflow } from "./e3Workflow.js";
import { showOnlyPicture } from "./pictureFilter.js";
import { switchProject } from "../projects/projects.js";
import {
  applyViewpointCamera,
  cameraPictures,
  lookThroughPicture,
  observationViewpointRequest,
} from "../bcf/viewpoints.js";
import { loadDataset } from "../projects/dataset.js";
import { showAssertedState } from "../viewer/modes.js";
import { activateContext } from "../plans/planContents.js";
import { element, workspace } from "../viewer/layout.js";
import { clearQueryFilter } from "../spatial-query/queryFilter.js";
/** The aside of the evaluation mode, with the features that answer it. */

/** The context of the Project Asset Space. */
function assetContext() {
  return viewer.group.contexts.find(
    (context) => context.rootEntityId === viewer.group.assetSpaceId,
  );
}

function showE3ProjectAsset(): void {
  showAssertedState();
  clearQueryFilter();
  const asset = assetContext();
  if (!asset) throw new Error("The Project Asset Space is not available.");
  if (viewer.context !== asset) activateContext(asset, true);
}

export function createEvaluationPanel(): EvaluationPanelHandle {
  return renderEvaluationPanel({
    scenarios: evaluationScenarios,
    customTemplate: customQueryTemplate,
    customQuery: customQueryStore,
    // A resource takes the label of the space that represents it.
    labelOf: (iri) =>
      viewer.dataset?.labels.get(iri) ??
      viewer.dataset?.labels.get(
        viewer.dataset.spacesByReferent.get(iri)?.[0] ?? "",
      ),
    // A step whose activity the export lacks has no time, so no slider position.
    stepsOf: (query) =>
      query.steps
        ? scenarioRecord(query.steps)?.steps.flatMap((step) =>
            step.timestamp ? [{ ...step, timestamp: step.timestamp }] : [],
          )
        : undefined,
    onRun: (selection, text) => void runEvaluation(selection, text),
    onHover: (entityIds) => {
      // The results have a highlight group of their own, so a hover only
      // touches the hover group.
      parts.viewport.highlightEntityIds(entityIds);
    },
    onSelect: (entityId) => showEvaluationEntity(entityId),
    // The file of a picture space is its photograph.
    imageOf: entityImage,
    workflowOf: (scenario) =>
      scenario.workflow === "bcf"
        ? renderE3Workflow({
            scenario,
            endpoints: {
              bcfRoot: endpoints.bcfRoot,
              mutations: endpoints.mutations,
              sparql: endpoints.sparql,
            },
            loadedProject: () => viewer.loadedProject,
            ensureProject: async (project) => {
              const switchNow = window.confirm(
                `${scenario.identifier} uses the project ${project}. The graph gateway serves ${viewer.loadedProject ?? "another project"}.\n\nSwitch the gateway to ${project}? The switch changes the dataset for every client of the gateway, and drops the writes of the gateway session.`,
              );
              if (!switchNow) return false;
              await switchProject(project);
              return viewer.loadedProject === project;
            },
            showProjectAsset: showE3ProjectAsset,
            labelOf: (entityId) => viewer.dataset.labels.get(entityId),
            pictures: () => {
              const asset = assetContext();
              return asset ? cameraPictures(asset) : [];
            },
            imageOf: entityImage,
            lookThroughPicture: (entityId) => {
              const asset = assetContext();
              if (!asset) {
                throw new Error("The Project Asset Space is not available.");
              }
              lookThroughPicture(entityId, asset);
            },
            showOnlyPicture: (entityId, pictures) =>
              showOnlyPicture(
                entityId,
                pictures,
                `E3 · ${viewer.dataset.labels.get(entityId) ?? "picture"}`,
              ),
            showAllPictures: clearQueryFilter,
            pictureViewpoint: (entityId) =>
              observationViewpointRequest(entityId, assetContext()),
            lookThrough: async (viewpoint) => applyViewpointCamera(viewpoint),
            showEntity: (entityId) => showEvaluationEntity(entityId),
            setModelVisible: (visible) => setEvaluationModelsVisible(visible),
            onGraphChanged: () => loadDataset(),
          })
        : undefined,
  });
}

/**
 * Puts the panel in the page. It is in the DOM in every mode, and the class
 * `evaluation-mode` on the workspace shows it, so a draft query stays when
 * the user leaves the mode and comes back.
 */
export function mountEvaluationPanel(panel: EvaluationPanelHandle): void {
  workspace.prepend(panel.element);

  element<HTMLElement>("#viewport").append(panel.preview);
}
