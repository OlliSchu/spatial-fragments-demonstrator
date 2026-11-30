import type { EntityRole } from "./entityRoles.js";

/**
 * What kind of thing the pointer found, ordered by how specific it is.
 *
 * The scene is mostly overlapping boxes, so depth alone cannot decide what a
 * user meant: a room's near face is always in front of the picture hanging on
 * its far wall, and the asset box is in front of everything. The class of the
 * candidate is therefore the first thing that ranks it, and distance only
 * separates candidates of the same class.
 */
export type CandidateClass =
  | "marker"
  | "document"
  | "component"
  | "space"
  | "storey"
  | "referencePlane"
  | "container";

/**
 * Lower sorts first. The order of §2's ranking list, as numbers, so the
 * comparator can subtract them.
 */
const CLASS_RANK: Record<CandidateClass, number> = {
  marker: 0,
  document: 1,
  component: 2,
  space: 3,
  storey: 4,
  referencePlane: 5,
  container: 6,
};

export interface HoverCandidate {
  /** The occurrence in the active context, when the graph asserts one here. */
  occurrenceId?: string;
  /** Set instead when the candidate is a space projected onto a sheet. */
  projectedEntityId?: string;
  entityId: string;
  label: string;
  role: EntityRole;
  candidateClass: CandidateClass;
  /** Distance along the picking ray, in world units. */
  rayDistance: number;
  /**
   * Pixels between the pointer and the candidate's drawn position.
   *
   * Only a marker sets it: a marker is hit through a screen-space radius, so
   * two markers under one pointer are separated by which is nearer the cursor
   * rather than by which is nearer the camera. A body is hit on its surface,
   * where the pointer is over it by definition.
   */
  screenDistance?: number;
  /** Volume of the world-space bounding box, or 0 for a marker. */
  volume: number;
  /** True when the candidate is the active storey or its descendant. */
  inActiveContext?: boolean;
}

/**
 * A stable identity for a candidate across recomputations.
 *
 * The cycle cursor is kept as a key rather than an index, so a hover that
 * recomputes while the pointer jitters does not silently move the highlight
 * to a different thing under the same index.
 */
export function candidateKey(candidate: HoverCandidate): string {
  return (
    candidate.occurrenceId ?? candidate.projectedEntityId ?? candidate.entityId
  );
}

/**
 * Orders the things under the pointer so the most likely target is first.
 *
 * Class first, because that is what stops a storey box from permanently
 * masking the picture inside it (§2, §19.5). Within a class the tie-breakers
 * run from most to least specific: a candidate in the active storey beats one
 * outside it, a marker nearer the cursor beats one further from it, a smaller
 * body beats the box enclosing it, and only then does depth decide. The final
 * key comparison keeps the order total, so the list a user is tabbing through
 * cannot reshuffle between two identical-looking candidates.
 */
export function rankCandidates(
  candidates: readonly HoverCandidate[],
): HoverCandidate[] {
  return [...candidates].sort((left, right) => {
    const byClass =
      CLASS_RANK[left.candidateClass] - CLASS_RANK[right.candidateClass];
    if (byClass !== 0) return byClass;

    const byContext =
      Number(right.inActiveContext ?? false) -
      Number(left.inActiveContext ?? false);
    if (byContext !== 0) return byContext;

    // Only meaningful when both are markers; a body leaves it undefined.
    if (
      left.screenDistance !== undefined &&
      right.screenDistance !== undefined
    ) {
      const byScreen = left.screenDistance - right.screenDistance;
      if (Math.abs(byScreen) > 0.5) return byScreen;
    }

    // A picture on a wall is inside the room, which is inside the storey.
    // Smaller means more specific, so it is what the user is likelier to
    // have aimed at.
    const byVolume = left.volume - right.volume;
    if (Math.abs(byVolume) > 1e-9) return byVolume;

    const byDepth = left.rayDistance - right.rayDistance;
    if (Math.abs(byDepth) > 1e-6) return byDepth;

    return candidateKey(left).localeCompare(candidateKey(right));
  });
}

/**
 * Removes the duplicate hits one occurrence produces.
 *
 * A box is a group of three objects — casing, fill and outline — and a ray
 * through it hits several of them, plus both faces of each. They are one
 * candidate to the user, so the nearest hit wins and the rest are dropped.
 */
export function dedupeCandidates(
  candidates: readonly HoverCandidate[],
): HoverCandidate[] {
  const nearest = new Map<string, HoverCandidate>();
  for (const candidate of candidates) {
    const key = candidateKey(candidate);
    const existing = nearest.get(key);
    if (!existing || candidate.rayDistance < existing.rayDistance) {
      nearest.set(key, candidate);
    }
  }
  return [...nearest.values()];
}

/**
 * Where the cycle goes next.
 *
 * Wraps in both directions, and starts at the best-ranked candidate when
 * nothing is active yet — so the first Tab moves off the candidate the hover
 * already highlighted rather than re-selecting it.
 */
export function cycleCandidate(
  ordered: readonly HoverCandidate[],
  activeKey: string | undefined,
  step: 1 | -1,
): HoverCandidate | undefined {
  if (ordered.length === 0) return undefined;
  const index = activeKey
    ? ordered.findIndex((candidate) => candidateKey(candidate) === activeKey)
    : -1;
  if (index < 0) return ordered[step === 1 ? 0 : ordered.length - 1];
  const next = (index + step + ordered.length) % ordered.length;
  return ordered[next];
}
