import type { EntityRole } from "../../domain/entityRoles.js";
import {
  type PlanScope,
  type PlanSheetContent,
  planSheets,
} from "../../domain/planScope.js";
import { objectValues } from "../../domain/rdfDataset.js";
import type { SpatialContext } from "../../domain/types.js";
import { emptyViewportState } from "../../domain/viewpointActions.js";
import { assetViewOccurrenceIds } from "../../domain/viewPresets.js";
import { SPOT_REPRESENTS } from "../../domain/vocabulary.js";
import { renderBcfLanding } from "../bcf/topics.js";
import { frameFilter } from "../evaluation/evaluationMode.js";
import { renderFpsOverlay } from "../viewer/fpsWalk.js";
import { updateBcfPanelVisibility, updateModeSwitch } from "../viewer/modes.js";
import {
  applyViewportVisibility,
  hiddenOccurrenceIds,
  renderOutliner,
  showOccurrences,
} from "../outliner/outliner.js";
import {
  planScopeEntityIds,
  renderProvenancePanel,
} from "../history/provenanceMode.js";
import {
  setContextPlanNotice,
  updateAxisKey,
  updateContextPlanButton,
} from "../selection/inspector.js";
import { spatialQueryClient } from "../viewer/clients.js";
import {
  contextPlanButton,
  contextSelect,
  ICON_PAGE_HIDDEN,
  ICON_PAGE_SHOWN,
  inspector,
  planFilter,
  unit,
  warning,
} from "../viewer/layout.js";
import { parts, viewer } from "../viewer/state.js";
import {
  discardQueryFilter,
  highlightFilterResults,
  showFilterPreview,
} from "../spatial-query/queryFilter.js";
import { renderPlanFilter, versionInput } from "./assetView.js";

/**
 * Roles the plan filter shows in a document context.
 *
 * Everything a sheet places is on by default. Rooms alone were the default
 * while they were the only thing projected onto a page; since a sheet's own
 * children travel the same path, that default silently dropped exactly the
 * things a document is opened to look at — the damages and pictures pinned
 * to the drawing. They are hidden in `content` as well, because a document
 * context draws its sheets and lets the projection place what is on them, so
 * the filter is the only thing that decides whether they appear at all.
 *
 * A model is on as well. It used to be an empty box, but a model whose IFC
 * file the viewer can read now draws the building itself.
 */
export const documentPlanRoles = new Set<EntityRole>([
  "model",
  "space",
  "floorplan",
  "section",
  "damage",
  "observation",
  "document",
  "element",
  "unclassified",
]);

/**
 * The storeys of each floor plan. The value is the asserted storey
 * (`spot:represents`) or the storeys that the plan cuts. A plan that is not
 * in the map is not known yet.
 */
export const storeysOfPlans = new Map<string, readonly string[]>();

