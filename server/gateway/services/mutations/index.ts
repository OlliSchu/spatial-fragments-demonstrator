/**
 * Shared mutation pipeline for SPARQL Update and application commands.
 *
 * The graph gateway is its sole runtime caller. This package owns graph
 * policy, candidate-state validation, RDF 1.2 provenance generation, and
 * commit orchestration. It must not expose a second public HTTP mutation API.
 *
 * The order below is the contract of the write path:
 *
 *   1. authenticate the actor and parse the complete operation
 *   2. authorize the affected project and graph roles
 *   3. reject unsupported or protected graph operations
 *   4. build the candidate current-state dataset
 *   5. validate the candidate against the selected SHACL profile
 *   6. compute the accepted domain delta
 *   7. generate RDF 1.2 statement provenance
 *   8. commit the domain delta and provenance additions as one store update
 *
 * Steps 1 and 2 are stubbed for the proof of concept: the actor arrives
 * already resolved and there is no authorization model.
 */

import { namedNode, type Store } from "oxigraph";

import {
  affectedResources,
  buildCandidateStore,
  matchTriple,
} from "./candidate.js";
import { assertCommandAllowed, assertUpdateAllowed } from "./policy.js";
import {
  generateCreationProvenance,
  generateUpdateProvenance,
} from "./provenance.js";
import {
  isImmutablePredicate,
  isVersionedPredicate,
} from "./provenancePolicy.js";
import { computeSparqlUpdateDelta } from "./sparqlDelta.js";
import {
  addedTriples,
  changesFromSparqlDelta,
  computeChanges,
  removedTriples,
  type SubjectFieldChange,
} from "./update.js";
import { serializeDelta } from "#shared/mutation-commands/serialize.js";
import { serializeMutationBlock } from "../../domain/mutationDocument.js";
import {
  MutationRejected,
  type CommandTriple,
  type MutationActor,
  type MutationCommand,
  type MutationResult,
} from "#shared/mutation-commands/types.js";
import { validateCandidate, type ShapesGraph } from "./validate.js";

export interface ApplyMutationOptions {
  shapes: ShapesGraph;
  mintIri: (hint: string) => string;
  now?: () => Date;
  /**
   * Receives the readable form of the committed delta: the asserted triples,
   * the retracted triples, and the prefixes that both blocks use. Called
   * inside the commit, so a failure fails the mutation.
   */
  persist?: (
    delta: string,
    retraction: string,
    prefixes: Array<readonly [string, string]>,
  ) => Promise<void>;
}

/**
 * Runs one command through the pipeline and commits it.
 *
 * The domain delta and its provenance are loaded in a single `store.load`
 * call. They must reach the store as one operation, so a
 * reader can never observe a domain triple whose provenance is missing.
 */
export async function applyMutation(
  store: Store,
  command: MutationCommand,
  actor: MutationActor,
  options: ApplyMutationOptions,
): Promise<MutationResult> {
  // Step 3. Policy first: never build a candidate for an operation that is
  // not allowed to exist.
  assertCommandAllowed(command);

  const provenanceOptions = {
    mintIri: options.mintIri,
    now: options.now ?? (() => new Date()),
  };

  // Step 6. Work out what actually changes. A create adds everything it
  // carries; an update is diffed against the store, so rewriting a field to its
  // current value produces no history.
  const changes =
    command.kind === "update"
      ? computeChanges(store, command, options.shapes)
      : [];
  const added: CommandTriple[] =
    command.kind === "update"
      ? addedTriples(command, changes)
      : command.triples.map((triple) => ({
          subject: triple.subject,
          predicate: triple.predicate,
          object: triple.object,
        }));
  const removed: CommandTriple[] =
    command.kind === "update" ? removedTriples(command, changes) : [];

  if (command.kind === "update" && changes.length === 0) {
    // Nothing changed. Committing would mint an activity for an edit that did
    // not happen and move the resource's modified date.
    return {
      resourceIri: command.resourceIri,
      addedQuadCount: 0,
      delta: "",
      unchanged: true,
    };
  }

  // Step 4 and 5.
  const candidate = buildCandidateStore(store, added, removed);
  await validateCandidate({
    candidate,
    shapes: options.shapes,
    affectedResources: affectedResources(command),
  });

  // Step 7.
  const provenance =
    command.kind === "update"
      ? generateUpdateProvenance({
          changes,
          resourceIri: command.resourceIri,
          actor,
          label: command.label,
          options: provenanceOptions,
        })
      : generateCreationProvenance(command, actor, provenanceOptions);

  // Step 8. Domain delta and provenance reach the store as one operation, so a
  // reader never sees a domain triple whose provenance is missing.
  const committed = [...added, ...provenance.triples];
  const delta = serializeDelta(committed);
  const retraction = removed.length > 0 ? serializeDelta(removed) : "";
  if (options.persist) {
    // `persist` receives the readable form. It carries the same triples as
    // `delta`, which is kept flat because the store reload below and the
    // candidate probes parse it, and nothing reads those.
    const header = {
      label: command.label,
      resourceIri: command.resourceIri,
      actorIri: actor.iri,
      committedAt: provenanceOptions.now().toISOString(),
    };
    const deltaBlock = serializeMutationBlock(committed, header);
    // Rendered against the delta's prefixes as well, so the two blocks of one
    // commit cannot disagree about what `data:` names.
    const retractionBlock =
      removed.length > 0
        ? serializeMutationBlock(removed, {
            ...header,
            kind: "retraction",
            inheritedPrefixes: deltaBlock.prefixes,
          })
        : { body: "", prefixes: [] };
    await options.persist(deltaBlock.body, retractionBlock.body, [
      ...new Map(
        [...deltaBlock.prefixes, ...retractionBlock.prefixes].map((entry) => [
          entry[0],
          entry,
        ]),
      ).values(),
    ]);
  }
  for (const triple of removed) {
    for (const quad of matchTriple(store, triple)) {
      store.delete(quad);
    }
  }
  store.load(delta, { format: "application/trig" });

  return {
    resourceIri: command.resourceIri,
    activityIri: provenance.activityIri,
    addedQuadCount: committed.length,
    removedQuadCount: removed.length,
    delta,
  };
}

