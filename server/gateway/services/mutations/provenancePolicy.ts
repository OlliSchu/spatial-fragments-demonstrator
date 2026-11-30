import {
  BCF_HAS_ASSIGNED_TO,
  BCF_HAS_COMMENT_TEXT,
  BCF_HAS_DUE_DATE,
  BCF_HAS_LABELS,
  BCF_HAS_PRIORITY,
  BCF_HAS_PROJECT,
  BCF_HAS_REFERENCE_LINK,
  BCF_HAS_STAGE,
  BCF_HAS_TOPIC_STATUS,
  BCF_HAS_TOPIC_TYPE,
  DCTERMS_CREATED,
  DCTERMS_DESCRIPTION,
  DCTERMS_IDENTIFIER,
  DCTERMS_TITLE,
  RDF_TYPE,
} from "#shared/bcf-projection/index.js";

/**
 * The provenance policy of the write path.
 *
 * A predicate is classified so the write path knows whether a statement gets a
 * `prov:Entity` reifier. Registration is deliberate and incremental: a
 * predicate is versioned when somebody decides its history matters, not by
 * default. Everything not listed here is Unlisted — it writes through with no
 * provenance and no registration, which is the load-bearing choice the write path
 * makes for keeping this a graph rather than a schema with extra steps.
 *
 * Cardinality is not restated here. Whether a predicate is single- or
 * set-valued is read from the SHACL shapes (`sh:maxCount`) at classification
 * time, so the two facts cannot drift apart.
 */

export type ProvenanceClassification = "versioned" | "immutable" | "unlisted";

/**
 * Versioned: the statement gets a server-generated `prov:Entity` reifier. A
 * superseded value's assertion is revised and invalidated.
 *
 * Immutable: writable when the resource is created, refused afterwards. A
 * reifier for these could never have a second version — writing a new value
 * changes the resource's identity rather than its state.
 */
const VERSIONED_PREDICATES: ReadonlySet<string> = new Set([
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
  BCF_HAS_COMMENT_TEXT,
]);

const IMMUTABLE_PREDICATES: ReadonlySet<string> = new Set([
  DCTERMS_IDENTIFIER,
  DCTERMS_CREATED,
  RDF_TYPE,
  BCF_HAS_PROJECT,
]);

/**
 * Classifies one predicate for provenance purposes.
 *
 * A predicate cannot be both Versioned and Immutable; the two sets are
 * disjoint by construction and this function does not attempt to arbitrate a
 * conflict, because registering one is always an explicit, single decision.
 */
export function classifyPredicate(predicate: string): ProvenanceClassification {
  if (IMMUTABLE_PREDICATES.has(predicate)) return "immutable";
  if (VERSIONED_PREDICATES.has(predicate)) return "versioned";
  return "unlisted";
}

export function isVersionedPredicate(predicate: string): boolean {
  return classifyPredicate(predicate) === "versioned";
}

export function isImmutablePredicate(predicate: string): boolean {
  return classifyPredicate(predicate) === "immutable";
}