export function activateContext(
  next: SpatialContext,
  preserveBcfPanel = false,
): void {
  viewer.context = next;
  viewer.viewportState = emptyViewportState();
  viewer.activeCameraEntityId = undefined;
  contextSelect.value = viewer.context.rootEntityId;
  unit.textContent = viewer.context.unitId
    ? `Unit: ${viewer.context.unitId.split(/[\/#]/u).at(-1)}`
    : "Unit: not declared";
  warning.hidden = !viewer.context.warning;
  warning.textContent = viewer.context.warning ?? "";
  inspector.className = "empty";
  inspector.textContent = "Select an occurrence.";
  const shown = parts.viewport.show(viewer.dataset, viewer.context);
  updateContextPlanButton();
  if (parts.viewport.hasContextPlan()) {
    contextPlanButton.disabled = true;
    setContextPlanNotice("Loading plan…", ICON_PAGE_SHOWN);
  }
  // The page of a document context is loaded without being asked for, so the
  // control has to catch up with it once it is there — and say so if it is not.
  // A context the user has already moved on from must not touch the control:
  // the label would then describe a plan that is no longer on screen.
  void shown
    .then(() => {
      if (viewer.context === next) updateContextPlanButton();
    })
    .catch((error: unknown) => {
      console.error("Failed to show the plan of the context:", error);
      if (viewer.context !== next) return;
      contextPlanButton.hidden = false;
      contextPlanButton.disabled = false;
      setContextPlanNotice("Plan could not be loaded", ICON_PAGE_HIDDEN);
    });
  updateAxisKey();
  parts.viewport.applyState(viewer.viewportState);
  // Which occurrences a context shows is decided locally, so it must not
  // wait for the plan queries: applying it only once they answered left the
  // page's damages and pictures on screen for as long as they took.
  // A filter belongs to the context it was run in: its results are
  // occurrences of that context, and carrying it across would hide a new
  // scene against a list that no longer describes it.
  discardQueryFilter();
  // Offered only where walking means something: a plan sheet is orthographic
  // and has no interior to walk through.
  renderFpsOverlay(false);
  hiddenOccurrenceIds.clear();
  viewer.planFilterRoles =
    viewer.context.kind === "document"
      ? documentPlanRoles
      : viewer.assetView.roles;
  if (viewer.context.kind !== "document") void loadPlanStoreys();
  showOccurrences(visibleOccurrenceIds());
  viewer.selectedProjectedEntityId = undefined;
  viewer.planContents = [];
  // Not hidden outright any more: `renderPlanFilter` decides from the context
  // itself, so a document keeps the control across the switch instead of
  // dropping it and adding it back once the queries answer. The `open` state
  // does reset — it belongs to the page the user was on, not this one.
  planFilter.open = false;
  renderPlanFilter();
  renderOutliner();
  void loadPlanContents();
  // After the context is settled: whether the panel belongs on screen, and what
  // the mode is called, are both questions about the context just activated.
  updateBcfPanelVisibility();
  updateModeSwitch();
  if (!preserveBcfPanel) renderBcfLanding();
}

/**
 * Loads what each plan sheet of the current document context should show.
 *
 * A plan sheet knows its own scope geometrically, so nothing is asked of the
 * user: a floor plan (horizontal area space) cuts exactly one storey and
 * shows that storey's contents; a section (vertical area space) crosses
 * storeys, so the cutting plane itself decides. The spaces this finds live
 * only in the asset tree — they have no appearance in the document tree at
 * all — so each one is fetched with the matrix that maps it into the sheet's
 * own frame, and drawn there.
 */
async function loadPlanContents(): Promise<void> {
  const requestId = ++viewer.planRequestId;
  const activeContext = viewer.context;
  viewer.planContents = [];

  const sheets = planSheets(viewer.dataset, viewer.context);
  const assetRootEntityId = viewer.group.assetSpaceId;
  if (sheets.length === 0 || !assetRootEntityId) {
    applyPlanContents();
    return;
  }

  try {
    const loaded = await loadSheetContents(sheets, assetRootEntityId);
    if (requestId !== viewer.planRequestId || viewer.context !== activeContext)
      return;
    viewer.planContents = loaded;
    planScopeEntityIds.set(
      activeContext.rootEntityId,
      new Set(loaded.flatMap((content) => [...content.matrices.keys()])),
    );
    // The event list of a document is narrowed by what the plan shows.
    if (viewer.mode === "provenance") renderProvenancePanel();
  } catch (error) {
    if (requestId !== viewer.planRequestId || viewer.context !== activeContext)
      return;
    console.error("Failed to resolve what this plan shows:", error);
    viewer.planContents = [];
  }
  applyPlanContents();
}

/**
 * Loads every sheet of the page in three round trips, not two per sheet.
 *
 * The gateway pays a flat federation cost per query that does not shrink with
 * the amount asked for, so what a page costs was decided by how many sheets it
 * had. The two scope queries differ in kind, not per sheet, so the floor plans
 * share one and the sections share another; the matrices then follow for all
 * sheets at once.
 */
