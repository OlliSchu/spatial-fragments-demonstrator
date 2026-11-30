import { resolveGraphFileUrl } from "../../api/endpoints.js";
import { pageImage } from "../../api/pageImages.js";
import {
  renderScenarioPanel,
  type ScenarioResultView,
} from "../../components/scenarioPanel.js";
import { evaluationScene } from "../../domain/evaluationResult.js";
import type { DemoScenario } from "../../domain/scenarioCatalog.js";
import { scenarioResults } from "../../domain/scenarioResults.js";
import { valuesBindings } from "../../domain/valuesTransfer.js";
import {
  assetViewFromPreset,
  DEFAULT_VIEW_PRESET,
} from "../../domain/viewPresets.js";
import {
  evaluationLookup,
  evaluationRows,
  showEvaluationScene,
} from "../evaluation/evaluationMode.js";
import { enterBcfMode, showAssertedState } from "../viewer/modes.js";
import { setAssetView } from "../plans/assetView.js";
import { activateContext } from "../plans/planContents.js";
import { activateGroup } from "../projects/projects.js";
import {
  applyHistoryCursor,
  enterProvenanceMode,
} from "../history/provenanceMode.js";
import {
  clearOccurrenceSelection,
  clearSpatialHighlight,
  coordinate,
  selectOccurrence,
  selectProjectedEntity,
} from "../selection/inspector.js";
import { bcfClient } from "../viewer/clients.js";
import {
  outliner,
  scenarioPanel,
  scenarioTab,
  sceneTab,
} from "../viewer/layout.js";
import { parts, viewer } from "../viewer/state.js";
import { clearQueryFilter } from "../spatial-query/queryFilter.js";
import { unitLabel } from "../spatial-query/spatialQuery.js";
import { loadDemoScenarios } from "./catalogFiles.js";

const LEFT_TAB_KEY = "spatial-viewer.left-tab";

/** The scenarios of `semantic/queries/scenarios`, read once. */
const demoScenarios: DemoScenario[] = loadDemoScenarios();

/** Shows the Scenarios tab or the Scene tab, and keeps the choice. */
export function showLeftTab(tab: "scenarios" | "scene"): void {
  const scene = tab === "scene";
  scenarioTab.setAttribute("aria-selected", String(!scene));
  sceneTab.setAttribute("aria-selected", String(scene));
  scenarioPanel.hidden = scene;
  outliner.hidden = !scene;
  try {
    localStorage.setItem(LEFT_TAB_KEY, tab);
  } catch {
    // Storage can be blocked; the choice holds for this visit.
  }
}

/** The Scenarios tab is the default, so a first visit starts with it. */
export function storedLeftTab(): "scenarios" | "scene" {
  try {
    return localStorage.getItem(LEFT_TAB_KEY) === "scene"
      ? "scene"
      : "scenarios";
  } catch {
    return "scenarios";
  }
}

/**
 * The scenarios of the loaded project. A dataset that the gateway loaded
 * from a path has no project name, so the tab offers every scenario.
 */
function projectScenarios(): DemoScenario[] {
  return demoScenarios.filter(
    (scenario) =>
      viewer.loadedProject === undefined ||
      scenario.project === viewer.loadedProject,
  );
}

export function renderScenarios(): void {
  renderScenarioPanel(
    scenarioPanel,
    {
      scenarios: projectScenarios(),
      ...(viewer.loadedProject ? { project: viewer.loadedProject } : {}),
      ...viewer.scenarioState,
    },
    {
      run: (scenario) => void runScenario(scenario),
      reset: () => void resetScenario(),
      select: selectScenarioResult,
      hover: (entityId) =>
        entityId
          ? parts.viewport.highlightEntityIds([entityId])
          : clearSpatialHighlight(),
    },
  );
}

/**
 * Runs a scenario: first the mode, then the view and the context, then the
 * activity, and last the query, because the query draws its result into the
 * context that is on screen.
 */