export interface ApplySparqlUpdateOptions extends ApplyMutationOptions {
  /** The base IRI relative IRIs in the update resolve against. */
  baseIri: string;
}

/**
 * Whether a subject already had any statements before this update, i.e.
 * whether this delta is creating it rather than editing it.
 */
function subjectExisted(store: Store, subject: string): boolean {
  return store.match(namedNode(subject), null, null, null).length > 0;
}

/**
 * A label naming the affected resources and the count of changed statements,
 * used when a request supplies no intent header.
 *
 * "If [an update] does not [carry a description of intent], the
 * gateway derives one from the delta, naming the affected resources and the
 * count of changed statements. Nothing is ever left unlabelled."
 */
function deriveLabel(
  resources: string[],
  changedStatementCount: number,
): string {
  const subjects =
    resources.length <= 3
      ? resources.join(", ")
      : `${resources.slice(0, 3).join(", ")}, and ${resources.length - 3} more`;
  return `${changedStatementCount} statement(s) changed on ${subjects}`;
}

/**
 * Runs a raw SPARQL Update through the pipeline and commits it.
 *
 * Writes enter as SPARQL Update rather than a typed command. Steps 3
 * to 8 of the pipeline are unchanged from `applyMutation`; only how the delta
 * and its provenance are produced differs:
 *
 *   - Steps 1-2. The gateway has already parsed the operation; this computes
 *     the delta by applying it to a copy of the store and diffing
 *     (`computeSparqlUpdateDelta`), because a pattern-based update names no
 *     concrete triples until it is executed.
 *   - Step 3. `assertUpdateAllowed` rejects a destructive form or one
 *     targeting a protected graph, read from the parsed operation.
 *   - Step 6/7. Each changed predicate is classified by the provenance
 *     policy: Immutable is refused once the subject already exists, Versioned
 *     gets a reifier with revision/invalidation semantics, and Unlisted
 *     writes through with no provenance at all.
 */