async function loadSheetContents(
  sheets: PlanScope[],
  assetRootEntityId: string,
): Promise<PlanSheetContent[]> {
  const storeySheets = sheets.filter((sheet) => sheet.kind === "storey");
  const sectionSheets = sheets.filter((sheet) => sheet.kind === "section");
  const [storeySpaces, sectionSpaces] = await Promise.all([
    spatialQueryClient.spacesOfStoreysCutBy(
      storeySheets.map((sheet) => sheet.sheetEntityId),
    ),
    spatialQueryClient.spacesCutBySections(
      sectionSheets.map((sheet) => sheet.sheetEntityId),
    ),
  ]);

  // Everything a sheet shows goes through the same path, including the
  // things the graph already places on it (damage-visit3-riss-treppenhaus,
  // picture-2). Drawing
  // some of them as document occurrences and the rest as projections gave
  // the two kinds different behaviour for no reason a user could see.
  //
  // The asset root is excluded: it is the building itself, and it encloses
  // every storey, so containment alone would put it on a sheet.
  const projectableBySheet = new Map<string, string[]>();
  const pairs: Array<[space: string, sheet: string]> = [];
  for (const sheet of sheets) {
    const found =
      (sheet.kind === "storey" ? storeySpaces : sectionSpaces).get(
        sheet.sheetEntityId,
      ) ?? new Set<string>();
    const sheetChildren = viewer.context.occurrences
      .filter((occurrence) => {
        const parent = viewer.context.occurrences.find(
          (candidate) => candidate.id === occurrence.parentOccurrenceId,
        );
        return parent?.entityId === sheet.sheetEntityId;
      })
      .map((occurrence) => occurrence.entityId);
    const projectable = [...new Set([...found, ...sheetChildren])].filter(
      (id) => id !== assetRootEntityId && id !== sheet.sheetEntityId,
    );
    // An elevation stands outside the building looking at it rather than
    // cutting through it, so its plane meets no room and the sheet came up
    // empty — a page that showed nothing at all. The building's own extent
    // still projects onto that plane, and drawing it says where the sheet
    // looks even when there is nothing to cut. Only when the sheet found
    // nothing: wherever a section does cut rooms, they are the better answer
    // and the enclosing building would just box them in.
    if (sheet.kind === "section" && projectable.length === 0) {
      projectable.push(assetRootEntityId);
    }
    projectableBySheet.set(sheet.sheetEntityId, projectable);
    for (const id of projectable) pairs.push([id, sheet.sheetEntityId]);
  }

  const matricesBySheet = await spatialQueryClient.matricesForPairs(
    pairs,
    assetRootEntityId,
  );
  return sheets.map((sheet) => ({
    sheet,
    matrices: matricesBySheet.get(sheet.sheetEntityId) ?? new Map(),
  }));
}

/**
 * Hands the projected spaces to the viewport and refreshes the outliner.
 *
 * The filter governs both kinds of content alike. Some things a sheet shows
 * are real document occurrences — damage-visit3-riss-treppenhaus and
 * picture-2 hang under their sheet in the graph — while the rooms are projected out of the asset tree.
 * A user unticking "Damage" means the damages go away, and does not care
 * which of the two they happen to be.
 */
export function applyPlanContents(): void {
  showPlanProjections();
  applyViewportVisibility();
  renderPlanFilter();
  renderOutliner();
  // The plan arrives after a query that opened this context. Its overlays are
  // new, so the projected results are marked again, the footprint of the
  // search region can now be placed on the sheet, and the frame can include
  // what the sheets draw.
  highlightFilterResults();
  showFilterPreview();
  frameFilter();
}

/**
 * Draws what the sheets of the page show.
 *
 * A query filter decides while it is active, as it decides for occurrences.
 * Without it, the plan filter's roles decide. The plan loads after the
 * context opens, so a filter from the evaluation mode is often already there
 * when the projections arrive, and drawing them by role alone put every picture
 * and damage of the page back over the result.
 */
