import {
  type BindingRow,
  resultVariables,
  rowsFromJson,
  selectedVariables,
  withServiceEndpoint,
} from "../../lib/sparql/index.js";
import { endpoints } from "../../api/endpoints.js";
import type {
  EvaluationSelection,
  ResultTableView,
} from "../../components/evaluation/evaluationPanel.js";
import {
  compareResults,
  type EvaluationScene,
  evaluationScene,
  excludedEntityIds,
  type SceneLookup,
} from "../../domain/evaluationResult.js";
import type {
  EvaluationQuery,
  EvaluationScenario,
} from "../../domain/scenarioManifest.js";
import type { ContextGroup, SpatialContext } from "../../domain/types.js";
import { valuesBindings, withValuesOf } from "../../domain/valuesTransfer.js";
import { locateOccurrence } from "../../domain/viewpointActions.js";
import { showAssertedState } from "../viewer/modes.js";
import {
  activateContext,
  visibleOccurrenceIds,
} from "../plans/planContents.js";
import { activateGroup, switchProject } from "../projects/projects.js";
import {
  currentOccurrence,
  selectOccurrence,
  selectProjectedEntity,
} from "../selection/inspector.js";
import { evaluationQueryClient } from "../viewer/clients.js";
import { status } from "../viewer/layout.js";
import { parts, viewer } from "../viewer/state.js";
import {
  applyQueryFilter,
  clearQueryFilter,
} from "../spatial-query/queryFilter.js";
import { e2ModelEntityIds, showE2Result } from "./e2Scene.js";
import { loadScenarios } from "./scenarioFiles.js";

/**
 * The aside of the evaluation mode. It is in the DOM in every mode, and the
 * class `evaluation-mode` on the workspace shows it, so a draft query stays
 * when the user leaves the mode and comes back.
 */
export const evaluationScenarios: EvaluationScenario[] = loadScenarios();

/**
 * Shows or hides the IFC models of the context. The models that this shows
 * are hidden again when the user leaves the evaluation mode.
 */
export function setEvaluationModelsVisible(visible: boolean): void {
  for (const occurrence of viewer.context.occurrences) {
    if (!parts.viewport.hasModel(occurrence.id)) continue;
    if (visible) e2ModelEntityIds.add(occurrence.entityId);
    parts.viewport
      .setModelVisible(occurrence.id, visible)
      .catch((error: unknown) => {
        console.warn(
          `The IFC model of ${occurrence.entityId} could not be shown:`,
          error,
        );
      });
  }
}

/** Selects a space of an evaluation result in the scene. */
export function showEvaluationEntity(entityId: string): void {
  const occurrenceId = locateOccurrence(viewer.context, entityId);
  if (occurrenceId) selectOccurrence(occurrenceId);
  else selectProjectedEntity(entityId);
}

/** The spaces of the loaded dataset, for the rows of an evaluation query. */
export function evaluationLookup(): SceneLookup {
  return {
    isEntity: (iri) => viewer.assertedDataset.scene.entities.has(iri),
    spacesOf: (iri) => viewer.assertedDataset.spacesByReferent.get(iri) ?? [],
  };
}

/**
 * The context that shows the result of an evaluation query best.
 *
 * A query that names a context root opens that context. Otherwise the asset
 * context that contains the most of the origin and the results opens, and the
 * current context wins a tie, so that a query of the user does not move the
 * view without a reason.
 */
function evaluationContextFor(
  scene: EvaluationScene,
): { group: ContextGroup; context: SpatialContext } | undefined {
  const all = viewer.assertedDataset.groups.flatMap((item) =>
    item.contexts.map((candidate) => ({ group: item, context: candidate })),
  );
  if (scene.contextRootId) {
    return all.find(
      (item) => item.context.rootEntityId === scene.contextRootId,
    );
  }
  const wanted = new Set([...scene.originEntityIds, ...scene.resultEntityIds]);
  if (wanted.size === 0) return undefined;
  const score = (candidate: SpatialContext): number =>
    new Set(
      candidate.occurrences
        .map((occurrence) => occurrence.entityId)
        .filter((entityId) => wanted.has(entityId)),
    ).size;
  let best: { group: ContextGroup; context: SpatialContext } | undefined;
  let bestScore = 0;
  for (const item of all) {
    const value = score(item.context);
    const isCurrent = item.context.rootEntityId === viewer.context.rootEntityId;
    if (
      value > bestScore ||
      (value === bestScore &&
        value > 0 &&
        isCurrent &&
        viewer.context.kind === "asset")
    ) {
      best = item;
      bestScore = value;
    }
  }
  return best;
}

