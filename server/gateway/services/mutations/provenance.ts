import {
  PROV_ACTIVITY,
  PROV_ENDED_AT_TIME,
  PROV_ENTITY,
  PROV_WAS_ASSOCIATED_WITH,
  PROV_WAS_GENERATED_BY,
  PROV_WAS_INVALIDATED_BY,
  PROV_WAS_REVISION_OF,
  RDF_REIFIES,
  RDF_TYPE,
  RDFS_LABEL,
  XSD_DATE_TIME,
} from "#shared/bcf-projection/index.js";

import {
  isReifiable,
  iri,
  literal,
  type CommandTerm,
  type CommandTriple,
  type MutationActor,
  type MutationCommand,
  type MutationTriple,
} from "#shared/mutation-commands/types.js";
import { tripleTermMarker } from "#shared/mutation-commands/tripleTerm.js";

/**
 * RDF 1.2 statement provenance. Step 7 of the pipeline.
 *
 * This implements the asserted-current pattern that
 * `semantic/profiles/provenance.ttl` declares and that
 * `data/domhof-6/bcf.trig` uses:
 *
 *     <assertion> a prov:Entity ;
 *         rdf:reifies <<( <topic> bcfOWL:hasTopicStatus <status> )>> ;
 *         prov:wasGeneratedBy <activity> .
 *
 * Two rules decide the shape, and both are load-bearing for the reader in
 * `shared/bcf-projection/comments.ts`:
 *
 *   - The current value stays asserted. History is reachable only through
 *     reifiers, so a plain query never sees a superseded value.
 *   - A reifier without `prov:wasRevisionOf` is a creation, not a
 *     modification. That is exactly how `resolveCommentModification`
 *     distinguishes the two, so a create must never emit one.
 *
 * Time and agent live on the activity, never on the reifier.
 */

export interface ProvenanceOptions {
  /** Mints an IRI for a generated node. */
  mintIri: (hint: string) => string;
  /** Injected so tests are deterministic. */
  now: () => Date;
}

export interface GeneratedProvenance {
  activityIri: string;
  triples: CommandTriple[];
}

/**
 * An `xsd:dateTime` in the form the store keeps.
 *
 * Oxigraph canonicalizes `xsd:dateTime`, dropping a `.000` millisecond part on
 * the way in. Readers compare these values lexically — `comments.ts` does, to
 * match what SPARQL `MAX` would return — so emitting a form the store then
 * rewrites would make a written timestamp differ from the one read back and
 * could order two revisions wrongly. Writing seconds precision keeps the two
 * identical.
 */
function timestamp(now: () => Date): string {
  return `${now().toISOString().slice(0, 19)}Z`;
}

/**
 * Builds the activity and one reifier per reifiable statement of a create.
 *
 * Only statements marked reifiable get an entity. `dcterms:created` and
 * `dcterms:identifier` never change, so reifying them would add history that
 * can never have a second version.
 */
export function generateCreationProvenance(
  command: MutationCommand,
  actor: MutationActor,
  options: ProvenanceOptions,
): GeneratedProvenance {
  const activityIri = options.mintIri("activity");
  const endedAt = timestamp(options.now);
  const triples: CommandTriple[] = [
    { subject: activityIri, predicate: RDF_TYPE, object: iri(PROV_ACTIVITY) },
    {
      subject: activityIri,
      predicate: RDFS_LABEL,
      object: literal(command.label, undefined, "en"),
    },
    {
      subject: activityIri,
      predicate: PROV_WAS_ASSOCIATED_WITH,
      object: iri(actor.iri),
    },
    {
      subject: activityIri,
      predicate: PROV_ENDED_AT_TIME,
      object: literal(endedAt, XSD_DATE_TIME),
    },
  ];

  for (const triple of command.triples) {
    if (!isReifiable(triple)) continue;
    triples.push(
      ...reifier({
        assertionIri: options.mintIri("assertion"),
        statement: triple,
        activityIri,
      }),
    );
  }

  return { activityIri, triples };
}

/**
 * The reifier for one asserted statement.
 *
 * `rdf:reifies` takes an RDF 1.2 triple term. The triple term is a term, not an
 * asserted triple, so it never matches a plain basic graph pattern — which is
 * what lets a superseded value stay reachable without being asserted.
 */
function reifier(input: {
  assertionIri: string;
  statement: MutationTriple;
  activityIri: string;
  revisionOf?: string;
}): CommandTriple[] {
  const triples: CommandTriple[] = [
    {
      subject: input.assertionIri,
      predicate: RDF_TYPE,
      object: iri(PROV_ENTITY),
    },
    {
      subject: input.assertionIri,
      predicate: RDF_REIFIES,
      // Serialized as a triple term by the writer; carried structurally here.
      object: {
        kind: "iri",
        value: tripleTermMarker(input.statement),
      },
    },
    {
      subject: input.assertionIri,
      predicate: PROV_WAS_GENERATED_BY,
      object: iri(input.activityIri),
    },
  ];

  if (input.revisionOf) {
    triples.push({
      subject: input.assertionIri,
      predicate: PROV_WAS_REVISION_OF,
      object: iri(input.revisionOf),
    });
  }

  return triples;
}

/**
 * Supersedes an existing assertion.
 *
 * The new reifier revises the old one, and the old one is marked invalidated
 * but never deleted. Deleting a current assertion adds invalidation
 * history instead of removing the prior reifier.
 */
