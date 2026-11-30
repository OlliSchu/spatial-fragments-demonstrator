import {
  SPOT_HORIZONTAL_AREA_SPACE,
  SPOT_VERTICAL_AREA_SPACE,
} from "./vocabulary.js";
import type { SpatialDataset } from "./types.js";

/**
 * How a plan sheet decides what belongs on it.
 *
 * A floor plan is a horizontal cut through one storey: what belongs on it is
 * whatever that storey contains. A section is a vertical cut through the
 * building: it crosses storeys, so there is no storey step — what belongs on
 * it is whatever the cutting plane itself meets.
 */
export type PlanScopeKind = "storey" | "section";

export interface PlanScope {
  /** The sheet whose frame the results are drawn in. */
  sheetEntityId: string;
  kind: PlanScopeKind;
}

export interface PlanSheetContent {
  sheet: PlanScope;
  /**
   * The spaces this sheet shows, each with the column-major matrix that maps
   * it into the sheet's own frame. Keyed by entity id.
   */
  matrices: Map<string, string>;
}

/**
 * The occurrences a role filter leaves visible where occurrences are the
 * content — an asset context, which has no sheets to project onto.
 *
 * A document is the other case and is not this function's business: there the
 * only occurrences are the sheets themselves, and the filter reaches what is
 * on them through the projections instead.
 */
export function occurrencesMatchingRoles<Role>(
  occurrences: ReadonlyArray<{ id: string; entityId: string }>,
  roleOf: (entityId: string) => Role,
  allowedRoles: ReadonlySet<Role>,
): Set<string> {
  return new Set(
    occurrences
      .filter((occurrence) => allowedRoles.has(roleOf(occurrence.entityId)))
      .map((occurrence) => occurrence.id),
  );
}

export function planScopeKind(
  dataset: SpatialDataset,
  entityId: string,
): PlanScopeKind | undefined {
  const types = dataset.scene.entities.get(entityId)?.types ?? [];
  if (types.includes(SPOT_HORIZONTAL_AREA_SPACE)) return "storey";
  if (types.includes(SPOT_VERTICAL_AREA_SPACE)) return "section";
  return undefined;
}

/**
 * Every sheet of a document context: the direct appearances of the page that
 * are area spaces. These are the entities that carry content, and each one
 * scopes its own content independently.
 */
export function planSheets(
  dataset: SpatialDataset,
  context: {
    kind: string;
    occurrences: Array<{ entityId: string; parentOccurrenceId?: string }>;
  },
): PlanScope[] {
  if (context.kind !== "document") return [];
  const seen = new Set<string>();
  const sheets: PlanScope[] = [];
  for (const occurrence of context.occurrences) {
    if (occurrence.parentOccurrenceId !== undefined) continue;
    if (seen.has(occurrence.entityId)) continue;
    const kind = planScopeKind(dataset, occurrence.entityId);
    if (!kind) continue;
    seen.add(occurrence.entityId);
    sheets.push({ sheetEntityId: occurrence.entityId, kind });
  }
  return sheets;
}
