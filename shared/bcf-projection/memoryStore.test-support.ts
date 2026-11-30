import { DataFactory } from "rdf-data-factory";
import type {
  QuadStore,
  RdfQuad,
  RdfTerm,
} from "@spot-demonstrator/spatial-core";

const factory = new DataFactory();

/**
 * A minimal in-memory quad store for tests.
 *
 * Matching is by term equality, which is all `bcf-projection` needs. Using a
 * real triple store here would only test the store.
 */
export class MemoryQuadStore implements QuadStore {
  readonly #quads: RdfQuad[] = [];

  get size(): number {
    return this.#quads.length;
  }

  add(quad: RdfQuad): void {
    this.#quads.push(quad);
  }

  getQuads(
    subject: RdfTerm | null,
    predicate: RdfTerm | null,
    object: RdfTerm | null,
    graph: RdfTerm | null,
  ): RdfQuad[] {
    return this.#quads.filter(
      (quad) =>
        (!subject || quad.subject.equals(subject)) &&
        (!predicate || quad.predicate.equals(predicate)) &&
        (!object || quad.object.equals(object)) &&
        (!graph || quad.graph.equals(graph)),
    );
  }
}

export const iri = (value: string) => factory.namedNode(value);

export const literal = (value: string, datatype?: string) =>
  datatype
    ? factory.literal(value, factory.namedNode(datatype))
    : factory.literal(value);

/** An RDF 1.2 triple term, used as the object of `rdf:reifies`. */
export const tripleTerm = (
  subject: string,
  predicate: string,
  object: RdfTerm,
) =>
  factory.quad(
    factory.namedNode(subject),
    factory.namedNode(predicate),
    object as never,
  );

export function quad(
  subject: string,
  predicate: string,
  object: RdfTerm | string,
): RdfQuad {
  return factory.quad(
    factory.namedNode(subject),
    factory.namedNode(predicate),
    typeof object === "string" ? factory.namedNode(object) : (object as never),
  );
}

export function buildStore(
  quads: Array<[string, string, RdfTerm | string]>,
): MemoryQuadStore {
  const store = new MemoryQuadStore();
  for (const [subject, predicate, object] of quads) {
    store.add(quad(subject, predicate, object));
  }
  return store;
}
