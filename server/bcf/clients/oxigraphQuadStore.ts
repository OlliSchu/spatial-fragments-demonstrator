import type { Store } from "oxigraph";
import type {
  QuadStore,
  RdfQuad,
  RdfTerm,
} from "@spot-demonstrator/spatial-core";

/**
 * Presents an Oxigraph store through the `QuadStore` interface that
 * `spatial-core` and `bcf-projection` read.
 *
 * The adapter keeps both packages free of a triple-store dependency, which is
 * what allows the ingest to change stores without touching the resolver.
 */
export function createOxigraphQuadStore(store: Store): QuadStore {
  return {
    get size(): number {
      return store.size;
    },
    getQuads(
      subject: RdfTerm | null,
      predicate: RdfTerm | null,
      object: RdfTerm | null,
      graph: RdfTerm | null,
    ): RdfQuad[] {
      return store.match(
        subject as never,
        predicate as never,
        object as never,
        graph as never,
      ) as unknown as RdfQuad[];
    },
  };
}
