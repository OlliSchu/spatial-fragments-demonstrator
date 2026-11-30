/**
 * The vocabulary of a governed mutation.
 *
 * A command is a parsed intent, never SPARQL Update text. The BCF service
 * describes what it wants to create; this package decides whether that is
 * allowed, what provenance it generates, and how it commits. Keeping the
 * command typed is what lets the policy step reason about the affected graphs
 * instead of pattern-matching a string.
 */

/** An RDF term in the small subset a command needs to express. */
export type CommandTerm =
  | { kind: "iri"; value: string }
  | { kind: "literal"; value: string; datatype?: string; language?: string };

export function iri(value: string): CommandTerm {
  return { kind: "iri", value };
}

export function literal(
  value: string,
  datatype?: string,
  language?: string,
): CommandTerm {
  return {
    kind: "literal",
    value,
    ...(datatype ? { datatype } : {}),
    ...(language ? { language } : {}),
  };
}

export interface CommandTriple {
  subject: string;
  predicate: string;
  object: CommandTerm;
}

/**
 * A statement whose value can change later, so its assertion has to be
 * reifiable.
 *
 * Only these become `prov:Entity` reifiers. An immutable fact such as
 * `dcterms:created` carries no history and would only inflate the graph.
 */
export interface ReifiableTriple extends CommandTriple {
  reify: true;
}

export type MutationTriple = CommandTriple | ReifiableTriple;

export function isReifiable(triple: MutationTriple): triple is ReifiableTriple {
  return "reify" in triple && triple.reify;
}

/** The actor a mutation is attributed to. */
export interface MutationActor {
  /** IRI of a `prov:Agent`. */
  iri: string;
  /** Human-readable name, used for the activity label only. */
  name?: string;
}

/**
 * A file that a command brings with it.
 *
 * The bytes never enter the graph. The command states the identifier its
 * triples reference and carries the content beside them, so the store that
 * holds files and the store that holds statements are written in one operation
 * and cannot disagree about which one exists.
 *
 * `iri` is derived from the content, so a command that names an identifier the
 * bytes do not hash to is malformed and is refused rather than stored.
 */
export interface CommandBlob {
  /** The identifier the triples of this command reference. */
  iri: string;
  mediaType: string;
  /** The content, base64-encoded, as BCF transports a snapshot. */
  base64: string;
}

/**
 * One create command.
 *
 * `resourceIri` is the primary resource. `label` names the generated
 * `prov:Activity`, which is what a BCF Event Service surfaces later.
 */
export interface CreateCommand {
  kind: "create";
  resourceIri: string;
  label: string;
  triples: MutationTriple[];
  /**
   * Resources whose shapes must still hold after the commit, beyond the
   * created one. A Comment references a Topic, so the Topic is affected too.
   */
  affectedResources?: string[];
  /** Files the triples reference. Persisted by the gateway before the commit. */
  blobs?: CommandBlob[];
}

/**
 * A change to an existing resource.
 *
 * `set` names the predicates the caller is replacing, which is what separates
 * "clear this field" from "leave it alone": a predicate listed with no matching
 * triple is removed, and one absent from the list is untouched. Sending only
 * the new triples could not express a deletion.
 *
 * The current values are not supplied by the caller. The pipeline reads them
 * from the store so it can tell which predicates actually changed, and only
 * those get revision provenance. Rewriting a field to its existing value must
 * not manufacture history.
 */
export interface UpdateCommand {
  kind: "update";
  resourceIri: string;
  label: string;
  /** Predicates whose value set is being replaced. */
  set: string[];
  triples: MutationTriple[];
  affectedResources?: string[];
}

export type MutationCommand = CreateCommand | UpdateCommand;

export type MutationRejectionKind =
  | "shape-violation"
  | "protected-graph"
  | "unsupported-operation"
  | "unknown-reference";

export interface ShapeViolation {
  focusNode?: string;
  path?: string;
  message: string;
}

export class MutationRejected extends Error {
  override readonly name = "MutationRejected";

  constructor(
    readonly kind: MutationRejectionKind,
    message: string,
    readonly violations: ShapeViolation[] = [],
  ) {
    super(message);
  }
}

export interface MutationResult {
  resourceIri: string;
  /** Absent when an update changed nothing, because no activity was minted. */
  activityIri?: string;
  /** Domain triples plus generated provenance, as committed. */
  addedQuadCount: number;
  /** Current-state triples an update retracted. */
  removedQuadCount?: number;
  /** TriG serialization of the committed delta, for durable append. */
  delta: string;
  /** True when an update requested the state the resource already had. */
  unchanged?: boolean;
}
