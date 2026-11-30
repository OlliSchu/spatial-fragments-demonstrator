import type { Quad, Term } from "oxigraph";

const RDF_REIFIES = "http://www.w3.org/1999/02/22-rdf-syntax-ns#reifies";
const PROV = "http://www.w3.org/ns/prov#";

/** One reified version of a statement, with the provenance of its activity. */
export interface ChangeEntry {
  /** The reifying entity, the subject that carries `rdf:reifies`. */
  reifier: Term;
  /** The triple term that the entity reifies. */
  reified: Quad;
  /** The activity that generated the entity. */
  activity?: Term;
  time?: string;
  agent?: Term;
  /** True when an activity invalidated the entity: the version is superseded. */
  invalidated: boolean;
  /** The other statements of the entity. */
  other: Quad[];
}

/**
 * Reads the change history that a set of reifying statements records.
 *
 * Only the statements that carry `rdf:reifies` with a triple term start an
 * entry. The time and the agent come from the PROV activity that generated
 * the entity, not from the entity. The result is newest first, and the
 * entries without a time come last.
 */
export function readChangeHistory(
  reifying: Iterable<Quad>,
  statementsOf: (iri: string) => Quad[],
): ChangeEntry[] {
  const entries = new Map<string, ChangeEntry>();
  for (const quad of reifying) {
    if (
      quad.predicate.value !== RDF_REIFIES ||
      quad.object.termType !== "Quad"
    ) {
      continue;
    }
    entries.set(quad.subject.value, {
      reifier: quad.subject,
      reified: quad.object as unknown as Quad,
      invalidated: false,
      other: [],
    });
  }

  for (const entry of entries.values()) {
    for (const quad of statementsOf(entry.reifier.value)) {
      const predicate = quad.predicate.value;
      if (predicate === `${PROV}wasInvalidatedBy`) {
        entry.invalidated = true;
        continue;
      }
      if (predicate === `${PROV}wasGeneratedBy`) {
        entry.activity = quad.object;
        for (const activity of statementsOf(quad.object.value)) {
          if (activity.predicate.value === `${PROV}endedAtTime`) {
            entry.time = activity.object.value;
          }
          if (activity.predicate.value === `${PROV}wasAssociatedWith`) {
            entry.agent = activity.object;
          }
        }
        continue;
      }
      if (predicate !== RDF_REIFIES && predicate !== `${PROV}wasRevisionOf`) {
        entry.other.push(quad);
      }
    }
  }

  return [...entries.values()].sort((left, right) => {
    if (left.time && right.time) {
      return right.time.localeCompare(left.time);
    }
    return left.time ? -1 : right.time ? 1 : 0;
  });
}
