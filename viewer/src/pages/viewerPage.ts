/**
 * The page of the viewer. It builds the layout and the parts that the
 * features share, binds the events, and loads the dataset. The order of the
 * steps is the order in which the features need them.
 */
import "../features/viewer/layout.js";
import {
  bindPanelToggles,
  bindResetViewButton,
  setUpViewOptions,
} from "../features/viewer/viewOptions.js";
import { initializeAssetView } from "../features/plans/assetView.js";
import { parts } from "../features/viewer/state.js";
import { createViewport } from "../features/viewer/viewportPart.js";
import {
  createEvaluationPanel,
  mountEvaluationPanel,
} from "../features/evaluation/evaluationPanelPart.js";
import { bindContextPlanButton } from "../features/selection/inspector.js";
import { bindEyeDrag, bindHideKey } from "../features/outliner/outliner.js";
import { bindEscapeClearsFilter } from "../features/spatial-query/queryFilter.js";
import { bindFpsButton } from "../features/viewer/fpsWalk.js";
import { bindProjectSelects } from "../features/projects/projects.js";
import { bindReloadButton, loadDataset } from "../features/projects/dataset.js";
import { bindLeftTabs } from "../features/scenarios/scenariosTab.js";
import { bindModeButtons } from "../features/viewer/modes.js";

bindPanelToggles();
initializeAssetView();
parts.viewport = createViewport();
setUpViewOptions();
parts.evaluationPanel = createEvaluationPanel();
mountEvaluationPanel(parts.evaluationPanel);
bindContextPlanButton();
bindEyeDrag();
bindEscapeClearsFilter();
bindHideKey();
bindFpsButton();
bindProjectSelects();
bindResetViewButton();
bindReloadButton();
bindLeftTabs();
bindModeButtons();
void loadDataset();
