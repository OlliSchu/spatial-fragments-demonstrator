import type { SpatialHistory } from "../../domain/history/index.js";
import { renderEvaluationPanel } from "../../components/evaluation/evaluationPanel.js";
import type { QueryBuilderHandle } from "../../components/queryBuilder.js";
import type { ScenarioPanelState } from "../../components/scenarioPanel.js";
import { SpatialViewport } from "../../scene/SpatialViewport.js";
import type { BcfExtensionsDto, BcfProjectDto } from "../../domain/bcfDtos.js";
import type { EntityRole } from "../../domain/entityRoles.js";
import type { PlanSheetContent } from "../../domain/planScope.js";
import type { QueryFilterState } from "../../domain/queryFilter.js";
import { parseSnapshot } from "../../domain/rdfDataset.js";
import type {
  ContextGroup,
  SpatialContext,
  SpatialDataset,
  ViewportState,
} from "../../domain/types.js";
import { emptyViewportState } from "../../domain/viewpointActions.js";
import type { AssetViewState } from "../../domain/viewPresets.js";

/** The state of the viewer that several features share. */
export interface ViewerState {
  dataset: SpatialDataset;
  store: ReturnType<typeof parseSnapshot>;
  group: ContextGroup;
  context: SpatialContext;
  viewportState: ViewportState;
  projects: BcfProjectDto[];
  /**
   * The active project's permitted extension values and advertised capabilities.
   * Undefined until loaded, or when the service serves reads only.
   */
  extensions: BcfExtensionsDto | undefined;
  activeCameraEntityId: string | undefined;
  bcfLoadError: string | undefined;
  mode: "bcf" | "provenance" | "evaluation";
  /** The project the gateway serves, as `GET /datasets` reports it. */
  loadedProject: string | undefined;
  /** Aborts an evaluation run that a newer run replaces. */
  evaluationRequest: AbortController | undefined;
  spatialHistory: SpatialHistory;
  assertedDataset: SpatialDataset;
  historyCursor: number;
  autoplay: ReturnType<typeof setInterval> | undefined;
  highlightTimer: ReturnType<typeof setTimeout> | undefined;
  savedBcfContext:
    | {
        groupId: string;
        contextId: string;
        camera: ReturnType<SpatialViewport["readCamera"]>;
        activeCameraEntityId?: string;
        viewportState: ViewportState;
      }
    | undefined;
  /** False until a scene has been shown, so the first load frames the model. */
  started: boolean;
  /**
   * What each plan sheet of the current document context shows, projected out
   * of the asset tree. Keyed by sheet entity id. Empty for asset contexts and
   * until the queries answer.
   */
  planContents: PlanSheetContent[];
  /**
   * What the Asset Space shows: a view preset, or the roles and the
   * latest-only switch that the user set by hand. It starts with the latest
   * placed model, so a first visit does not open on every space at once.
   */
  assetView: AssetViewState;
  /**
   * The roles the plan filter shows in the active context. It is the role set
   * of the Asset Space view or of the documents, so an edit of the filter
   * changes the set of the context it was made in. Change it in place.
   */
  planFilterRoles: Set<EntityRole>;
  /** The spatial history of the loaded graph, for the placement times. */
  placementHistory: SpatialHistory | undefined;
  placementTimesCache: { key: string; times: Map<string, string> } | undefined;
  storeyRequest: AbortController | undefined;
  planRequestId: number;
  /**
   * The projected space the Inspector is showing, if any. Its highlight is built
   * from the overlay geometry, which `applyPlanContents` rebuilds — so the
   * selection has to be re-applied after every rebuild or it silently vanishes.
   */
  selectedProjectedEntityId: string | undefined;
  /**
   * The spatial filter currently over the scene, if any.
   *
   * Holds the visibility to go back to as well as the results, so clearing is a
   * restore rather than a "show everything" (§10).
   */
  queryFilter: QueryFilterState | undefined;
  /** The result the user has picked out of the list, for §16's third state. */
  selectedResultEntityId: string | undefined;
  /** Aborts a superseded preview or query, so late answers cannot overwrite. */
  queryRequest: AbortController | undefined;
  /**
   * True while the query form owns the inspector.
   *
   * The preview geometry it draws is the form's, not the scene's, so whatever
   * replaces the form has to take the preview with it (`abandonQueryPreview`).
   */
  queryBuilderOpen: boolean;
  /**
   * The open form, so the origin gizmo in the scene can write back to it.
   *
   * Cleared with the form: a handle kept past `abandonQueryPreview` would let a
   * stray drag edit an intent that is no longer on screen.
   */
  queryBuilder: QueryBuilderHandle | undefined;
  closeViewerMenu: (() => void) | undefined;
  /** True while the scene shows the snapshot of an E2 step. */
  e2SnapshotShown: boolean;
  /**
   * The eye drag in progress, as in Blender: a press on one eye decides whether
   * the drag hides or shows, and every row the pointer then crosses gets the
   * same state. `lastIndex` is the last eye reached, so a fast move that skips
   * rows between two pointer events still paints them.
   */
  eyeDrag: { hide: boolean; lastIndex: number } | undefined;
  /** What the Scenarios tab shows besides the list: the active scenario. */
  scenarioState: Omit<ScenarioPanelState, "scenarios" | "project">;
  scenarioRequest: AbortController | undefined;
}

/** The parts of the page that the page builds once and the features use. */
export interface ViewerParts {
  viewport: SpatialViewport;
  evaluationPanel: ReturnType<typeof renderEvaluationPanel>;
}

export const viewer: ViewerState = {
  dataset: undefined as unknown as SpatialDataset,
  store: undefined as unknown as ReturnType<typeof parseSnapshot>,
  group: undefined as unknown as ContextGroup,
  context: undefined as unknown as SpatialContext,
  viewportState: emptyViewportState(),
  projects: [],
  extensions: undefined,
  activeCameraEntityId: undefined,
  bcfLoadError: undefined,
  mode: "bcf",
  loadedProject: undefined,
  evaluationRequest: undefined,
  spatialHistory: undefined as unknown as SpatialHistory,
  assertedDataset: undefined as unknown as SpatialDataset,
  historyCursor: -1,
  autoplay: undefined,
  highlightTimer: undefined,
  savedBcfContext: undefined,
  started: false,
  planContents: [],
  assetView: undefined as unknown as AssetViewState,
  planFilterRoles: undefined as unknown as Set<EntityRole>,
  placementHistory: undefined,
  placementTimesCache: undefined,
  storeyRequest: undefined,
  planRequestId: 0,
  selectedProjectedEntityId: undefined,
  queryFilter: undefined,
  selectedResultEntityId: undefined,
  queryRequest: undefined,
  queryBuilderOpen: false,
  queryBuilder: undefined,
  closeViewerMenu: undefined,
  e2SnapshotShown: false,
  eyeDrag: undefined,
  scenarioState: {},
  scenarioRequest: undefined,
};

/** Filled by the page before the first feature runs. */
export const parts: ViewerParts = {
  viewport: undefined as unknown as SpatialViewport,
  evaluationPanel: undefined as unknown as ReturnType<
    typeof renderEvaluationPanel
  >,
};
