import type { RdfTermLike } from "./rdf-format.js";

/** One term of a SPARQL 1.2 query result in the JSON format. */
export type SparqlJsonTerm = {
  type: "uri" | "bnode" | "literal" | "triple";
  value:
    | string
    | {
        subject: SparqlJsonTerm;
        predicate: SparqlJsonTerm;
        object: SparqlJsonTerm;
      };
  datatype?: string;
  "xml:lang"?: string;
};

/** A SELECT result in the SPARQL JSON format. */
export type SparqlJsonBindings = {
  head?: { vars?: string[] };
  results: { bindings: Array<Record<string, SparqlJsonTerm>> };
};

/** One result row: the variable name without "?" and its term. */
export type BindingRow = Map<string, RdfTermLike>;

/** Converts a term of a SPARQL JSON result into an RDF term. */
export function termFromJson(term: SparqlJsonTerm): RdfTermLike {
  if (term.type === "uri")
    return { termType: "NamedNode", value: String(term.value) };
  if (term.type === "bnode")
    return { termType: "BlankNode", value: String(term.value) };
  if (term.type === "literal") {
    return {
      termType: "Literal",
      value: String(term.value),
      language: term["xml:lang"],
      datatype: term.datatype
        ? { termType: "NamedNode", value: term.datatype }
        : undefined,
    };
  }
  const triple = term.value as {
    subject: SparqlJsonTerm;
    predicate: SparqlJsonTerm;
    object: SparqlJsonTerm;
  };
  return {
    termType: "Quad",
    subject: termFromJson(triple.subject),
    predicate: termFromJson(triple.predicate),
    object: termFromJson(triple.object),
  };
}

/** Converts the rows of a SPARQL JSON SELECT result. */
export function rowsFromJson(result: SparqlJsonBindings): BindingRow[] {
  return result.results.bindings.map(
    (binding) =>
      new Map(
        Object.entries(binding).map(([variable, term]) => [
          variable,
          termFromJson(term),
        ]),
      ),
  );
}

/**
 * The columns of a result table.
 *
 * The declared variables keep the order of the SELECT clause. A variable that
 * only the rows name, for example from `SELECT *`, comes after them.
 */
export function resultVariables(
  rows: BindingRow[],
  declared: readonly string[] = [],
): string[] {
  return [...new Set([...declared, ...rows.flatMap((row) => [...row.keys()])])];
}

/**
 * The variables of the SELECT clause, in their order.
 *
 * A JSON result does not have to list `head.vars` in the order of the query.
 * The table uses this order instead. An alias `(<expression> AS ?name)` gives
 * its name only. `SELECT *` and a query without SELECT give an empty list.
 */
export function selectedVariables(query: string): string[] {
  const body = query
    .replace(/<[^>\s]*>/g, " ")
    .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, " ")
    .replace(/#[^\n]*/g, " ");
  const clause = body.match(
    /\bSELECT\b(?:\s+(?:DISTINCT|REDUCED))?([\s\S]*?)(?:\bWHERE\b|\{|\bFROM\b)/i,
  )?.[1];
  if (!clause) return [];
  let projection = clause;
  // Inner parentheses first, so that an alias keeps only its own name.
  for (let previous = ""; previous !== projection;) {
    previous = projection;
    projection = projection.replace(
      /\(([^()]*)\)/g,
      (_, inner: string) => inner.match(/\bAS\s+([?$]\w+)\s*$/i)?.[1] ?? " ",
    );
  }
  return [
    ...new Set(
      [...projection.matchAll(/[?$](\w+)/g)].map((match) => match[1]!),
    ),
  ];
}
