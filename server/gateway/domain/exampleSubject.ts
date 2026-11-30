import { namedNode, type Store } from "oxigraph";

const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";

/**
 * The classes that make a good entry point into the graph. A reader who
 * arrives at the landing page wants a project or a topic, not whichever
 * identifier happens to sort first.
 */
const EXAMPLE_CLASSES = [
  "https://w3id.org/bcfOWL#Project",
  "https://w3id.org/bcfOWL#Topic",
  "https://w3id.org/spot#AssetSpace",
];

/** The lowest named subject below the public base IRI, of the given quads. */
function lowestLocalSubject(
  quads: Iterable<{ subject: { termType: string; value: string } }>,
  publicBaseIri: string,
): string | undefined {
  let best: string | undefined;
  for (const quad of quads) {
    const iri = quad.subject.value;
    if (
      quad.subject.termType === "NamedNode" &&
      iri.startsWith(publicBaseIri) &&
      iri !== publicBaseIri &&
      (best === undefined || iri < best)
    ) {
      best = iri;
    }
  }
  return best;
}

/**
 * Picks one identifier below the public base IRI, so the landing page can link
 * into the graph. A well-known class wins. Within one class the lowest IRI
 * wins, which keeps the link stable for a given dataset instead of depending
 * on statement order.
 */
export function exampleSubject(
  store: Store,
  publicBaseIri: string,
): string | undefined {
  for (const className of EXAMPLE_CLASSES) {
    const best = lowestLocalSubject(
      store.match(null, namedNode(RDF_TYPE), namedNode(className), null),
      publicBaseIri,
    );
    if (best) return best;
  }
  return lowestLocalSubject(store.match(null, null, null, null), publicBaseIri);
}
