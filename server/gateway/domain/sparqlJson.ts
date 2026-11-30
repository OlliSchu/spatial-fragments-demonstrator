/** The terms and results of the SPARQL 1.1 Query Results JSON format. */

export type SparqlJsonBindingValue = {
  type: "uri" | "bnode" | "literal";
  value: string;
  datatype?: string;
  "xml:lang"?: string;
};

export type SparqlJsonSelectResult = {
  head?: { vars?: string[] };
  results?: { bindings?: Array<Record<string, SparqlJsonBindingValue>> };
};

/** A SELECT result that the gateway sends. */
export interface SelectResultJson {
  head: { vars: string[] };
  results: { bindings: Array<Record<string, unknown>> };
}

/** An RDF/JS term, as Oxigraph and Comunica give it. */
export type RdfJsTerm = {
  termType: string;
  value: string;
  language?: string;
  datatype?: { value: string };
  subject?: RdfJsTerm;
  predicate?: RdfJsTerm;
  object?: RdfJsTerm;
};

/** One RDF/JS term as a SPARQL JSON term. A triple term is nested. */
export function sparqlJsonTerm(term: RdfJsTerm): Record<string, unknown> {
  if (term.termType === "NamedNode") {
    return { type: "uri", value: term.value };
  }
  if (term.termType === "BlankNode") {
    return { type: "bnode", value: term.value };
  }
  if (term.termType === "Literal") {
    return {
      type: "literal",
      value: term.value,
      ...(term.language ? { "xml:lang": term.language } : {}),
      ...(!term.language && term.datatype?.value
        ? { datatype: term.datatype.value }
        : {}),
    };
  }
  if (term.termType === "Quad") {
    return {
      type: "triple",
      value: {
        subject: sparqlJsonTerm(term.subject!),
        predicate: sparqlJsonTerm(term.predicate!),
        object: sparqlJsonTerm(term.object!),
      },
    };
  }
  return { type: "literal", value: term.value };
}

/**
 * Rows of RDF/JS terms as a SELECT result. The variables keep the order in
 * which they first occur.
 */
export function selectResultJson(
  rows: Iterable<Iterable<[string, RdfJsTerm]>>,
): SelectResultJson {
  const variables: string[] = [];
  const bindings: Array<Record<string, unknown>> = [];
  for (const row of rows) {
    const binding: Record<string, unknown> = {};
    for (const [variable, term] of row) {
      if (!variables.includes(variable)) variables.push(variable);
      binding[variable] = sparqlJsonTerm(term);
    }
    bindings.push(binding);
  }
  return { head: { vars: variables }, results: { bindings } };
}

/** One SPARQL JSON term as a term of a VALUES block. */
export function sparqlValuesTerm(
  term: SparqlJsonBindingValue | undefined,
): string {
  if (!term) return "UNDEF";
  if (term.type === "uri") {
    if (/[\s<>"{}|^`\\]/u.test(term.value)) {
      throw new Error("The SERVICE result contains an invalid IRI.");
    }
    return `<${term.value}>`;
  }
  if (term.type !== "literal") {
    throw new Error(
      "The optimized SERVICE join accepts only IRI and literal bindings.",
    );
  }
  const lexicalForm = JSON.stringify(term.value);
  if (term["xml:lang"]) {
    if (!/^[a-z]+(?:-[a-z0-9]+)*$/iu.test(term["xml:lang"])) {
      throw new Error("The SERVICE result contains an invalid language tag.");
    }
    return `${lexicalForm}@${term["xml:lang"]}`;
  }
  if (term.datatype) {
    if (/[\s<>"{}|^`\\]/u.test(term.datatype)) {
      throw new Error("The SERVICE result contains an invalid datatype IRI.");
    }
    return `${lexicalForm}^^<${term.datatype}>`;
  }
  return lexicalForm;
}

/** Makes sure that a parsed value is a SELECT result with valid variables. */
export function validateSelectResult(value: unknown): SparqlJsonSelectResult {
  if (!value || typeof value !== "object") {
    throw new Error("The SERVICE did not return a SPARQL SELECT result.");
  }
  const result = value as SparqlJsonSelectResult;
  if (
    !Array.isArray(result.head?.vars) ||
    !Array.isArray(result.results?.bindings)
  ) {
    throw new Error("The SERVICE did not return a SPARQL SELECT result.");
  }
  if (
    result.head.vars.some(
      (variable) => !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(variable),
    )
  ) {
    throw new Error("The SERVICE result contains an invalid variable name.");
  }
  return result;
}
