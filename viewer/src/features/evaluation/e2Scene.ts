import { withTime } from "#shared/evaluation/index.js";
import type { BindingRow } from "../../lib/sparql/index.js";
import { normalizeScene } from "@spot-demonstrator/spatial-core";
import {
  datasetVerification,
  sameAsReport,
  scenarioRecord,
  snapshotOf,
  stepAt,
} from "../../domain/e2Fixtures.js";
import type { EntityRole } from "../../domain/entityRoles.js";
import { evaluationScene } from "../../domain/evaluationResult.js";
import { parseSnapshot } from "../../domain/rdfDataset.js";
import type { EvaluationQuery } from "../../domain/scenarioManifest.js";
import type { ContextGroup, SpatialContext } from "../../domain/types.js";
import { reactivateContext, showAssertedState } from "../viewer/modes.js";
import {
  activateContext,
  roleOf,
  visibleOccurrenceIds,
} from "../plans/planContents.js";
import { activateGroup } from "../projects/projects.js";
import { datasetAtScene } from "../history/provenanceMode.js";
import { currentOccurrence } from "../selection/inspector.js";
import { parts, viewer } from "../viewer/state.js";
import {
  applyQueryFilter,
  clearQueryFilter,
} from "../spatial-query/queryFilter.js";
import {
  evaluationLookup,
  failEvaluation,
  frameFilter,
} from "./evaluationMode.js";

/** The IFC models that E2 has shown, so that it can hide them again. */
export const e2ModelEntityIds = new Set<string>();

/**
 * The context that shows the most of the E2 resources in the snapshot. On a
 * tie, an asset context wins, so that a resource is seen in the building as
 * soon as it has a place there. Then the current context wins.
 */
function e2ContextFor(
  entityIds: ReadonlySet<string>,
): { group: ContextGroup; context: SpatialContext } | undefined {
  let best: { group: ContextGroup; context: SpatialContext } | undefined;
  let bestScore = [0, 0, 0];
  for (const item of viewer.dataset.groups) {
    for (const candidate of item.contexts) {
      const score = [
        new Set(
          candidate.occurrences
            .map((occurrence) => occurrence.entityId)
            .filter((entityId) => entityIds.has(entityId)),
        ).size,
        candidate.kind === "asset" ? 1 : 0,
        candidate.rootEntityId === viewer.context?.rootEntityId ? 1 : 0,
      ];
      const better = score.findIndex(
        (value, index) => value !== bestScore[index]!,
      );
      if (score[0]! > 0 && better >= 0 && score[better]! > bestScore[better]!) {
        best = { group: item, context: candidate };
        bestScore = score;
      }
    }
  }
  return best;
}

/**
 * Shows the answer of an E2 query.
 *
 * The scene shows the expected snapshot of the step that `?t` names: the
 * domain state that `npm run eval:e2` built for this step from the update
 * files of the scenario, without provenance. Only the
 * resources of the rows stay visible. A marked row, for example a span with
 * SPOT-SG, gets the result highlight. The verdicts come from the report. The
 * rows on screen are compared with the rows of the report, with the
 * comparison of the runner.
 */
export async function showE2Result(
  query: EvaluationQuery,
  text: string,
  main: { rows: BindingRow[]; variables: string[] },
  elapsedMs: number,
  request: AbortController,
): Promise<void> {
  const folder = query.steps!;
  const record = scenarioRecord(folder);
  const verification = datasetVerification(folder);
  const step = record ? stepAt(record, text) : undefined;
  const checks: Array<{ ok: boolean; text: string }> = [];
  const notes: string[] = [];
  if (!record || !verification) {
    notes.push("Run npm run eval:e2 to write the steps and the report.");
  }
  if (verification) {
    const passed = verification.steps.filter((item) => item.passed).length;
    checks.push({
      ok: verification.passed,
      text: `${verification.title}: ${verification.passed ? "pass" : "fail"} in npm run eval:e2, ${passed} of ${verification.steps.length} steps.`,
    });
  }
  const stepResult = step
    ? verification?.steps.find((item) => item.step === step.id)
    : undefined;
  if (step && stepResult) {
    checks.push({
      ok: stepResult.passed,
      text: stepResult.passed
        ? `Step ${step.id}: the result equals the expected state of the step.`
        : `Step ${step.id}: the result differs from the expected state of the step. evaluation/e2/report.md lists the differences.`,
    });
    let unchanged = false;
    try {
      unchanged =
        step.timestamp !== undefined &&
        withTime(query.text, step.timestamp).trim() === text.trim();
    } catch {
      unchanged = false;
    }
    if (unchanged) {
      const same = sameAsReport(main.rows, stepResult);
      checks.push({
        ok: same,
        text: same
          ? "The rows equal the rows of the report."
          : "The rows differ from the rows of the report. Run npm run eval:e2 again.",
      });
    } else {
      notes.push(
        "The query is not the repository file at the time of a step, so the rows are not compared with the report.",
      );
    }
  }

  if (step) {
    let snapshot: string;
    try {
      snapshot = await snapshotOf(folder, step);
    } catch (error) {
      failEvaluation(error instanceof Error ? error.message : String(error));
      return;
    }
    if (viewer.evaluationRequest !== request || viewer.mode !== "evaluation")
      return;
    showE2Snapshot(snapshot, main.rows, query, step.label);
    notes.push(
      `The scene shows the expected state after step ${step.id}, “${step.label}”, from evaluation/e2/fixtures.`,
    );
    if (query.markVariable) {
      notes.push(
        `The highlight follows the rows of the query: a row with ?${query.markVariable} “${query.markValue}” gets it. If the query is wrong, the highlight is wrong too.`,
      );
    }
  } else {
    showAssertedState();
    notes.push(
      "?t is before the first step. The scene shows the current graph.",
    );
  }

  const lookup = evaluationLookup();
  parts.evaluationPanel.showResult({
    main: {
      rows: main.rows,
      variables: main.variables,
      query: text,
      entitiesOfRow: (row) =>
        evaluationScene([row], query, lookup).resultEntityIds,
    },
    elapsedMs,
    checks,
    notes,
  });
}

