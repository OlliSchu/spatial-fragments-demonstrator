import {
  PROV_WAS_GENERATED_BY,
  PROV_WAS_INVALIDATED_BY,
  RDF_REIFIES,
} from "#shared/bcf-projection/index.js";
import { namedNode, type Store } from "oxigraph";

import { serializeTerm } from "#shared/mutation-commands/serialize.js";
import type {
  CommandTerm,
  CommandTriple,
  UpdateCommand,
} from "#shared/mutation-commands/types.js";
import { isSingleValuedPredicate, type ShapesGraph } from "./validate.js";

/**
 * Computing what an update actually changes.
 *
 * The caller sends the state it wants; the pipeline works out the difference.
 * That matters for provenance: a field rewritten to the value it already has
 * must not produce a revision, or the history fills with changes that never
 * happened and `modified_date` moves for a no-op edit.
 */

export interface FieldChange {
  predicate: string;
  /** Terms to remove. Empty when the field is only gaining values. */
  removed: CommandTerm[];
  /** Terms to add. Empty when the field is being cleared. */
  added: CommandTerm[];
  /**
   * Reifiers describing the removed values, so they can be marked invalidated
   * instead of deleted. Deleting a current assertion adds
   * invalidation history rather than removing the prior reifier.
   */
  supersededAssertions: string[];
  /**
   * Removed values that had no reifier of their own.
   *
   * Hand-authored and imported data carries no provenance, so the first edit of
   * such a value would otherwise drop it with no record: the old value would be
   * gone from the current state and absent from the history. One is minted for
   * it at edit time, which is the last moment the value is still known.
   */
  unrecordedRemovals: CommandTerm[];
  /**
   * Whether the SHACL shapes declare this predicate `sh:maxCount 1`.
   *
   * Only a single-valued predicate can have its new value pair with the old one
   * as a revision: replacing "the" value is unambiguous. For a set-valued
   * predicate, changing `{A, B}` to `{B, C}` has no single old value that C
   * revises — pairing them positionally would assert that C is a later version
   * of A, a claim nobody made. `generateUpdateProvenance` reads this to decide
   * whether to pair removals with additions at all.
   */
  isSingleValued: boolean;
}

/** A stable identity for a term, so two value sets can be compared. */
function termKey(term: CommandTerm): string {
  return serializeTerm(term);
}

function readCurrentTerms(
  store: Store,
  subject: string,
  predicate: string,
): CommandTerm[] {
  const terms: CommandTerm[] = [];
  for (const quad of store.match(
    namedNode(subject),
    namedNode(predicate),
    null,
    null,
  )) {
    const object = quad.object;
    if (object.termType === "NamedNode") {
      terms.push({ kind: "iri", value: object.value });
    } else if (object.termType === "Literal") {
      terms.push({
        kind: "literal",
        value: object.value,
        ...(object.language ? { language: object.language } : {}),
        ...(object.datatype && !object.language
          ? { datatype: object.datatype.value }
          : {}),
      });
    }
    // Blank nodes and triple terms are not caller-editable fields.
  }
  return terms;
}

/**
 * Finds reifiers whose triple term describes one of the removed values.
 *
 * Matched on subject, predicate and value so a reifier for a different value of
 * the same predicate is not invalidated by mistake.
 */
function supersededAssertions(
  store: Store,
  subject: string,
  predicate: string,
  removed: CommandTerm[],
): { assertions: string[]; recordedKeys: Set<string> } {
  const recordedKeys = new Set<string>();
  if (removed.length === 0) return { assertions: [], recordedKeys };
  const removedKeys = new Set(removed.map(termKey));
  const found: string[] = [];

  for (const quad of store.match(null, namedNode(RDF_REIFIES), null, null)) {
    if (quad.subject.termType !== "NamedNode") continue;
    const term = quad.object;
    if (term.termType !== "Quad") continue;
    if (term.subject.value !== subject) continue;
    if (term.predicate.value !== predicate) continue;

    const object = term.object;
    const key =
      object.termType === "NamedNode"
        ? termKey({ kind: "iri", value: object.value })
        : object.termType === "Literal"
          ? termKey({
              kind: "literal",
              value: object.value,
              ...(object.language ? { language: object.language } : {}),
              ...(object.datatype && !object.language
                ? { datatype: object.datatype.value }
                : {}),
            })
          : undefined;
    if (key === undefined || !removedKeys.has(key)) continue;
    recordedKeys.add(key);

    // An already-invalidated reifier describes history, not the current value.
    const alreadyInvalidated = store.match(
      quad.subject,
      namedNode(PROV_WAS_INVALIDATED_BY),
      null,
      null,
    );
    if (alreadyInvalidated.length > 0) continue;

    found.push(quad.subject.value);
  }
  return { assertions: found, recordedKeys };
}

