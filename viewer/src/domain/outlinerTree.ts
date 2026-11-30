import type { SpatialOccurrence } from "@spot-demonstrator/spatial-core";

export interface OutlinerEntry {
  occurrence: SpatialOccurrence;
  depth: number;
  hasChildren: boolean;
}

/**
 * Every ancestor occurrence id of `occurrenceId`, so a visibility filter can
 * keep a hidden row on screen when one of its descendants is revealed — the
 * tree must stay connected, not show orphaned leaves.
 */
function ancestorIds(
  occurrenceId: string,
  parentIdByOccurrenceId: Map<string, string | undefined>,
): string[] {
  const ancestors: string[] = [];
  let currentId = parentIdByOccurrenceId.get(occurrenceId);
  while (currentId) {
    ancestors.push(currentId);
    currentId = parentIdByOccurrenceId.get(currentId);
  }
  return ancestors;
}

export function visibleOutlinerEntries(
  occurrences: SpatialOccurrence[],
  collapsedOccurrenceIds: ReadonlySet<string>,
  /** Occurrence rows to include; `undefined` includes every occurrence. */
  visibleOccurrenceIds?: ReadonlySet<string>,
): OutlinerEntry[] {
  const childrenByParentId = new Map<string | undefined, SpatialOccurrence[]>();
  for (const occurrence of occurrences) {
    const siblings =
      childrenByParentId.get(occurrence.parentOccurrenceId) ?? [];
    siblings.push(occurrence);
    childrenByParentId.set(occurrence.parentOccurrenceId, siblings);
  }

  let includedIds: ReadonlySet<string> | undefined = visibleOccurrenceIds;
  if (visibleOccurrenceIds) {
    const parentIdByOccurrenceId = new Map(
      occurrences.map((occurrence) => [
        occurrence.id,
        occurrence.parentOccurrenceId,
      ]),
    );
    const withAncestors = new Set(visibleOccurrenceIds);
    for (const occurrenceId of visibleOccurrenceIds) {
      for (const ancestorId of ancestorIds(
        occurrenceId,
        parentIdByOccurrenceId,
      )) {
        withAncestors.add(ancestorId);
      }
    }
    includedIds = withAncestors;
  }

  const entries: OutlinerEntry[] = [];
  const appendChildren = (
    parentOccurrenceId: string | undefined,
    depth: number,
  ) => {
    for (const occurrence of childrenByParentId.get(parentOccurrenceId) ?? []) {
      if (includedIds && !includedIds.has(occurrence.id)) continue;
      const hasChildren = childrenByParentId.has(occurrence.id);
      entries.push({ occurrence, depth, hasChildren });
      if (hasChildren && !collapsedOccurrenceIds.has(occurrence.id)) {
        appendChildren(occurrence.id, depth + 1);
      }
    }
  };

  appendChildren(undefined, 1);
  return entries;
}

/**
 * The occurrences a set of hidden rows takes off screen: each hidden row and
 * every occurrence below it. A storey that is switched off takes its rooms
 * with it, so the scene never shows a space whose container is hidden.
 */
export function hiddenWithDescendants(
  occurrences: SpatialOccurrence[],
  hiddenOccurrenceIds: ReadonlySet<string>,
): Set<string> {
  const hidden = new Set<string>();
  if (hiddenOccurrenceIds.size === 0) return hidden;
  const parentIdByOccurrenceId = new Map(
    occurrences.map((occurrence) => [
      occurrence.id,
      occurrence.parentOccurrenceId,
    ]),
  );
  for (const occurrence of occurrences) {
    if (
      hiddenOccurrenceIds.has(occurrence.id) ||
      ancestorIds(occurrence.id, parentIdByOccurrenceId).some((ancestorId) =>
        hiddenOccurrenceIds.has(ancestorId),
      )
    ) {
      hidden.add(occurrence.id);
    }
  }
  return hidden;
}
