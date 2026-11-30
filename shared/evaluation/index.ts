/**
 * Evaluation E2: every earlier state of the spatial data can be rebuilt from
 * provenance alone.
 *
 * The runner in `evaluation/e2` and the E2 tab of the spatial viewer use this
 * package. It reads no file and starts no service. The queries are in
 * `semantic/queries/evaluation/e2`.
 */

export {
  compareRows,
  resultRows,
  rowKey,
  type RowComparison,
} from "./compare.js";
export {
  DOMHOF_DAMAGE,
  expectedRows,
  NBW_SPANS,
  type StateHistory,
} from "./expected.js";
export {
  sparqlTermText,
  termText,
  tripleLines,
  tripleText,
  type SparqlJsonTerm,
} from "./rdf.js";
export { buildReport, renderReportMarkdown, shortTerm } from "./report.js";
export { timeOf, TimeParameterError, withTime } from "./time.js";
export type {
  DatasetVerification,
  E2Report,
  ResultRow,
  ScenarioId,
  ScenarioRecord,
  StepRecord,
  StepVerification,
} from "./types.js";
