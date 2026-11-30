import type { Quad, Term } from "@rdfjs/types";

const XSD_STRING = "http://www.w3.org/2001/XMLSchema#string";

/**
 * A term in N-Triples syntax, with RDF 1.2 triple terms.
 *
 * Two equal terms always give the same text. The comparisons of E2 use this
 * text as the identity of a term, so a triple from Oxigraph and the same
 * triple from Comunica compare equal.
 */
export function termText(term: Term): string {
  switch (term.termType) {
    case "NamedNode":
      return `<${term.value}>`;
    case "BlankNode":
      return `_:${term.value}`;
    case "Literal": {
      const lexical = JSON.stringify(term.value);
      if (term.language) return `${lexical}@${term.language}`;
      if (term.datatype.value === XSD_STRING) return lexical;
      return `${lexical}^^<${term.datatype.value}>`;
    }
    case "Quad":
      return `<<( ${termText(term.subject)} ${termText(term.predicate)} ${termText(term.object)} )>>`;
    case "Variable":
      return `?${term.value}`;
    case "DefaultGraph":
      return "";
  }
}

/** A triple as one N-Triples line. The graph is not part of it. */
export function tripleText(quad: Quad): string {
  return `${termText(quad.subject)} ${termText(quad.predicate)} ${termText(quad.object)} .`;
}

/** The triples of a dataset as sorted, unique N-Triples lines. */
export function tripleLines(quads: Iterable<Quad>): string[] {
  return [...new Set([...quads].map(tripleText))].sort();
}

/** One value of a SPARQL JSON result row. */
export interface SparqlJsonTerm {
  type: "uri" | "literal" | "typed-literal" | "bnode" | "triple";
  value: string | { subject: unknown; predicate: unknown; object: unknown };
  datatype?: string;
  "xml:lang"?: string;
}

/**
 * A term of a SPARQL JSON result in N-Triples syntax. The text is the same
 * as `termText` gives for the same term.
 */
export function sparqlTermText(term: SparqlJsonTerm): string {
  const value = typeof term.value === "string" ? term.value : "";
  switch (term.type) {
    case "uri":
      return `<${value}>`;
    case "bnode":
      return `_:${value}`;
    case "triple":
      return JSON.stringify(term.value);
    default: {
      const lexical = JSON.stringify(value);
      if (term["xml:lang"]) return `${lexical}@${term["xml:lang"]}`;
      if (!term.datatype || term.datatype === XSD_STRING) return lexical;
      return `${lexical}^^<${term.datatype}>`;
    }
  }
}
