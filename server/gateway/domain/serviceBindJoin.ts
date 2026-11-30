/**
 * The optimized bind join of a SELECT query with one SERVICE block.
 *
 * A query that contains the marker `# @single-service-bind-join@` sends its
 * SERVICE block once, and joins the result in the store as a VALUES block.
 * With `# @service-bind: x@`, the block first gets the IRIs that `?x` has in
 * the rest of the query. These functions only rewrite the query text.
 */
import {
  sparqlValuesTerm,
  validateSelectResult,
  type SparqlJsonSelectResult,
} from "./sparqlJson.js";

const SINGLE_SERVICE_BIND_JOIN_MARKER = "# @single-service-bind-join@";
const SERVICE_BIND_VARIABLE_PATTERN =
  /# @service-bind:\s*([A-Za-z_][A-Za-z0-9_]*)@/u;

/** The parts of a query around its one SERVICE block. */
export interface ServiceBindJoin {
  source: string;
  /** The endpoint of the SERVICE block. */
  endpoint: string;
  /** The variable whose IRIs go into the block, if the query names one. */
  bindVariable?: string;
  selectIndex: number;
  serviceIndex: number;
  openingBrace: number;
  closingBrace: number;
}

/** True when the query asks for the optimized bind join. */
export function requestsServiceBindJoin(source: string): boolean {
  return source.includes(SINGLE_SERVICE_BIND_JOIN_MARKER);
}

/** The index of the brace that closes the brace at `openingBrace`. */
export function matchingBrace(source: string, openingBrace: number): number {
  let depth = 0;
  let quote: '"' | "'" | null = null;
  let escaped = false;
  for (let index = openingBrace; index < source.length; index += 1) {
    const character = source[index]!;
    if (quote) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === quote) quote = null;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
    } else if (character === "{") {
      depth += 1;
    } else if (character === "}" && --depth === 0) {
      return index;
    }
  }
  return -1;
}

/** Finds the one SERVICE block of a SELECT query. */
export function parseServiceBindJoin(source: string): ServiceBindJoin {
  const services = [...source.matchAll(/\bSERVICE\s*<([^>]+)>\s*\{/giu)];
  const select = /\bSELECT\b/iu.exec(source);
  if (services.length !== 1 || !select) {
    throw new Error(
      "The optimized bind join accepts exactly one SERVICE block in a SELECT query.",
    );
  }
  const service = services[0]!;
  const openingBrace = source.indexOf("{", service.index);
  const closingBrace = matchingBrace(source, openingBrace);
  if (closingBrace < 0) {
    throw new Error("The optimized SERVICE block is not closed.");
  }
  const bindVariable = SERVICE_BIND_VARIABLE_PATTERN.exec(source)?.[1];
  return {
    source,
    endpoint: service[1]!,
    ...(bindVariable ? { bindVariable } : {}),
    selectIndex: select.index,
    serviceIndex: service.index,
    openingBrace,
    closingBrace,
  };
}

/** The query with the SERVICE block replaced by a VALUES block. */
function withoutService(join: ServiceBindJoin, replacement: string): string {
  return `${join.source.slice(0, join.serviceIndex)}${replacement}${join.source.slice(
    join.closingBrace + 1,
  )}`;
}

/** The query without the SERVICE block. It finds the input of the block. */
export function probeQuery(join: ServiceBindJoin): string {
  return withoutService(join, "VALUES ?__serviceProbe { true }");
}

/** The VALUES row that gives the block its input IRIs. */
export function serviceInputValues(
  variable: string,
  iris: Iterable<string>,
): string {
  const terms = new Set<string>();
  for (const iri of iris) {
    terms.add(sparqlValuesTerm({ type: "uri", value: iri }));
  }
  return `VALUES ?${variable} { ${[...terms].join(" ")} }\n`;
}

/** The query that the SERVICE endpoint receives. */
export function upstreamQuery(
  join: ServiceBindJoin,
  serviceInput: string,
): string {
  return `${join.source.slice(0, join.selectIndex)}SELECT * WHERE {${serviceInput}${join.source.slice(
    join.openingBrace + 1,
    join.closingBrace,
  )}}`;
}

/** Parses the response body of the SERVICE endpoint. */
export function parseUpstreamResult(body: string): SparqlJsonSelectResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch (error) {
    throw new Error("The SERVICE returned invalid SPARQL JSON.", {
      cause: error,
    });
  }
  return validateSelectResult(parsed);
}

/** The query with the result of the SERVICE block as a VALUES block. */
export function joinedQuery(
  join: ServiceBindJoin,
  result: SparqlJsonSelectResult,
): string {
  const variables = result.head!.vars!;
  if (variables.length === 0) {
    throw new Error("The SERVICE result does not declare any variables.");
  }
  const rows = result
    .results!.bindings!.map(
      (binding) =>
        `(${variables.map((variable) => sparqlValuesTerm(binding[variable])).join(" ")})`,
    )
    .join("\n");
  const values = `VALUES (${variables.map((variable) => `?${variable}`).join(" ")}) {\n${rows}\n}`;
  return withoutService(join, values);
}