/** Runs a query of the evaluation mode and returns its rows in order. */
export async function evaluationRows(
  text: string,
  signal: AbortSignal,
): Promise<{ rows: BindingRow[]; variables: string[] } | boolean> {
  const answer = await evaluationQueryClient.run(
    withServiceEndpoint(text, endpoints.spotQService),
    signal,
  );
  if (answer.kind === "boolean") return answer.value;
  const rows = rowsFromJson(answer.result);
  return {
    rows,
    // The order of the SELECT clause. The gateway lists head.vars in its own
    // order, which shuffled the columns of the table.
    variables: resultVariables(rows, [
      ...selectedVariables(text),
      ...(answer.result.head?.vars ?? []),
    ]),
  };
}

/**
 * Shows why a run failed. The scene must not keep the answer to another
 * query, so the filter goes too.
 */
export function failEvaluation(message: string): void {
  clearQueryFilter();
  parts.evaluationPanel.showError(message);
}

/**
 * Runs the query of the aside, and the queries that the manifest relates to
 * it, then shows the result in the scene and in the table.
 *
 * A scenario names its project. If the gateway serves another project, the
 * viewer asks first, because the switch changes the dataset for every client
 * of the gateway.
 */
export async function runEvaluation(
  selection: EvaluationSelection,
  text: string,
): Promise<void> {
  const { scenario, query } = selection;
  // In E2, each dataset is a query with a project of its own.
  const project = query?.project ?? scenario?.project;
  if (
    scenario &&
    project &&
    viewer.loadedProject &&
    project !== viewer.loadedProject
  ) {
    const switchNow = window.confirm(
      `${scenario.identifier} uses the project ${project}. The graph gateway serves ${viewer.loadedProject}.\n\nSwitch the gateway to ${project}? The switch changes the dataset for every client of the gateway.`,
    );
    if (!switchNow) {
      failEvaluation(
        `${scenario.identifier} needs the project ${project}. The gateway serves ${viewer.loadedProject}.`,
      );
      return;
    }
    parts.evaluationPanel.setBusy(`Loading ${project}…`);
    await switchProject(project);
    if (viewer.loadedProject !== project) {
      failEvaluation(
        `The gateway did not switch to ${project}. ${status.textContent ?? ""}`,
      );
      return;
    }
  }

  viewer.evaluationRequest?.abort();
  const request = new AbortController();
  viewer.evaluationRequest = request;
  parts.evaluationPanel.setBusy("Running…");
  const startedAt = performance.now();
  // The related queries ask about the same parameters as the query on screen.
  const related = (other: EvaluationQuery | undefined) =>
    other ? withValuesOf(text, other.text) : undefined;
  const candidatesText = related(query?.candidates);
  const sameText = related(query?.sameResultsAs);
  let main: Awaited<ReturnType<typeof evaluationRows>>;
  let candidates: Awaited<ReturnType<typeof evaluationRows>> | undefined;
  let same: Awaited<ReturnType<typeof evaluationRows>> | undefined;
  try {
    [main, candidates, same] = await Promise.all([
      evaluationRows(text, request.signal),
      candidatesText
        ? evaluationRows(candidatesText, request.signal)
        : undefined,
      sameText ? evaluationRows(sameText, request.signal) : undefined,
    ]);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return;
    if (viewer.evaluationRequest !== request) return;
    failEvaluation(error instanceof Error ? error.message : String(error));
    return;
  }
  if (viewer.evaluationRequest !== request || viewer.mode !== "evaluation")
    return;
  const elapsedMs = performance.now() - startedAt;
  if (typeof main === "boolean") {
    clearQueryFilter();
    parts.evaluationPanel.showBoolean(main, elapsedMs);
    return;
  }

  if (query?.steps) {
    await showE2Result(query, text, main, elapsedMs, request);
    return;
  }
  showAssertedState();

  const lookup = evaluationLookup();
  // A scenario keeps its parameters, such as the damage and the radius, in its
  // VALUES row, and its result rows need not repeat them.
  const parameters = query ? valuesBindings(text) : new Map();
  const sceneRows = (main.rows.length > 0 ? main.rows : [new Map()]).map(
    (row) => new Map([...parameters, ...row]),
  );
  const scene = evaluationScene(sceneRows, query, lookup);
  const notes: string[] = [];

  let excluded: (ResultTableView & { from: string }) | undefined;
  let excludedIds: string[] = [];
  if (query?.candidates && candidates && typeof candidates !== "boolean") {
    const candidateQuery = query.candidates;
    const candidateScene = evaluationScene(
      candidates.rows,
      candidateQuery,
      lookup,
    );
    excludedIds = excludedEntityIds(
      scene.resultEntityIds,
      candidateScene.resultEntityIds,
    );
    const excludedSet = new Set(excludedIds);
    const rowsOf = (row: BindingRow) =>
      evaluationScene([row], candidateQuery, lookup).resultEntityIds;
    excluded = {
      title: "Excluded candidates",
      from: candidateQuery.title,
      rows: candidates.rows.filter((row) =>
        rowsOf(row).some((id) => excludedSet.has(id)),
      ),
      variables: candidates.variables,
      query: candidatesText ?? "",
      entitiesOfRow: rowsOf,
    };
  }

  const comparison =
    query?.sameResultsAs && same && typeof same !== "boolean"
      ? {
          title: query.sameResultsAs.title,
          ...compareResults(
            scene.resultEntityIds,
            evaluationScene(same.rows, query.sameResultsAs, lookup)
              .resultEntityIds,
          ),
        }
      : undefined;

  showEvaluationScene(
    scene,
    excludedIds,
    scenario
      ? `${scenario.identifier} · ${query?.title ?? ""}`
      : "Custom query",
    notes,
  );

  parts.evaluationPanel.showResult({
    main: {
      rows: main.rows,
      variables: main.variables,
      query: text,
      entitiesOfRow: (row) =>
        evaluationScene([row], query, lookup).resultEntityIds,
    },
    elapsedMs,
    ...(excluded ? { excluded } : {}),
    ...(comparison ? { comparison } : {}),
    notes,
  });
}

