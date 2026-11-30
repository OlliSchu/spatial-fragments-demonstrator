import type { QuadStore, RdfTerm } from "@spot-demonstrator/spatial-core";

import {
  agentLabel,
  namedNode,
  selectLocalized,
  singleIri,
  singleLiteralValue,
  type LiteralTerm,
} from "./graph.js";
import type { BcfEvent, BcfEventAction } from "./types.js";
import {
  BCF_HAS_ASSIGNED_TO,
  BCF_HAS_COMMENT_TEXT,
  BCF_HAS_DUE_DATE,
  BCF_HAS_LABELS,
  BCF_HAS_PRIORITY,
  BCF_HAS_PROJECT,
  BCF_HAS_STAGE,
  BCF_HAS_TOPIC,
  BCF_HAS_TOPIC_STATUS,
  BCF_HAS_TOPIC_TYPE,
  BCF_HAS_VIEWPOINT,
  DCTERMS_DESCRIPTION,
  DCTERMS_IDENTIFIER,
  DCTERMS_TITLE,
  PROV_ENDED_AT_TIME,
  PROV_WAS_ASSOCIATED_WITH,
  PROV_WAS_GENERATED_BY,
  PROV_WAS_INVALIDATED_BY,
  PROV_WAS_REVISION_OF,
  RDF_REIFIES,
  SKOS_PREF_LABEL,
} from "./vocabulary.js";

/**
 * The BCF Event Service, derived from RDF 1.2 statement provenance.
 *
 * Nothing here is asserted as an event. The graph uses the asserted-current
 * pattern precisely so that history could be reconstructed: every reifier says
 * which statement was made, its activity says who made it and when, and
 * `prov:wasRevisionOf` says whether it replaced an earlier value. That is
 * exactly the information a BCF event carries, so the events are computed from
 * provenance rather than stored a second time.
 *
 * The mapping is:
 *
 *   reifier of the creating activity      ->  a `*_created` action
 *   any other reifier                     ->  a `<field>_updated` action,
 *                                             `<field>_added` for a set member
 *   `prov:wasInvalidatedBy` with no heir  ->  a `<field>_removed` action
 *   activity `prov:endedAtTime`           ->  the event date
 *   activity `prov:wasAssociatedWith`     ->  the event author
 *
 * `prov:wasRevisionOf` is not what makes an action an update. A field that had
 * no previous value has nothing to revise, so the write path gives it a plain
 * reifier — the same shape a creation produces. Reading every plain reifier as
 * a creation loses that change, and loses it silently: the action is folded
 * into the one `*_created` the resource is allowed. What separates the two is
 * the activity, not the reifier, which is why the creating activity is
 * identified first and everything else is an edit.
 *
 * `server/gateway/services/mutations/provenance.ts` writes that shape, and
 * `resolveCommentModification` already relies on the same revision rule to
 * derive `modified_date`. The two must keep agreeing: a change to what the
 * write path reifies changes what history the reader can see.
 */

/**
 * The BCF event type for each Topic predicate the write path reifies.
 *
 * The names come from the pinned contract's Topic event types. A predicate that
 * is reified but absent here produces no event rather than an invented type:
 * emitting a made-up event name would put a value into the response that no BCF
 * client can interpret.
 *
 * `bcfOWL:hasReferenceLink` is reified but absent: BCF 3.0 defines no Topic
 * event type for a reference link. Its history is in the graph only.
 */
const TOPIC_EVENT_TYPES: ReadonlyMap<string, string> = new Map([
  [DCTERMS_TITLE, "title"],
  [DCTERMS_DESCRIPTION, "description"],
  [BCF_HAS_TOPIC_STATUS, "status"],
  [BCF_HAS_TOPIC_TYPE, "type"],
  [BCF_HAS_PRIORITY, "priority"],
  [BCF_HAS_STAGE, "stage"],
  [BCF_HAS_LABELS, "label"],
  [BCF_HAS_ASSIGNED_TO, "assigned_to"],
  [BCF_HAS_DUE_DATE, "due_date"],
]);

/**
 * The set-valued Topic fields. BCF reports a member that comes or goes, not a
 * field that changes: `label_added` and `label_removed`, each with the label.
 */
const SET_VALUED_PREDICATES: ReadonlySet<string> = new Set([BCF_HAS_LABELS]);

/** The Comment predicates that carry an event, by the same rule. */
const COMMENT_EVENT_TYPES: ReadonlyMap<string, string> = new Map([
  [BCF_HAS_COMMENT_TEXT, "comment_text"],
  [BCF_HAS_VIEWPOINT, "viewpoint"],
]);

/**
 * One reifier, read out of the graph.
 *
 * The triple term is kept whole because the event needs all three parts: the
 * subject says which resource changed, the predicate which field, and the
 * object what it became.
 */
