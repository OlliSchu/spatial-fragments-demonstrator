import type { Quad } from "oxigraph";

const LABEL_PREDICATES = [
  "http://www.w3.org/2000/01/rdf-schema#label",
  "http://purl.org/dc/terms/title",
  "http://www.w3.org/2004/02/skos/core#prefLabel",
  "http://xmlns.com/foaf/0.1/name",
  "http://schema.org/name",
];

/** Picks the best human label for a resource from its own statements. */
export function resourceLabel(quads: Quad[]): string | undefined {
  for (const predicate of LABEL_PREDICATES) {
    for (const quad of quads) {
      if (
        quad.predicate.value === predicate &&
        quad.object.termType === "Literal" &&
        quad.object.value.trim()
      ) {
        return quad.object.value;
      }
    }
  }
  return undefined;
}