/**
 * Puts the result of an evaluation query over the scene, as the filter of a
 * spatial query does: the origin, the scope, the results with a highlight,
 * and the excluded candidates without one.
 *
 * The radius is drawn only in an asset context. The query states it in the
 * unit of the AssetSpace, and a sheet has another unit.
 */
export function showEvaluationScene(
  scene: EvaluationScene,
  excludedIds: readonly string[],
  summary: string,
  notes: string[],
): void {
  const target = evaluationContextFor(scene);
  if (target && target.context.rootEntityId !== viewer.context.rootEntityId) {
    if (target.group.id !== viewer.group.id) activateGroup(target.group, true);
    if (target.context !== viewer.context)
      activateContext(target.context, true);
  }
  // A context switch has dropped the previous filter already. In the same
  // context, the visibility from before the previous query comes back first.
  clearQueryFilter();

  const occurrenceOf = (entityId: string) =>
    locateOccurrence(viewer.context, entityId);
  const occurrencesOf = (entityIds: readonly string[]) =>
    entityIds.flatMap((entityId) => {
      const occurrenceId = occurrenceOf(entityId);
      return occurrenceId ? [occurrenceId] : [];
    });
  const resultOccurrenceIds = occurrencesOf(scene.resultEntityIds);
  const missing = scene.resultEntityIds.filter((id) => !occurrenceOf(id));
  const originEntityId = scene.originEntityIds[0];
  const originOccurrenceId = originEntityId
    ? occurrenceOf(originEntityId)
    : undefined;
  const originOccurrence = originOccurrenceId
    ? currentOccurrence(originOccurrenceId)
    : undefined;

  // spot-q:nearby measures the gap between the box of the origin and the box
  // of a candidate, so the region it searches is the box of the origin, grown
  // by the radius.
  const buffer =
    scene.radius !== undefined &&
    viewer.context.kind === "asset" &&
    originOccurrence?.worldAabb
      ? { aabb: originOccurrence.worldAabb, distance: scene.radius }
      : undefined;
  // On a plan, the region is drawn as its footprint, seen from above. The
  // plan has no metres, so the region comes from the AssetSpace of the group,
  // and the sheet maps it onto the page.
  const assetOrigin =
    scene.radius !== undefined &&
    viewer.context.kind === "document" &&
    originEntityId
      ? viewer.group.contexts
          .find((candidate) => candidate.kind === "asset")
          ?.occurrences.find(
            (occurrence) => occurrence.entityId === originEntityId,
          )
      : undefined;
  const sheetBuffer =
    assetOrigin?.worldAabb && originEntityId && scene.radius !== undefined
      ? {
          entityId: originEntityId,
          entityToAsset: assetOrigin.worldMatrix,
          aabb: assetOrigin.worldAabb,
          distance: scene.radius,
        }
      : undefined;
  if (scene.radius !== undefined && !buffer && !sheetBuffer) {
    notes.push(
      "The origin is not in this context, so the radius is not drawn.",
    );
  }
  if (sheetBuffer) {
    notes.push(
      "The plan shows the search region from above. A picture inside this outline can still be farther away in height.",
    );
  }
  // A plan draws the results that it has no occurrence for as projections.
  if (missing.length > 0 && viewer.context.kind === "asset") {
    notes.push(
      `${missing.length} of ${scene.resultEntityIds.length} results have no occurrence in “${viewer.context.label}”. The table lists them.`,
    );
  }

  viewer.queryFilter = {
    summary,
    preview: {
      ...(originOccurrenceId ? { originOccurrenceId } : {}),
      ...(buffer ? { buffer } : {}),
      ...(sheetBuffer ? { sheetBuffer } : {}),
    },
    fitView: {
      occurrenceIds: [
        ...(originOccurrenceId ? [originOccurrenceId] : []),
        ...resultOccurrenceIds,
        ...occurrencesOf(excludedIds),
        // Without an origin, the scope is what the results are seen in, for
        // example the room of a damage. With one, the origin frames them.
        ...(originEntityId ? [] : occurrencesOf(scene.scopeEntityIds)),
      ],
      projectedEntityIds: [
        ...scene.originEntityIds,
        ...scene.resultEntityIds,
        ...excludedIds,
      ],
    },
    ...(originOccurrenceId ? { originOccurrenceId } : {}),
    resultOccurrenceIds,
    resultEntityIds: missing,
    contextOccurrenceIds: [
      ...occurrencesOf([...scene.scopeEntityIds, ...excludedIds]),
      // A document shows its content on its sheets, so the sheets stay.
      ...(viewer.context.kind === "document" ? visibleOccurrenceIds() : []),
    ],
    projectedEntityIds: new Set([
      ...scene.originEntityIds,
      ...scene.scopeEntityIds,
      ...scene.resultEntityIds,
      ...excludedIds,
    ]),
    distinctResults: true,
    restoreRoles: new Set(viewer.planFilterRoles),
    restoreVisibleOccurrenceIds: visibleOccurrenceIds(),
  };
  viewer.selectedResultEntityId = undefined;
  applyQueryFilter();
  frameFilter();
}

/**
 * Frames the camera on what the filter names, and on its search region. Only a
 * filter that asks for it moves the camera, so a spatial query from the menu
 * keeps the view.
 */
export function frameFilter(): void {
  if (!viewer.queryFilter?.fitView) return;
  parts.viewport.frameResults({
    ...viewer.queryFilter.fitView,
    includePreview: true,
  });
}
