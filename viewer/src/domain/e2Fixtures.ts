import {
  compareRows,
  sparqlTermText,
  timeOf,
  type DatasetVerification,
  type E2Report,
  type ResultRow,
  type ScenarioRecord,
  type StepRecord,
  type StepVerification,
} from "#shared/evaluation/index.js";

/**
 * The files that `npm run eval:e2` writes, for the E2 tab.
 *
 * The tab runs the query of the repository against the gateway. It takes the
 * steps, the snapshots, and the verdicts from these files. It has no
 * verification of its own: the comparison with the report uses the function
 * of the runner.
 */

const stepsFiles = import.meta.glob(
  "../../../evaluation/e2/fixtures/*/steps.json",
  {
    eager: true,
    import: "default",
  },
) as Record<string, ScenarioRecord>;

const snapshotFiles = import.meta.glob(
  "../../../evaluation/e2/fixtures/*/*.nq",
  {
    query: "?raw",
    import: "default",
  },
) as Record<string, () => Promise<string>>;

const reportFiles = import.meta.glob("../../../evaluation/e2/report.json", {
  eager: true,
  import: "default",
}) as Record<string, E2Report>;

const FIXTURES = "../../../evaluation/e2/fixtures";

/** The steps of a scenario folder, or undefined before the first run. */
export function scenarioRecord(folder: string): ScenarioRecord | undefined {
  return stepsFiles[`${FIXTURES}/${folder}/steps.json`];
}

/** The verification of a scenario in the last report. */
export function datasetVerification(
  folder: string,
): DatasetVerification | undefined {
  return Object.values(reportFiles)[0]?.datasets.find(
    (dataset) => dataset.id === folder,
  );
}

/**
 * The step whose state the query asks for: the last step at or before the
 * time of `?t`. Undefined if `?t` is before the first step.
 */
export function stepAt(
  record: ScenarioRecord,
  query: string,
): StepRecord | undefined {
  const time = timeOf(query);
  if (!time) return undefined;
  const at = Date.parse(time);
  return [...record.steps]
    .reverse()
    .find((step) => step.timestamp && Date.parse(step.timestamp) <= at);
}

/** The N-Triples text of the snapshot after a step. */
export async function snapshotOf(
  folder: string,
  step: StepRecord,
): Promise<string> {
  const load = snapshotFiles[`${FIXTURES}/${folder}/${step.dump}`];
  if (!load)
    throw new Error(`The snapshot ${step.dump} of ${folder} is missing.`);
  return load();
}

interface ViewerTerm {
  termType: string;
  value?: string;
  language?: string;
  datatype?: { value?: string };
}

/** One row of the viewer, in the form of the report. */
function reportRow(row: ReadonlyMap<string, ViewerTerm>): ResultRow {
  const result: ResultRow = {};
  for (const [variable, term] of row) {
    if (term.value === undefined) continue;
    result[variable] = sparqlTermText({
      type:
        term.termType === "NamedNode"
          ? "uri"
          : term.termType === "BlankNode"
            ? "bnode"
            : "literal",
      value: term.value,
      ...(term.datatype?.value ? { datatype: term.datatype.value } : {}),
      ...(term.language ? { "xml:lang": term.language } : {}),
    });
  }
  return result;
}

/**
 * Whether the rows on screen equal the rows of the report for the step. The
 * comparison only holds for the query text of the repository.
 */
export function sameAsReport(
  rows: ReadonlyArray<ReadonlyMap<string, ViewerTerm>>,
  verification: StepVerification,
): boolean {
  return compareRows(verification.actual, rows.map(reportRow)).equal;
}
