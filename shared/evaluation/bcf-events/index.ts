/**
 * The derivation of BCF events from provenance, for evaluation E3.
 *
 * Evaluation E2 does not use this module. Import it as
 * `#shared/evaluation/bcf-events/index.js`.
 */

export { eventsFromRows } from "./events.js";
export type { BcfEventRecord, SparqlRow, SparqlTerm } from "./types.js";
