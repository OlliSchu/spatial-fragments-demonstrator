/** Runs SPARQL queries with Comunica over the Oxigraph store. */
import { fileURLToPath } from "node:url";

import { QueryEngineFactory } from "@comunica/query-sparql";
import { Store, type Quad } from "oxigraph";

import {
  selectResultJson,
  type RdfJsTerm,
  type SelectResultJson,
} from "../domain/sparqlJson.js";

const engine = await new QueryEngineFactory().create({
  configPath: fileURLToPath(
    new URL("../config/query-engine.json", import.meta.url),
  ),
});

type MatchTerm = { termType: string } | null | undefined;

/**
 * The store as Comunica reads it, without patterns that cannot match.
 *
 * A query can bind a variable to a literal and then use it as a subject, for
 * example `OPTIONAL { ?object skos:prefLabel ?label }` where `?object` is
 * sometimes a literal. That is valid SPARQL, and the answer is no match.
 * Oxigraph throws for such a pattern instead, and Comunica emits the error on
 * a stream that nothing listens to, so the error stopped the gateway process.
 */
function matchableSource(store: Store) {
  return {
    match(
      subject: MatchTerm,
      predicate: MatchTerm,
      object: MatchTerm,
      graph: MatchTerm,
    ) {
      if (
        subject?.termType === "Literal" ||
        (predicate &&
          predicate.termType !== "NamedNode" &&
          predicate.termType !== "Variable") ||
        graph?.termType === "Literal" ||
        graph?.termType === "Quad"
      ) {
        return [];
      }
      return store.match(
        subject as never,
        predicate as never,
        object as never,
        graph as never,
      );
    },
  };
}

function contextOf(store: Store, baseIri: string) {
  return {
    baseIRI: baseIri,
    sources: [
      { type: "rdfjs" as const, value: matchableSource(store) as never },
    ],
  };
}

/** The answer of an ASK query. */
export function askQuery(
  store: Store,
  source: string,
  baseIri: string,
): Promise<boolean> {
  return engine.queryBoolean(source, contextOf(store, baseIri));
}

/** The result of a CONSTRUCT or DESCRIBE query, as N-Quads. */
export async function constructQuery(
  store: Store,
  source: string,
  baseIri: string,
): Promise<string> {
  const stream = await engine.queryQuads(source, contextOf(store, baseIri));
  const quads: Quad[] = [];
  for await (const quad of stream) {
    quads.push(quad as unknown as Quad);
  }
  return new Store(quads).dump({ format: "application/n-quads" });
}

/** The result of a SELECT query, in the SPARQL JSON format. */
export async function selectQuery(
  store: Store,
  source: string,
  baseIri: string,
): Promise<SelectResultJson> {
  const stream = await engine.queryBindings(source, contextOf(store, baseIri));
  const rows: Array<Array<[string, RdfJsTerm]>> = [];
  for await (const bindings of stream) {
    rows.push(
      [...bindings].map(([variable, term]) => [
        variable.value,
        term as unknown as RdfJsTerm,
      ]),
    );
  }
  return selectResultJson(rows);
}