export function showPlanProjections(): void {
  const shown = viewer.queryFilter?.projectedEntityIds;
  parts.viewport.showProjectedSpaces(
    viewer.planContents.flatMap((content) =>
      [...content.matrices]
        .filter(([entityId]) =>
          shown
            ? shown.has(entityId)
            : viewer.planFilterRoles.has(roleOf(entityId)),
        )
        .map(([entityId, matrixLiteral]) => ({
          entityId,
          sheetEntityId: content.sheet.sheetEntityId,
          matrixLiteral,
        })),
    ),
  );
  // The overlays were just rebuilt, taking the highlight with them.
  if (viewer.selectedProjectedEntityId) {
    parts.viewport.selectProjectedEntityId(viewer.selectedProjectedEntityId);
  }
}

/**
 * The occurrences the filter leaves visible in the current context.
 *
 * A document draws only its sheets as occurrences — everything else on the
 * page, asserted or derived, is a projection — so the sheets are what stays
 * and the filter reaches the rest through `showProjectedSpaces`. An asset
 * context has no sheets and no projections: its bodies *are* its occurrences,
 * so there the filter has to govern them directly, which is what lets one
 * control mean the same thing in both views.
 */
export function visibleOccurrenceIds(): Set<string> {
  if (viewer.context.kind !== "document") {
    return assetViewOccurrenceIds({
      ...versionInput(),
      roles: viewer.planFilterRoles,
      latestOnly: viewer.assetView.latestOnly,
    });
  }
  const sheetEntityIds = new Set(
    planSheets(viewer.dataset, viewer.context).map(
      (sheet) => sheet.sheetEntityId,
    ),
  );
  return new Set(
    viewer.context.occurrences
      .filter((occurrence) => sheetEntityIds.has(occurrence.entityId))
      .map((occurrence) => occurrence.id),
  );
}

export function roleOf(entityId: string): EntityRole {
  return viewer.dataset.roles.get(entityId) ?? "unclassified";
}

/**
 * The storey spaces that a floor plan states with `spot:represents`: the
 * plan and the storey volume represent the same storey.
 */
function assertedStoreysOf(entityId: string): string[] {
  return objectValues(viewer.store.quads, entityId, SPOT_REPRESENTS).flatMap(
    (referent) =>
      (viewer.dataset.spacesByReferent.get(referent) ?? []).filter(
        (spaceId) => spaceId !== entityId && roleOf(spaceId) === "storey",
      ),
  );
}

/**
 * Finds the storeys of the floor plans in the Asset Space, once per graph.
 * An asserted storey is used as it is. The other plans ask SPOT-Q which
 * storeys they cut. If the query fails, these plans have no storey and form
 * one group, so the view still shows a latest plan.
 */
async function loadPlanStoreys(): Promise<void> {
  const plans = [
    ...new Set(
      viewer.context.occurrences
        .map((occurrence) => occurrence.entityId)
        .filter(
          (entityId) =>
            roleOf(entityId) === "floorplan" && !storeysOfPlans.has(entityId),
        ),
    ),
  ];
  const unasserted: string[] = [];
  for (const entityId of plans) {
    const asserted = assertedStoreysOf(entityId);
    if (asserted.length > 0) storeysOfPlans.set(entityId, asserted);
    else unasserted.push(entityId);
  }
  if (unasserted.length === 0) return;
  viewer.storeyRequest?.abort();
  const request = new AbortController();
  viewer.storeyRequest = request;
  let cut = new Map<string, Set<string>>();
  try {
    cut = await spatialQueryClient.storeysCutBy(unasserted, request.signal);
  } catch (error) {
    if (request.signal.aborted) return;
    console.error("Failed to find the storeys of the floor plans:", error);
  }
  if (viewer.storeyRequest !== request) return;
  viewer.storeyRequest = undefined;
  for (const entityId of unasserted) {
    storeysOfPlans.set(entityId, [...(cut.get(entityId) ?? [])]);
  }
  if (viewer.context.kind === "document") return;
  applyViewportVisibility();
  renderPlanFilter();
  renderOutliner();
}
