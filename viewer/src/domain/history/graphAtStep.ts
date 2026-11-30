import type { Quad } from "@rdfjs/types";
import { DataFactory } from "rdf-data-factory";

import type { QuadStore, RdfTerm } from "@spot-demonstrator/spatial-core";

import type { SpatialHistory } from "./types.js";

const factory = new DataFactory();
const PROV = "http://www.w3.org/ns/prov#";
const RDF_REIFIES = "http://www.w3.org/1999/02/22-rdf-syntax-ns#reifies";
const PROV_GENERATED = `${PROV}wasGeneratedBy`;
const PROV_INVALIDATED = `${PROV}wasInvalidatedBy`;
const SPOT_APPEARS_IN = "https://w3id.org/spot#appearsIn";
const SPOT_AM = "https://w3id.org/spot/am#";
const MAPPING_PREDICATES = [
  `${SPOT_AM}hasAxisMapping`,
  `${SPOT_AM}hasBoundaryPointMapping`,
];

function termKey(term: RdfTerm): string {
  if (term.termType === "Literal") {
    const literal = term as RdfTerm & {
      language: string;
      datatype: { value: string };
    };
    return `L|${literal.value}|${literal.language}|${literal.datatype.value}`;
  }
  if (term.termType === "Quad") {
    const quad = term as unknown as Quad;
    return `Q|${tripleKey(quad.subject, quad.predicate, quad.object)}`;
  }
  return `${term.termType}|${term.value}`;
}

function tripleKey(
  subject: RdfTerm,
  predicate: RdfTerm,
  object: RdfTerm,
): string {
  return `${termKey(subject)} ${termKey(predicate)} ${termKey(object)}`;
}

function matches(term: RdfTerm, pattern: RdfTerm | null): boolean {
  return pattern === null || termKey(term) === termKey(pattern);
}

/** The graph as it stood at one step, as a view over the current store. */
class StepQuadStore implements QuadStore {
  constructor(
    private readonly base: QuadStore,
    private readonly removed: ReadonlySet<string>,
    private readonly added: readonly Quad[],
    /** Resources generated after the step: none of their statements held. */
    private readonly removedSubjects: ReadonlySet<string> = new Set(),
  ) {}

  get size(): number {
    return this.base.size - this.removed.size + this.added.length;
  }

  getQuads(
    subject: RdfTerm | null,
    predicate: RdfTerm | null,
    object: RdfTerm | null,
    graph: RdfTerm | null,
  ): Quad[] {
    const kept = (
      this.base.getQuads(subject, predicate, object, graph) as Quad[]
    ).filter(
      (quad) =>
        !this.removed.has(
          tripleKey(quad.subject, quad.predicate, quad.object),
        ) && !this.removedSubjects.has(termKey(quad.subject)),
    );
    const restored = this.added.filter(
      (quad) =>
        matches(quad.subject, subject) &&
        matches(quad.predicate, predicate) &&
        matches(quad.object, object) &&
        matches(quad.graph, graph),
    );
    return [...kept, ...restored];
  }
}

/**
 * The graph as it stood after the event at `cursor`, rebuilt from its
 * reifiers.
 *
 * The data follows the reification pattern with the current state asserted:
 * the store holds the current triples, and a reifier names every triple an
 * activity generated or invalidated. Going back to a step undoes what came
 * after it: a triple generated later is left out, and a triple invalidated
 * later is put back. This brings back statements that are no longer asserted
 * at all, such as the link from a space to the SPOT-AM appearance that a
 * SPOT-SG placement replaced.
 *
 * A scene built from this graph also re-derives every SPOT-AM placement,
 * so spaces located relative to a span follow the span at each step without
 * records of their own: their statements never changed.
 *
 * Reifiers of activities outside the history are left alone.
 */
export function storeAtStep(
  store: QuadStore,
  history: SpatialHistory,
  cursor: number,
): QuadStore {
  const indexByActivity = new Map(
    history.activities.map((activity, index) => [activity.id, index] as const),
  );
  const isLater = (activityId: string | undefined): boolean => {
    if (activityId === undefined) return false;
    const index = indexByActivity.get(activityId);
    return index !== undefined && index > cursor;
  };
  const activityOf = (
    reifier: RdfTerm,
    predicate: string,
  ): string | undefined =>
    store
      .getQuads(reifier, factory.namedNode(predicate), null, null)
      .map((quad) => quad.object)
      .find((term) => term.termType === "NamedNode")?.value;

  const removed = new Set<string>();
  const added: Quad[] = [];
  const addedKeys = new Set<string>();
  for (const reification of store.getQuads(
    null,
    factory.namedNode(RDF_REIFIES),
    null,
    null,
  )) {
    if (reification.object.termType !== "Quad") continue;
    const triple = reification.object as unknown as Quad;
    const key = tripleKey(triple.subject, triple.predicate, triple.object);
    const generatedLater = isLater(
      activityOf(reification.subject, PROV_GENERATED),
    );
    if (generatedLater) {
      removed.add(key);
      continue;
    }
    if (
      isLater(activityOf(reification.subject, PROV_INVALIDATED)) &&
      !addedKeys.has(key)
    ) {
      addedKeys.add(key);
      added.push(
        factory.quad(
          triple.subject as Quad["subject"],
          triple.predicate as Quad["predicate"],
          triple.object as Quad["object"],
          factory.defaultGraph(),
        ),
      );
    }
  }
  // An appearance that an activity after the step generated did not exist
  // yet, nor did its SPOT-AM mappings. A space generated later stays: the
  // history state hides it, and the scene needs its axes to derive SPOT-AM.
  const removedSubjects = new Set<string>();
  for (const appears of store.getQuads(
    null,
    factory.namedNode(SPOT_APPEARS_IN),
    null,
    null,
  )) {
    const appearance = appears.subject;
    if (appearance.termType !== "NamedNode") continue;
    if (!isLater(activityOf(appearance, PROV_GENERATED))) continue;
    removedSubjects.add(termKey(appearance));
    for (const predicate of MAPPING_PREDICATES) {
      for (const mapping of store.getQuads(
        appearance,
        factory.namedNode(predicate),
        null,
        null,
      )) {
        removedSubjects.add(termKey(mapping.object));
      }
    }
  }

  // A triple both generated and invalidated after the step did not exist yet.
  return new StepQuadStore(
    store,
    removed,
    added.filter(
      (quad) =>
        !removed.has(tripleKey(quad.subject, quad.predicate, quad.object)) &&
        !removedSubjects.has(termKey(quad.subject)),
    ),
    removedSubjects,
  );
}