export interface Reifier {
  assertionIri: string;
  subjectIri: string;
  predicate: string;
  object: RdfTerm;
  /** The assertion this one replaced, present only on a revision. */
  revisionOf?: string;
  /**
   * The activity that ended this value's life as the current state.
   *
   * Present on a superseded value and on a removed one alike; only the absence
   * of an heir tells the two apart. The pipeline invalidates an assertion once,
   * so a second invalidating activity would be a contradiction rather than a
   * case to merge.
   */
  invalidatedBy?: string;
}

/** Reifiers keyed by the resource whose statement they describe. */
export type ReifierIndex = ReadonlyMap<string, Reifier[]>;

/**
 * Every reifier in the store, grouped by the resource its statement is about.
 *
 * A reifier cannot be found by a bound lookup: the value inside the triple term
 * is exactly what differs between revisions, so there is nothing stable to
 * match on. One scan therefore serves every resource, the same trade-off
 * `indexAssertionsByPredicate` makes.
 */
export function indexReifiers(store: QuadStore): ReifierIndex {
  const bySubject = new Map<string, Reifier[]>();
  for (const quad of store.getQuads(null, namedNode(RDF_REIFIES), null, null)) {
    if (quad.subject.termType !== "NamedNode") continue;
    const term = quad.object;
    if (term.termType !== "Quad") continue;

    const assertionIri = quad.subject.value;
    const revisionOf = singleIri(store, assertionIri, PROV_WAS_REVISION_OF);
    const invalidatedBy = singleIri(
      store,
      assertionIri,
      PROV_WAS_INVALIDATED_BY,
    );
    const reifier: Reifier = {
      assertionIri,
      subjectIri: term.subject.value,
      predicate: term.predicate.value,
      object: term.object,
      ...(revisionOf ? { revisionOf } : {}),
      ...(invalidatedBy ? { invalidatedBy } : {}),
    };

    const group = bySubject.get(reifier.subjectIri);
    if (group) group.push(reifier);
    else bySubject.set(reifier.subjectIri, [reifier]);
  }
  return bySubject;
}

interface ActivityFacts {
  date: string;
  author: string;
}

/**
 * When an activity ended and who it was associated with.
 *
 * Time and agent live on the activity, never on the reifier, so several changes
 * committed together share one date and one author. An activity missing either
 * cannot produce a BCF event: both fields are required by the contract.
 */
function readActivity(
  store: QuadStore,
  activityIri: string,
): ActivityFacts | undefined {
  const date = singleLiteralValue(store, activityIri, PROV_ENDED_AT_TIME);
  if (!date) return undefined;
  const agentIri = singleIri(store, activityIri, PROV_WAS_ASSOCIATED_WITH);
  if (!agentIri) return undefined;
  return { date, author: agentLabel(store, agentIri) };
}

/**
 * Renders the object of a changed statement as the BCF event value.
 *
 * A concept keeps its `skos:prefLabel`, an agent its display name, and a
 * literal its lexical value. This is the same resolution the Topic response
 * uses, so an event reports the value in the form the client already sees in
 * the Topic — an event saying `status_updated: "Closed"` next to a Topic
 * showing a raw IRI would look like two different values.
 */
function eventValue(store: QuadStore, term: RdfTerm): string | undefined {
  if (term.termType === "Literal") return term.value;
  if (term.termType !== "NamedNode") return undefined;

  const label = selectLocalized(
    store
      .getQuads(namedNode(term.value), namedNode(SKOS_PREF_LABEL), null, null)
      .filter((quad) => quad.object.termType === "Literal")
      .map((quad) => {
        const object = quad.object as {
          value: string;
          language?: string;
          datatype?: { value: string };
        };
        return {
          value: object.value,
          ...(object.language ? { language: object.language } : {}),
        } satisfies LiteralTerm;
      }),
  );
  if (label !== undefined) return label;

  // An assignee is an agent, not a concept, so it has no prefLabel. Falling
  // back to the agent resolution keeps `assigned_to_updated` readable; that
  // resolution ends at the raw IRI, so this always yields something.
  return agentLabel(store, term.value);
}

/** One reifier, paired with the activity that asserted it. */
interface AssertedValue {
  reifier: Reifier;
  /** The BCF field name of its predicate. */
  name: string;
  activityIri: string;
}

/**
 * Turns the reifiers of one resource into its events, newest last.
 *
 * Reifiers that share an activity are folded into a single event with several
 * actions. One edit by one actor at one moment is one event in BCF, even when
 * it changed four fields — the contract's `events` array is exactly that list
 * of actions.
 */
