import { DataFactory } from "rdf-data-factory";
import type { QuadStore } from "@spot-demonstrator/spatial-core";

import { agentLabel, namedNode, singleIri, unique } from "./graph.js";
import {
  BCF_HAS_ASSIGNED_TO,
  BCF_HAS_COMMENT_TEXT,
  BCF_HAS_DUE_DATE,
  BCF_HAS_LABELS,
  BCF_HAS_PRIORITY,
  BCF_HAS_REFERENCE_LINK,
  BCF_HAS_STAGE,
  BCF_HAS_TOPIC_STATUS,
  BCF_HAS_TOPIC_TYPE,
  BCF_MODIFIED_BY,
  DCTERMS_DESCRIPTION,
  DCTERMS_TITLE,
  PROV_ENDED_AT_TIME,
  PROV_WAS_ASSOCIATED_WITH,
  PROV_WAS_GENERATED_BY,
  PROV_WAS_REVISION_OF,
  RDF_REIFIES,
} from "./vocabulary.js";

const factory = new DataFactory();

export interface CommentModification {
  modifiedDate?: string;
  modifiedAuthor?: string;
}

/**
 * Finds the reifier entities that describe a `hasCommentText` statement of one
 * Comment.
 *
 * RDF 1.2 triple terms appear as an object whose `termType` is `Quad`. Matching
 * on the quad object directly would need the exact text value, which is what
 * changes between revisions. Scanning the `rdf:reifies` statements and
 * comparing the embedded subject and predicate finds every revision instead.
 */
/**
 * Reifier entities that describe a `hasCommentText` statement, keyed by the
 * Comment they are about.
 *
 * Reifiers cannot be found by a bound lookup, because the text value inside the
 * triple term is exactly what changes between revisions. The scan is therefore
 * unavoidable, but it only has to happen once for the whole store rather than
 * once per Comment.
 */
export type CommentAssertionIndex = ReadonlyMap<string, readonly string[]>;

export function indexCommentTextAssertions(
  store: QuadStore,
): CommentAssertionIndex {
  return indexAssertionsByPredicate(store, [BCF_HAS_COMMENT_TEXT]);
}

/**
 * Reifier entities keyed by the resource whose statement they describe, for any
 * set of predicates.
 *
 * A Topic's modification can come from any of its mutable fields, not one
 * fixed predicate, so the scan takes the predicates it cares about. The scan
 * still happens once for the whole store: reifiers cannot be found by a bound
 * lookup, because the value inside the triple term is what changes.
 */
export function indexAssertionsByPredicate(
  store: QuadStore,
  predicates: readonly string[],
): CommentAssertionIndex {
  const wanted = new Set(predicates);
  const bySubject = new Map<string, string[]>();
  for (const quad of store.getQuads(null, namedNode(RDF_REIFIES), null, null)) {
    if (quad.subject.termType !== "NamedNode") continue;
    const term = quad.object;
    if (term.termType !== "Quad") continue;
    if (!wanted.has(term.predicate.value)) continue;

    const subjectIri = term.subject.value;
    const assertions = bySubject.get(subjectIri);
    if (assertions) assertions.push(quad.subject.value);
    else bySubject.set(subjectIri, [quad.subject.value]);
  }
  return bySubject;
}

/**
 * The Topic fields whose change counts as a modification.
 *
 * Mirrors what the write path marks reifiable. A change to any of them makes
 * the Topic modified, so the resolver has to consider all of them rather than
 * one fixed predicate.
 */
export const TOPIC_MUTABLE_PREDICATES = [
  DCTERMS_TITLE,
  DCTERMS_DESCRIPTION,
  BCF_HAS_TOPIC_STATUS,
  BCF_HAS_TOPIC_TYPE,
  BCF_HAS_PRIORITY,
  BCF_HAS_STAGE,
  BCF_HAS_LABELS,
  BCF_HAS_REFERENCE_LINK,
  BCF_HAS_ASSIGNED_TO,
  BCF_HAS_DUE_DATE,
] as const;

/**
 * Derives `modified_date` and `modified_author` for one Comment.
 *
 * A Comment counts as modified only when a reifier revises an earlier one. The
 * first assertion of a comment text is its creation, not a modification, which
 * is why `prov:wasRevisionOf` is required rather than optional.
 *
 * The latest revision wins. When no revision exists, an asserted
 * `bcfOWL:modifiedBy` still supplies the author, so both modelling styles
 * produce the same BCF response.
 *
 * `semantic/queries/bcf-api/comments.sparql` states the same resolution in
 * SPARQL. It is kept as the executable description of these graph semantics,
 * so the two must agree.
 */
export function resolveCommentModification(
  store: QuadStore,
  commentIri: string,
  /**
   * A prebuilt index. Omitting it scans the store for this one Comment, which
   * is fine for a single lookup and quadratic across a whole ingest.
   */
  assertionIndex?: CommentAssertionIndex,
): CommentModification {
  let latestDate: string | undefined;
  let latestActivity: string | undefined;

  const index = assertionIndex ?? indexCommentTextAssertions(store);
  for (const assertionIri of index.get(commentIri) ?? []) {
    const revises = singleIri(store, assertionIri, PROV_WAS_REVISION_OF);
    // Without a predecessor this is the original text, not a modification.
    if (!revises) continue;

    const activity = singleIri(store, assertionIri, PROV_WAS_GENERATED_BY);
    if (!activity) continue;

    for (const quad of store.getQuads(
      namedNode(activity),
      namedNode(PROV_ENDED_AT_TIME),
      null,
      null,
    )) {
      if (quad.object.termType !== "Literal") continue;
      const candidate = quad.object.value;
      // Lexical comparison matches the SPARQL MAX over xsd:dateTime for the
      // zero-padded ISO form these datasets use.
      if (latestDate === undefined || candidate > latestDate) {
        latestDate = candidate;
        latestActivity = activity;
      }
    }
  }

  const derivedAuthor = latestActivity
    ? unique(
        store
          .getQuads(
            namedNode(latestActivity),
            namedNode(PROV_WAS_ASSOCIATED_WITH),
            null,
            null,
          )
          .filter((quad) => quad.object.termType === "NamedNode")
          .map((quad) => quad.object.value),
      )[0]
    : undefined;

  const assertedModifier = singleIri(store, commentIri, BCF_MODIFIED_BY);
  const modifiedAuthor =
    (derivedAuthor ? agentLabel(store, derivedAuthor) : undefined) ??
    (assertedModifier ? agentLabel(store, assertedModifier) : undefined);

  return {
    ...(latestDate ? { modifiedDate: latestDate } : {}),
    ...(modifiedAuthor ? { modifiedAuthor } : {}),
  };
}

export { factory };