/** The BOT roles that the E2 scene keeps beside the resources of the rows. */
const E2_CONTEXT_ROLES: ReadonlySet<EntityRole> = new Set(["storey", "space"]);

/**
 * Draws the snapshot of a step with the resources of the rows, and the
 * storeys and rooms as context.
 */
function showE2Snapshot(
  snapshot: string,
  rows: readonly BindingRow[],
  query: EvaluationQuery,
  label: string,
): void {
  clearQueryFilter();
  const first = !viewer.e2SnapshotShown;
  viewer.dataset = datasetAtScene(normalizeScene(parseSnapshot(snapshot)));
  viewer.e2SnapshotShown = true;

  const lookup = evaluationLookup();
  const roots = new Set(
    viewer.dataset.groups.flatMap((item) =>
      item.contexts.map((candidate) => candidate.rootEntityId),
    ),
  );
  const entitiesOf = (selected: readonly BindingRow[]) => {
    const scene = evaluationScene(selected, query, lookup);
    return [...scene.resultEntityIds, ...scene.scopeEntityIds].filter(
      (entityId) => !roots.has(entityId),
    );
  };
  const marked = query.markVariable
    ? rows.filter(
        (row) => row.get(query.markVariable!)?.value === query.markValue,
      )
    : rows;
  const markedIds = new Set(entitiesOf(marked));
  const focusIds = new Set([...entitiesOf(rows), ...markedIds]);

  const target = e2ContextFor(focusIds);
  if (target) {
    if (target.group.id !== viewer.group.id) activateGroup(target.group, true);
    if (target.context.rootEntityId !== viewer.context.rootEntityId)
      activateContext(target.context, true);
    else reactivateContext();
  } else {
    reactivateContext();
  }

  // The IFC models stay beside the resources, so that a reader sees where
  // the resources are, for example the spans in the bridge.
  const modelOccurrenceIds = query.showModel
    ? viewer.context.occurrences
        .filter((occurrence) => parts.viewport.hasModel(occurrence.id))
        .map((occurrence) => occurrence.id)
    : [];
  for (const occurrenceId of modelOccurrenceIds) {
    const entityId = currentOccurrence(occurrenceId)?.entityId;
    if (!entityId || parts.viewport.isModelVisible(occurrenceId)) continue;
    e2ModelEntityIds.add(entityId);
    parts.viewport
      .setModelVisible(occurrenceId, true)
      .catch((error: unknown) => {
        console.warn(`The IFC model of ${entityId} could not be shown:`, error);
      });
  }

  const occurrencesOf = (ids: ReadonlySet<string>) =>
    viewer.context.occurrences
      .filter((occurrence) => ids.has(occurrence.entityId))
      .map((occurrence) => occurrence.id);
  const located = new Set(
    viewer.context.occurrences.map((item) => item.entityId),
  );
  const others = new Set([...focusIds].filter((id) => !markedIds.has(id)));
  // The storeys and rooms stay as context, so that a reader sees in which
  // room and on which storey a resource is at the step.
  const buildingOccurrenceIds = viewer.context.occurrences
    .filter(
      (occurrence) =>
        E2_CONTEXT_ROLES.has(roleOf(occurrence.entityId)) &&
        !focusIds.has(occurrence.entityId),
    )
    .map((occurrence) => occurrence.id);
  viewer.queryFilter = {
    summary: `E2 · ${label}`,
    // The camera frames the resources once. Later steps keep the view, so
    // that a resource that moves is seen to move.
    ...(first
      ? {
          fitView: {
            occurrenceIds: [...occurrencesOf(focusIds), ...modelOccurrenceIds],
            projectedEntityIds: [...focusIds],
          },
        }
      : {}),
    resultOccurrenceIds: occurrencesOf(markedIds),
    // A plan draws a resource without an occurrence as a projection.
    resultEntityIds: [...markedIds].filter((id) => !located.has(id)),
    contextOccurrenceIds: [
      ...occurrencesOf(others),
      ...modelOccurrenceIds,
      ...buildingOccurrenceIds,
      // A document shows its content on its sheets, so the sheets stay.
      ...(viewer.context.kind === "document" ? visibleOccurrenceIds() : []),
    ],
    projectedEntityIds: focusIds,
    distinctResults: true,
    restoreRoles: new Set(viewer.planFilterRoles),
    restoreVisibleOccurrenceIds: visibleOccurrenceIds(),
  };
  viewer.selectedResultEntityId = undefined;
  applyQueryFilter();
  if (first) frameFilter();
}