function eventsOfResource(input: {
  store: QuadStore;
  reifiers: readonly Reifier[];
  types: ReadonlyMap<string, string>;
  createdSuffix: string;
  /**
   * The predicate a resource cannot exist without: a Topic's title, a Comment's
   * text. Its first assertion is the resource coming into existence.
   */
  creationPredicate: string;
  base: Omit<BcfEvent, "date" | "author" | "actions">;
}): BcfEvent[] {
  const { store, reifiers, types } = input;

  // Values a later revision replaced. Their invalidation is the other half of
  // an update, so it must not also be reported as a removal.
  const superseded = new Set<string>();
  for (const reifier of reifiers) {
    if (reifier.revisionOf) superseded.add(reifier.revisionOf);
  }

  const facts = new Map<string, ActivityFacts>();
  const factsOf = (activityIri: string): ActivityFacts | undefined => {
    const known = facts.get(activityIri);
    if (known) return known;
    const read = readActivity(store, activityIri);
    if (read) facts.set(activityIri, read);
    return read;
  };

  const asserted: AssertedValue[] = [];
  const removed: Array<{
    name: string;
    activityIri: string;
    value?: string;
  }> = [];

  for (const reifier of reifiers) {
    const name = types.get(reifier.predicate);
    if (name === undefined) continue;

    const activityIri = singleIri(
      store,
      reifier.assertionIri,
      PROV_WAS_GENERATED_BY,
    );
    // A reifier generated and invalidated by one activity never described the
    // current state: `generateUpdateProvenance` backfills one for a value that
    // hand-authored data left unreified, so that its removal has something to
    // invalidate. Reporting it as an assertion would announce a value in the
    // same breath as its removal. The removal below is the whole event.
    if (
      activityIri &&
      activityIri !== reifier.invalidatedBy &&
      factsOf(activityIri)
    ) {
      asserted.push({ reifier, name, activityIri });
    }

    // A value invalidated with no revision taking its place was removed, not
    // changed. BCF describes removals as events of their own; without one the
    // history shows a field being set and never shows it going away.
    if (
      reifier.invalidatedBy &&
      !superseded.has(reifier.assertionIri) &&
      factsOf(reifier.invalidatedBy)
    ) {
      removed.push({
        name,
        activityIri: reifier.invalidatedBy,
        // A removed member is named: without it, two removed labels read the
        // same. A removed single value needs no name, the field has none.
        ...(SET_VALUED_PREDICATES.has(reifier.predicate)
          ? optionalValue(eventValue(store, reifier.object))
          : {}),
      });
    }
  }

  // The creating activity is the earliest one that first asserted the field the
  // resource cannot exist without. A revision of that field is an edit, and a
  // first assertion of any other field is a field gaining a value, so neither
  // can stand in for a creation. A resource whose creation was never recorded —
  // hand-authored data, later edited — therefore has no creation event, which
  // is honest: the graph does not say who created it or when.
  let creationActivity: string | undefined;
  for (const value of asserted) {
    if (value.reifier.predicate !== input.creationPredicate) continue;
    if (value.reifier.revisionOf) continue;
    const date = facts.get(value.activityIri)!.date;
    const best = creationActivity && facts.get(creationActivity)!.date;
    if (
      best === undefined ||
      date.localeCompare(best) < 0 ||
      (date === best && value.activityIri.localeCompare(creationActivity!) < 0)
    ) {
      creationActivity = value.activityIri;
    }
  }
  const creationDate = creationActivity
    ? facts.get(creationActivity)!.date
    : undefined;

  // Keyed by activity so co-committed changes stay one event. Insertion order
  // is not meaningful here; the result is sorted by date below.
  const byActivity = new Map<string, BcfEventAction[]>();
  const record = (activityIri: string, action: BcfEventAction): void => {
    const actions = byActivity.get(activityIri) ?? [];
    // One edit can remove several values of one multi-valued field, and a
    // creation asserts many fields at once. Either way the resulting actions
    // are identical, and repeating one says nothing twice.
    if (
      !actions.some(
        (existing) =>
          existing.type === action.type && existing.value === action.value,
      )
    ) {
      actions.push(action);
    }
    byActivity.set(activityIri, actions);
  };

  for (const value of asserted) {
    // A creation carries no value. The contract's own `comment_created`
    // example sends null, and rightly so: the event reports that the resource
    // came into existence, not what one of its fields happened to be set to.
    if (value.activityIri === creationActivity) {
      record(value.activityIri, { type: `${input.createdSuffix}_created` });
      continue;
    }
    // A resource is created once, however many activities recorded its initial
    // state. Hand-authored data can split that across activities, for example
    // a Topic's fields and its opening status as two activities at one
    // instant. What a sibling of the creating activity says
    // is part of that same initial state, not a later edit of it.
    if (
      creationDate !== undefined &&
      facts.get(value.activityIri)!.date === creationDate
    ) {
      continue;
    }
    record(value.activityIri, {
      type: `${value.name}_${
        SET_VALUED_PREDICATES.has(value.reifier.predicate) ? "added" : "updated"
      }`,
      ...optionalValue(eventValue(store, value.reifier.object)),
    });
  }

  for (const value of removed) {
    // A removed single value has no value: the field has none any more, and
    // the contract's `event_action` marks the field nullable for this case.
    // A removed set member keeps its value, as `label_removed` requires.
    record(value.activityIri, {
      type: `${value.name}_removed`,
      ...optionalValue(value.value),
    });
  }

  const events: BcfEvent[] = [];
  for (const [activityIri, actions] of byActivity) {
    if (actions.length === 0) continue;
    const activityFacts = facts.get(activityIri)!;
    events.push({
      ...input.base,
      date: activityFacts.date,
      author: activityFacts.author,
      actions,
    });
  }

  // The contract's default sort order is by date. A stable tiebreak keeps two
  // activities that share a timestamp in a fixed order across reloads.
  return events.sort(
    (left, right) =>
      left.date.localeCompare(right.date) ||
      left.actions[0]!.type.localeCompare(right.actions[0]!.type),
  );
}