async function runScenario(scenario: DemoScenario): Promise<void> {
  if (!viewer.started) return;
  if (bcfClient.writeInProgress) {
    viewer.scenarioState = {
      activeId: scenario.id,
      status: "error",
      message: "Finish the active BCF write before you start a scenario.",
    };
    renderScenarios();
    return;
  }
  viewer.scenarioRequest?.abort();
  const request = new AbortController();
  viewer.scenarioRequest = request;
  viewer.scenarioState = { activeId: scenario.id, status: "running" };
  renderScenarios();
  try {
    // A scenario at an activity plays in Provenance mode. Every other
    // scenario plays in the Asset View.
    if (scenario.activityId) {
      if (viewer.mode !== "provenance") await enterProvenanceMode();
    } else if (viewer.mode !== "bcf") {
      await enterBcfMode();
    }
    if (viewer.scenarioRequest !== request) return;
    // A selection of the scenario before must not stay in the Inspector.
    clearOccurrenceSelection();
    if (scenario.view) {
      const asset = viewer.group.contexts.find((item) => item.kind === "asset");
      if (asset && asset.rootEntityId !== viewer.context.rootEntityId)
        activateContext(asset);
      setAssetView(assetViewFromPreset(scenario.view));
    }
    if (scenario.contextId) {
      const target = viewer.dataset.groups
        .flatMap((item) =>
          item.contexts.map((candidate) => ({
            group: item,
            context: candidate,
          })),
        )
        .find((item) => item.context.rootEntityId === scenario.contextId);
      if (!target)
        throw new Error(
          `The context ${scenario.contextId} is not in this dataset.`,
        );
      if (target.group.id !== viewer.group.id) activateGroup(target.group);
      activateContext(target.context);
    }
    if (scenario.activityId) {
      const index = viewer.spatialHistory.activities.findIndex(
        (activity) => activity.id === scenario.activityId,
      );
      if (index < 0)
        throw new Error(
          `The activity ${scenario.activityId} is not in the spatial history.`,
        );
      applyHistoryCursor(index);
    }
    let found: { results: ScenarioResultView[]; notes: string[] } | undefined;
    if (scenario.query) {
      found = await runScenarioQuery(scenario, request);
      if (!found) return;
    }
    viewer.scenarioState = {
      activeId: scenario.id,
      status: "done",
      ...(found ?? {}),
    };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return;
    if (viewer.scenarioRequest !== request) return;
    viewer.scenarioState = {
      activeId: scenario.id,
      status: "error",
      message: error instanceof Error ? error.message : String(error),
    };
  }
  if (viewer.scenarioRequest === request) viewer.scenarioRequest = undefined;
  renderScenarios();
}

/**
 * Runs the query of a scenario and puts its result over the scene, as the
 * evaluation mode does: the origin, the search region, the scope, and the
 * results with a highlight. Undefined when a newer run replaced this one.
 */
async function runScenarioQuery(
  scenario: DemoScenario,
  request: AbortController,
): Promise<{ results: ScenarioResultView[]; notes: string[] } | undefined> {
  const query = scenario.query;
  if (!query) return { results: [], notes: [] };
  const answer = await evaluationRows(query.text, request.signal);
  if (viewer.scenarioRequest !== request) return undefined;
  if (typeof answer === "boolean")
    throw new Error("The query of a scenario must be a SELECT query.");
  showAssertedState();
  const lookup = evaluationLookup();
  // The parameters, such as the damage and the radius, are in the VALUES row.
  const parameters = valuesBindings(query.text);
  const sceneRows = (answer.rows.length > 0 ? answer.rows : [new Map()]).map(
    (row) => new Map([...parameters, ...row]),
  );
  const notes: string[] = [];
  showEvaluationScene(
    evaluationScene(sceneRows, query, lookup),
    [],
    scenario.title,
    notes,
  );
  const results = scenarioResults(
    answer.rows,
    scenario,
    (row) => evaluationScene([row], query, lookup).resultEntityIds,
  ).map((result): ScenarioResultView => {
    const entity = viewer.dataset.scene.entities.get(result.entityId);
    const image = pageImage(
      resolveGraphFileUrl(entity?.geometryRef ?? ""),
      entity?.geometryMediaType,
    );
    const detail =
      result.distance !== undefined
        ? `${coordinate(result.distance)} ${unitLabel()}`
        : result.note;
    return {
      entityId: result.entityId,
      label: viewer.dataset.labels.get(result.entityId) ?? result.entityId,
      ...(image ? { image } : {}),
      ...(detail ? { detail } : {}),
    };
  });
  return { results, notes };
}

/** Selects a result of the scenario, as a result of a spatial query. */
function selectScenarioResult(entityId: string): void {
  viewer.scenarioState = {
    ...viewer.scenarioState,
    selectedEntityId: entityId,
  };
  const occurrence = viewer.context.occurrences.find(
    (candidate) => candidate.entityId === entityId,
  );
  if (occurrence) selectOccurrence(occurrence.id);
  else selectProjectedEntity(entityId);
  renderScenarios();
}

/**
 * Ends the scenario and shows the start view again: the Asset View, the
 * Asset Space framed, and the default view of it.
 */
async function resetScenario(): Promise<void> {
  viewer.scenarioRequest?.abort();
  viewer.scenarioRequest = undefined;
  viewer.scenarioState = {};
  renderScenarios();
  if (viewer.mode !== "bcf") await enterBcfMode();
  clearQueryFilter();
  const asset = viewer.group.contexts.find((item) => item.kind === "asset");
  if (asset) activateContext(asset);
  setAssetView(assetViewFromPreset(DEFAULT_VIEW_PRESET));
}

/** Binds the tabs of the left panel, and opens the tab of the last visit. */
export function bindLeftTabs(): void {
  scenarioTab.addEventListener("click", () => showLeftTab("scenarios"));

  sceneTab.addEventListener("click", () => showLeftTab("scene"));

  showLeftTab(storedLeftTab());
}
