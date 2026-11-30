import { DataFactory } from "rdf-data-factory";
import type {
  QuadStore,
  RdfQuad,
  RdfTerm,
} from "@spot-demonstrator/spatial-core";

const factory = new DataFactory();

/**
 * Copies a term out of the source store into a plain JavaScript term.
 *
 * This is the point of the whole module. An Oxigraph term is a handle into
 * WebAssembly memory, and reading `.value` crosses that boundary and allocates
 * a fresh string every time: about 3 microseconds per access. Normalizing a
 * scene reads term values millions of times, so most of the build turns into
 * garbage collection rather than work.
 *
 * Copying once removes the boundary from the hot path.
 */
function copyTerm(term: RdfTerm): RdfTerm {
  switch (term.termType) {
    case "NamedNode":
      return factory.namedNode(term.value);
    case "BlankNode":
      return factory.blankNode(term.value);
    case "Literal": {
      const literal = term as RdfTerm & {
        language?: string;
        datatype?: { value: string };
      };
      if (literal.language) {
        return factory.literal(term.value, literal.language);
      }
      return factory.literal(
        term.value,
        literal.datatype
          ? factory.namedNode(literal.datatype.value)
          : undefined,
      );
    }
    case "DefaultGraph":
      return factory.defaultGraph();
    case "Quad": {
      // RDF 1.2 triple terms carry the comment revision history, so they have
      // to survive the copy rather than be flattened to their string form.
      const quad = term as unknown as RdfQuad;
      return factory.quad(
        copyTerm(quad.subject) as never,
        copyTerm(quad.predicate) as never,
        copyTerm(quad.object) as never,
        copyTerm(quad.graph) as never,
      ) as unknown as RdfTerm;
    }
    default:
      return factory.namedNode(term.value);
  }
}

/**
 * Materializes a store into plain in-memory quads and indexes them.
 *
 * Two costs disappear here. Terms stop crossing the WebAssembly boundary on
 * every read, as described above. And a bound lookup becomes a map read rather
 * than a call into the triple store, which costs about 0.15 ms each; building
 * the projection issues on the order of 100,000 of them.
 *
 * The result implements `QuadStore`, so `spatial-core` and `bcf-projection` use
 * it unchanged. Subject-predicate and predicate are indexed because that is
 * what the read path uses; any other pattern falls back to a filtered scan,
 * which the ingest performs a handful of times.
 */
export function createIndexedQuadStore(source: QuadStore): QuadStore {
  const quads = source
    .getQuads(null, null, null, null)
    .map(
      (quad) =>
        factory.quad(
          copyTerm(quad.subject) as never,
          copyTerm(quad.predicate) as never,
          copyTerm(quad.object) as never,
          copyTerm(quad.graph) as never,
        ) as unknown as RdfQuad,
    );

  const bySubjectPredicate = new Map<string, RdfQuad[]>();
  const byPredicate = new Map<string, RdfQuad[]>();

  for (const quad of quads) {
    const subjectPredicate = `${quad.subject.value} ${quad.predicate.value}`;
    const existing = bySubjectPredicate.get(subjectPredicate);
    if (existing) existing.push(quad);
    else bySubjectPredicate.set(subjectPredicate, [quad]);

    const byPredicateEntry = byPredicate.get(quad.predicate.value);
    if (byPredicateEntry) byPredicateEntry.push(quad);
    else byPredicate.set(quad.predicate.value, [quad]);
  }

  return {
    get size(): number {
      return quads.length;
    },
    getQuads(
      subject: RdfTerm | null,
      predicate: RdfTerm | null,
      object: RdfTerm | null,
      graph: RdfTerm | null,
    ): RdfQuad[] {
      let candidates: RdfQuad[];
      if (subject && predicate) {
        candidates =
          bySubjectPredicate.get(`${subject.value} ${predicate.value}`) ?? [];
        if (!object && !graph) return candidates;
      } else if (predicate) {
        candidates = byPredicate.get(predicate.value) ?? [];
        if (!subject && !object && !graph) return candidates;
      } else {
        candidates = quads;
        if (!subject && !object && !graph) return candidates;
      }

      return candidates.filter(
        (quad) =>
          (!subject || quad.subject.equals(subject)) &&
          (!predicate || quad.predicate.equals(predicate)) &&
          (!object || quad.object.equals(object)) &&
          (!graph || quad.graph.equals(graph)),
      );
    },
  };
}