/**
 * Every Topic event in the store.
 *
 * Topics whose provenance is absent contribute nothing. Hand-authored or
 * imported data has no reifiers at all, so its Topics simply have no history —
 * which is honest, and different from claiming they were never edited.
 */
export function readTopicEvents(
  store: QuadStore,
  /**
   * A prebuilt index. Omitting it scans the store, which is what a single call
   * has to do anyway; a caller reading both collections should share one scan.
   */
  index?: ReifierIndex,
): BcfEvent[] {
  const reifiers = index ?? indexReifiers(store);
  const events: BcfEvent[] = [];

  for (const [resourceIri, group] of reifiers) {
    const guid = singleLiteralValue(store, resourceIri, DCTERMS_IDENTIFIER);
    if (!guid) continue;
    const projectId = projectIdOf(store, resourceIri);
    if (!projectId) continue;
    // A Comment also carries an identifier and a project, so the reifiers are
    // separated by which predicates they describe rather than by type lookup.
    if (!group.some((reifier) => TOPIC_EVENT_TYPES.has(reifier.predicate))) {
      continue;
    }

    events.push(
      ...eventsOfResource({
        store,
        reifiers: group,
        types: TOPIC_EVENT_TYPES,
        createdSuffix: "topic",
        creationPredicate: DCTERMS_TITLE,
        base: { projectId, topicGuid: guid },
      }),
    );
  }

  return sortEvents(events);
}

/** Every Comment event in the store, by the same derivation. */
export function readCommentEvents(
  store: QuadStore,
  index?: ReifierIndex,
): BcfEvent[] {
  const reifiers = index ?? indexReifiers(store);
  const events: BcfEvent[] = [];

  for (const [resourceIri, group] of reifiers) {
    const guid = singleLiteralValue(store, resourceIri, DCTERMS_IDENTIFIER);
    if (!guid) continue;
    if (!group.some((reifier) => COMMENT_EVENT_TYPES.has(reifier.predicate))) {
      continue;
    }
    // A Comment's events are addressed under its Topic, so a Comment that does
    // not resolve to one cannot be served by any route.
    const topicIri = singleIri(store, resourceIri, BCF_HAS_TOPIC);
    if (!topicIri) continue;
    const topicGuid = singleLiteralValue(store, topicIri, DCTERMS_IDENTIFIER);
    if (!topicGuid) continue;
    const projectId =
      projectIdOf(store, resourceIri) ?? projectIdOf(store, topicIri);
    if (!projectId) continue;

    events.push(
      ...eventsOfResource({
        store,
        reifiers: group,
        types: COMMENT_EVENT_TYPES,
        createdSuffix: "comment",
        creationPredicate: BCF_HAS_COMMENT_TEXT,
        base: { projectId, topicGuid, commentGuid: guid },
      }),
    );
  }

  return sortEvents(events);
}

function optionalValue(value: string | undefined): { value?: string } {
  return value === undefined ? {} : { value };
}

/** The project identifier a resource belongs to, directly or through its Topic. */
function projectIdOf(
  store: QuadStore,
  resourceIri: string,
): string | undefined {
  const projectIri = singleIri(store, resourceIri, BCF_HAS_PROJECT);
  if (!projectIri) return undefined;
  return singleLiteralValue(store, projectIri, DCTERMS_IDENTIFIER);
}

/**
 * The contract's default collection order: by date.
 *
 * The guid tiebreak makes the order total, so a collection does not reshuffle
 * between two reloads of the same data.
 */
function sortEvents(events: BcfEvent[]): BcfEvent[] {
  return events.sort(
    (left, right) =>
      left.date.localeCompare(right.date) ||
      left.topicGuid.localeCompare(right.topicGuid) ||
      (left.commentGuid ?? "").localeCompare(right.commentGuid ?? ""),
  );
}