export async function applySparqlUpdate(
  store: Store,
  updateSource: string,
  actor: MutationActor,
  options: ApplySparqlUpdateOptions & { label?: string },
): Promise<MutationResult> {
  // Step 3.
  assertUpdateAllowed(updateSource);

  // Steps 1-2 (materializing the delta) and 6 (the accepted domain delta).
  const delta = computeSparqlUpdateDelta(store, updateSource, {
    baseIri: options.baseIri,
  });

  if (delta.added.length === 0 && delta.removed.length === 0) {
    return {
      resourceIri: options.baseIri,
      addedQuadCount: 0,
      delta: "",
      unchanged: true,
    };
  }

  // Immutable predicates are writable only when the resource is created by
  // this same delta. A predicate touched on a subject that already existed is
  // refused, because a reifier for it could never have a second version — an
  // update that changes it is changing the resource's identity, not its
  // state.
  const touchedImmutably = new Set<string>();
  for (const triple of [...delta.added, ...delta.removed]) {
    if (!isImmutablePredicate(triple.predicate)) continue;
    if (subjectExisted(store, triple.subject)) {
      touchedImmutably.add(`${triple.subject} ${triple.predicate}`);
    }
  }
  if (touchedImmutably.size > 0) {
    throw new MutationRejected(
      "unsupported-operation",
      `The update changes an immutable predicate on an existing resource: ${[...touchedImmutably].join(", ")}.`,
    );
  }

  const provenanceOptions = {
    mintIri: options.mintIri,
    now: options.now ?? (() => new Date()),
  };

  // Step 6, continued: group the delta per subject and predicate so
  // provenance can be generated per changed field, the same shape a typed
  // UpdateCommand produces.
  const allChanges = changesFromSparqlDelta(store, delta, options.shapes);
  const versionedChanges: SubjectFieldChange[] = allChanges.filter((change) =>
    isVersionedPredicate(change.predicate),
  );

  const resources = affectedResources({
    kind: "create",
    resourceIri: options.baseIri,
    label: "",
    triples: [...delta.added, ...delta.removed],
  }).filter((resource) => resource !== options.baseIri);

  const changedStatementCount = delta.added.length + delta.removed.length;
  const label = options.label ?? deriveLabel(resources, changedStatementCount);

  // Step 4 and 5.
  const candidate = buildCandidateStore(store, delta.added, delta.removed);
  await validateCandidate({
    candidate,
    shapes: options.shapes,
    affectedResources: resources,
  });

  // Step 7. Only Versioned predicates get a reifier; Unlisted ones write
  // through as plain domain triples with no provenance and no registration.
  const provenance =
    versionedChanges.length > 0
      ? generateUpdateProvenance({
          changes: versionedChanges,
          resourceIri: options.baseIri,
          actor,
          label,
          options: provenanceOptions,
        })
      : { activityIri: undefined, triples: [] };

  // Step 8. Domain delta and provenance reach the store as one operation, so a
  // reader never sees a domain triple whose provenance is missing.
  const committed = [...delta.added, ...provenance.triples];
  const serializedDelta = serializeDelta(committed);
  const retraction =
    delta.removed.length > 0 ? serializeDelta(delta.removed) : "";
  if (options.persist) {
    const header = {
      label,
      actorIri: actor.iri,
      committedAt: provenanceOptions.now().toISOString(),
    };
    const deltaBlock = serializeMutationBlock(committed, header);
    const retractionBlock =
      delta.removed.length > 0
        ? serializeMutationBlock(delta.removed, {
            ...header,
            kind: "retraction",
            inheritedPrefixes: deltaBlock.prefixes,
          })
        : { body: "", prefixes: [] };
    await options.persist(deltaBlock.body, retractionBlock.body, [
      ...new Map(
        [...deltaBlock.prefixes, ...retractionBlock.prefixes].map((entry) => [
          entry[0],
          entry,
        ]),
      ).values(),
    ]);
  }
  for (const triple of delta.removed) {
    for (const quad of matchTriple(store, triple)) {
      store.delete(quad);
    }
  }
  store.load(serializedDelta, { format: "application/trig" });

  return {
    resourceIri: resources[0] ?? options.baseIri,
    activityIri: provenance.activityIri,
    addedQuadCount: committed.length,
    removedQuadCount: delta.removed.length,
    delta: serializedDelta,
  };
}

export {
  affectedResources,
  buildCandidateStore,
  matchTriple,
} from "./candidate.js";
export {
  assertCommandAllowed,
  assertUpdateAllowed,
  isProtectedGraph,
} from "./policy.js";
export {
  generateCreationProvenance,
  generateRevisionProvenance,
  generateUpdateProvenance,
} from "./provenance.js";
export {
  parseTripleTermMarker,
  tripleTermMarker,
} from "#shared/mutation-commands/tripleTerm.js";
export {
  addedTriples,
  changesFromSparqlDelta,
  computeChanges,
  removedTriples,
  type FieldChange,
  type SubjectFieldChange,
} from "./update.js";
export {
  classifyPredicate,
  isImmutablePredicate,
  isVersionedPredicate,
  type ProvenanceClassification,
} from "./provenancePolicy.js";
export {
  computeSparqlUpdateDelta,
  type SparqlUpdateDelta,
} from "./sparqlDelta.js";
export {
  serializeDelta,
  serializeTerm,
} from "#shared/mutation-commands/serialize.js";
export {
  serializeMutationBlock,
  serializePrefixHeader,
} from "../../domain/mutationDocument.js";
export type {
  MutationDocument,
  MutationDocumentHeader,
} from "../../domain/mutationDocument.js";
export {
  iri,
  isReifiable,
  literal,
  MutationRejected,
} from "#shared/mutation-commands/types.js";
export type {
  CommandBlob,
  CommandTerm,
  CommandTriple,
  MutationActor,
  CreateCommand,
  MutationCommand,
  MutationRejectionKind,
  MutationResult,
  MutationTriple,
  ReifiableTriple,
  ShapeViolation,
  UpdateCommand,
} from "#shared/mutation-commands/types.js";
export {
  isSingleValuedPredicate,
  createShapesGraph,
  validateCandidate,
} from "./validate.js";
export type { ShapesGraph } from "./validate.js";
