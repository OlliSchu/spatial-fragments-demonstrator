/**
 * The records of the BCF event derivation, for evaluation E3.
 */

/** One BCF event, in the form `GET .../topics/{guid}/events` returns it. */
export interface BcfEventRecord {
  date: string;
  author: string;
  actions: Array<{ type: string; value: string | null }>;
}

/** One value of a SPARQL JSON result row. */
export interface SparqlTerm {
  type: "uri" | "literal" | "bnode" | "triple";
  value: string;
  datatype?: string;
  "xml:lang"?: string;
}

export type SparqlRow = Record<string, SparqlTerm | undefined>;
