/** Evaluates a SPARQL query over the store of the gateway. */
import type { Store } from "oxigraph";

import {
  askQuery,
  constructQuery,
  selectQuery,
} from "../clients/queryEngine.js";
import { postSelectQuery } from "../clients/sparqlEndpoint.js";
import { selectRows } from "../clients/storeQuery.js";
import {
  joinedQuery,
  parseServiceBindJoin,
  parseUpstreamResult,
  probeQuery,
  requestsServiceBindJoin,
  serviceInputValues,
  upstreamQuery,
  type ServiceBindJoin,
} from "../domain/serviceBindJoin.js";
import { selectResultJson } from "../domain/sparqlJson.js";
import type { SparqlOperation } from "../domain/sparqlOperation.js";

const SPARQL_JSON = "application/sparql-results+json";

/** A query result, ready for the HTTP response. */
export type QueryResult =
  | { status: 200; contentType: string; json: unknown }
  | { status: number; contentType: string; text: string };

function jsonResult(json: unknown): QueryResult {
  return { status: 200, contentType: SPARQL_JSON, json };
}

/** A SELECT query that Oxigraph answers without Comunica. */
function storeSelect(store: Store, source: string, baseIri: string) {
  return jsonResult(selectResultJson(selectRows(store, source, baseIri)));
}

/** The IRIs that the bind variable has in the rest of the query. */
function serviceInputIris(
  rows: ReturnType<typeof selectRows>,
  variable: string,
) {
  return rows.map((row) => {
    const term = row.get(variable);
    if (!term || term.termType !== "NamedNode") {
      throw new Error(`The SERVICE input ?${variable} is not bound to an IRI.`);
    }
    return term.value;
  });
}

/**
 * Evaluates a query with the optimized bind join. The SERVICE block runs
 * once, and the store joins its result.
 */
async function evaluateServiceBindJoin(
  store: Store,
  join: ServiceBindJoin,
  baseIri: string,
): Promise<QueryResult> {
  let serviceInput = "";
  if (join.bindVariable) {
    const probe = probeQuery(join);
    const rows = selectRows(store, probe, baseIri);
    if (rows.length === 0) return storeSelect(store, probe, baseIri);
    serviceInput = serviceInputValues(
      join.bindVariable,
      serviceInputIris(rows, join.bindVariable),
    );
  }
  const upstream = await postSelectQuery(
    join.endpoint,
    upstreamQuery(join, serviceInput),
  );
  if (!upstream.ok) {
    return {
      status: upstream.status,
      contentType: upstream.contentType ?? SPARQL_JSON,
      text: upstream.body,
    };
  }
  const joined = joinedQuery(join, parseUpstreamResult(upstream.body));
  return storeSelect(store, joined, baseIri);
}

export async function evaluateQuery(
  store: Store,
  source: string,
  operation: Extract<SparqlOperation, { kind: "query" }>,
  baseIri: string,
): Promise<QueryResult> {
  if (operation.form === "select" && requestsServiceBindJoin(source)) {
    return evaluateServiceBindJoin(
      store,
      parseServiceBindJoin(source),
      baseIri,
    );
  }
  if (operation.form === "ask") {
    return jsonResult({
      head: {},
      boolean: await askQuery(store, source, baseIri),
    });
  }
  if (operation.form === "construct" || operation.form === "describe") {
    return {
      status: 200,
      contentType: "application/n-quads",
      text: await constructQuery(store, source, baseIri),
    };
  }
  return jsonResult(await selectQuery(store, source, baseIri));
}
