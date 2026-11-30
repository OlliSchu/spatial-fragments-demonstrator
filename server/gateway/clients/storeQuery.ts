/** Runs SELECT queries directly in Oxigraph, without Comunica. */
import type { Store } from "oxigraph";

import type { RdfJsTerm } from "../domain/sparqlJson.js";

/** The rows of a SELECT query. Throws for another query form. */
export function selectRows(
  store: Store,
  source: string,
  baseIri: string,
): Array<Map<string, RdfJsTerm>> {
  const result = store.query(source, { base_iri: baseIri });
  if (!Array.isArray(result) || result.some((row) => !(row instanceof Map))) {
    throw new Error("The direct Oxigraph query did not return SELECT rows.");
  }
  return result as Array<Map<string, RdfJsTerm>>;
}