/**
 * Compares the requested state against the store.
 *
 * Only predicates named in `set` are considered. A predicate the caller did not
 * mention keeps whatever it has, which is what makes a partial update partial.
 */
export function computeChanges(
  store: Store,
  command: UpdateCommand,
  shapes: ShapesGraph,
): FieldChange[] {
  const requestedByPredicate = new Map<string, CommandTerm[]>();
  for (const predicate of command.set) {
    requestedByPredicate.set(predicate, []);
  }
  for (const triple of command.triples) {
    if (triple.subject !== command.resourceIri) continue;
    const bucket = requestedByPredicate.get(triple.predicate);
    if (bucket) bucket.push(triple.object);
  }

  const changes: FieldChange[] = [];
  for (const [predicate, requested] of requestedByPredicate) {
    const current = readCurrentTerms(store, command.resourceIri, predicate);
    const currentKeys = new Set(current.map(termKey));
    const requestedKeys = new Set(requested.map(termKey));

    const removed = current.filter((term) => !requestedKeys.has(termKey(term)));
    const added = requested.filter((term) => !currentKeys.has(termKey(term)));
    if (removed.length === 0 && added.length === 0) continue;

    const superseded = supersededAssertions(
      store,
      command.resourceIri,
      predicate,
      removed,
    );
    changes.push({
      predicate,
      removed,
      added,
      supersededAssertions: superseded.assertions,
      unrecordedRemovals: removed.filter(
        (term) => !superseded.recordedKeys.has(termKey(term)),
      ),
      isSingleValued: isSingleValuedPredicate(shapes, predicate),
    });
  }
  return changes;
}

/**
 * One subject's changed predicate, for the SPARQL Update entry point.
 *
 * Unlike `computeChanges`, which starts from a caller-declared `set` of
 * predicates on one named resource, this starts from a materialized delta
 * whose subjects and predicates are not known in advance — a SPARQL Update can
 * touch any number of resources, which is the reach that the write path gives.
 */
export interface SubjectFieldChange extends FieldChange {
  subject: string;
}

/**
 * Groups a materialized SPARQL Update delta into per-subject, per-predicate
 * changes, with the same superseded-assertion and backfill bookkeeping
 * `computeChanges` does for a typed `UpdateCommand`.
 *
 * The store passed in must be the state *before* the update (the live store,
 * not the candidate copy the update was applied to): `supersededAssertions`
 * looks up reifiers that describe the removed values, and a removed value
 * that no longer exists cannot be found.
 */
export function changesFromSparqlDelta(
  store: Store,
  delta: { added: CommandTriple[]; removed: CommandTriple[] },
  shapes: ShapesGraph,
): SubjectFieldChange[] {
  const bySubjectPredicate = new Map<
    string,
    {
      subject: string;
      predicate: string;
      added: CommandTerm[];
      removed: CommandTerm[];
    }
  >();
  const bucket = (subject: string, predicate: string) => {
    const key = `${subject} ${predicate}`;
    let entry = bySubjectPredicate.get(key);
    if (!entry) {
      entry = { subject, predicate, added: [], removed: [] };
      bySubjectPredicate.set(key, entry);
    }
    return entry;
  };
  for (const triple of delta.added) {
    bucket(triple.subject, triple.predicate).added.push(triple.object);
  }
  for (const triple of delta.removed) {
    bucket(triple.subject, triple.predicate).removed.push(triple.object);
  }

  const changes: SubjectFieldChange[] = [];
  for (const {
    subject,
    predicate,
    added,
    removed,
  } of bySubjectPredicate.values()) {
    const superseded = supersededAssertions(store, subject, predicate, removed);
    changes.push({
      subject,
      predicate,
      removed,
      added,
      supersededAssertions: superseded.assertions,
      unrecordedRemovals: removed.filter(
        (term) => !superseded.recordedKeys.has(termKey(term)),
      ),
      isSingleValued: isSingleValuedPredicate(shapes, predicate),
    });
  }
  return changes;
}

/** The triples an update removes from the current state. */
export function removedTriples(
  command: UpdateCommand,
  changes: FieldChange[],
): CommandTriple[] {
  return changes.flatMap((change) =>
    change.removed.map((object) => ({
      subject: command.resourceIri,
      predicate: change.predicate,
      object,
    })),
  );
}

/** The triples an update adds. */
export function addedTriples(
  command: UpdateCommand,
  changes: FieldChange[],
): CommandTriple[] {
  return changes.flatMap((change) =>
    change.added.map((object) => ({
      subject: command.resourceIri,
      predicate: change.predicate,
      object,
    })),
  );
}

export { PROV_WAS_GENERATED_BY };