export function generateRevisionProvenance(input: {
  statement: MutationTriple;
  previousAssertionIri: string;
  actor: MutationActor;
  label: string;
  options: ProvenanceOptions;
}): GeneratedProvenance {
  const { options } = input;
  const activityIri = options.mintIri("activity");
  const assertionIri = options.mintIri("assertion");
  const endedAt = timestamp(options.now);

  return {
    activityIri,
    triples: [
      { subject: activityIri, predicate: RDF_TYPE, object: iri(PROV_ACTIVITY) },
      {
        subject: activityIri,
        predicate: RDFS_LABEL,
        object: literal(input.label, undefined, "en"),
      },
      {
        subject: activityIri,
        predicate: PROV_WAS_ASSOCIATED_WITH,
        object: iri(input.actor.iri),
      },
      {
        subject: activityIri,
        predicate: PROV_ENDED_AT_TIME,
        object: literal(endedAt, XSD_DATE_TIME),
      },
      ...reifier({
        assertionIri,
        statement: input.statement,
        activityIri,
        revisionOf: input.previousAssertionIri,
      }),
      {
        subject: input.previousAssertionIri,
        predicate: PROV_WAS_INVALIDATED_BY,
        object: iri(activityIri),
      },
    ],
  };
}

/**
 * Provenance for a whole update: one activity, and a reifier per changed value.
 *
 * All changes of one edit share an activity, so the history reads as one
 * action by one actor at one time rather than as several unrelated changes.
 *
 * A new value that supersedes an old one carries `prov:wasRevisionOf`, which is
 * what makes it a modification to a reader. A value added where the field was
 * previously empty has nothing to revise, so it gets a plain reifier — the same
 * shape a creation produces, because that is what it is.
 */
export function generateUpdateProvenance(input: {
  changes: ReadonlyArray<{
    predicate: string;
    added: CommandTerm[];
    supersededAssertions: string[];
    unrecordedRemovals?: CommandTerm[];
    /**
     * Whether this predicate is single-valued (SHACL `sh:maxCount 1`). Only a
     * single-valued predicate's new value can pair with the old one as a
     * revision — see `FieldChange.isSingleValued` in `update.ts`. Treated as
     * `true` when absent, which matches every existing caller: they all
     * describe single-valued BCF coordination fields.
     */
    isSingleValued?: boolean;
    /**
     * The subject this change belongs to, when it differs from
     * `input.resourceIri`. A SPARQL Update can touch any number of resources
     * in one commit, unlike a typed `UpdateCommand`, which names exactly one.
     */
    subject?: string;
  }>;
  resourceIri: string;
  actor: MutationActor;
  label: string;
  options: ProvenanceOptions;
}): GeneratedProvenance {
  const { options } = input;
  const activityIri = options.mintIri("activity");
  const endedAt = timestamp(options.now);

  const triples: CommandTriple[] = [
    { subject: activityIri, predicate: RDF_TYPE, object: iri(PROV_ACTIVITY) },
    {
      subject: activityIri,
      predicate: RDFS_LABEL,
      object: literal(input.label, undefined, "en"),
    },
    {
      subject: activityIri,
      predicate: PROV_WAS_ASSOCIATED_WITH,
      object: iri(input.actor.iri),
    },
    {
      subject: activityIri,
      predicate: PROV_ENDED_AT_TIME,
      object: literal(endedAt, XSD_DATE_TIME),
    },
  ];

  for (const change of input.changes) {
    const subject = change.subject ?? input.resourceIri;

    // A value that was never reified — hand-authored or imported data — is
    // about to disappear from the current state. Record it now, while it is
    // still known, so the edit does not silently erase it. The backfilled
    // reifier is attributed to this activity because that is the only moment
    // the system observed the value; it does not claim to know who first set
    // it.
    const backfilled: string[] = [];
    for (const object of change.unrecordedRemovals ?? []) {
      const assertionIri = options.mintIri("assertion");
      triples.push(
        ...reifier({
          assertionIri,
          statement: {
            subject,
            predicate: change.predicate,
            object,
          },
          activityIri,
        }),
      );
      backfilled.push(assertionIri);
    }

    // A single-valued field's new value pairs with the superseded assertion as
    // a revision: replacing "the" value is unambiguous. A set-valued field has
    // no such pairing — changing {A, B} to {B, C} has no single old value that
    // C revises, so pairing them positionally would assert that C is a later
    // version of A, a claim nobody made. Every addition there gets a plain
    // reifier, and every superseded assertion is invalidated below with no
    // revision link.
    const superseded =
      change.isSingleValued === false
        ? []
        : [...change.supersededAssertions, ...backfilled];
    for (const object of change.added) {
      const revisionOf = superseded.shift();
      triples.push(
        ...reifier({
          assertionIri: options.mintIri("assertion"),
          statement: {
            subject,
            predicate: change.predicate,
            object,
          },
          activityIri,
          ...(revisionOf ? { revisionOf } : {}),
        }),
      );
    }

    // Every assertion describing a removed value is invalidated by this
    // activity, whether it was revised into a new value above, simply removed,
    // or backfilled a moment ago. It is marked, never deleted.
    for (const assertionIri of [
      ...change.supersededAssertions,
      ...backfilled,
    ]) {
      triples.push({
        subject: assertionIri,
        predicate: PROV_WAS_INVALIDATED_BY,
        object: iri(activityIri),
      });
    }
  }

  return { activityIri, triples };
}
