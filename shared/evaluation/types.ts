/**
 * The records of evaluation E2.
 *
 * The runner in `evaluation/e2` writes a `ScenarioRecord` as `steps.json`, next to
 * the expected snapshot of each step, and an `E2Report` as `report.json`. The
 * spatial viewer reads the same files. It runs no verification of its own.
 */

export type ScenarioId = "domhof" | "nbw";

/** One step of a scenario: an activity of the export. */
export interface StepRecord {
  id: number;
  label: string;
  /** The activity in the export that makes the step. */
  activity: string;
  /** The agent that the scenario expects for the activity. */
  agent: string;
  /** The sources (`prov:used`) that the scenario expects, if any. */
  used?: string[];
  /**
   * The end time of the activity in the export. It is the value of `?t` for
   * the step. Undefined when the export lacks the activity.
   */
  timestamp?: string;
  /** The SPARQL Update file that gives the expected state, relative to the repository. */
  update: string;
  /** The file name of the expected snapshot after the step. */
  dump: string;
  tripleCount: number;
}

/** `evaluation/e2/fixtures/<scenario>/steps.json`. */
export interface ScenarioRecord {
  id: ScenarioId;
  title: string;
  question: string;
  /** The export that the run read, relative to the repository. */
  export: string;
  /** The project folder in `data/`. The viewer switches the gateway to it. */
  project: string;
  /** The query file, relative to the repository. */
  query: string;
  /** The snapshot before the first step. */
  base: { dump: string; tripleCount: number };
  steps: StepRecord[];
}

/**
 * One result row. Each variable maps to the term in N-Triples syntax. An
 * unbound variable has no key.
 */
export type ResultRow = Record<string, string>;

/** The verification of one step. */
export interface StepVerification {
  step: number;
  label: string;
  /** The value of `?t`: the end time of the activity of the step. */
  t?: string;
  passed: boolean;
  /** The rows that the expected snapshot of the step gives. */
  expected: ResultRow[];
  /** The rows of the query. */
  actual: ResultRow[];
  /** Expected, but not in the result. */
  missing: ResultRow[];
  /** In the result, but not expected. */
  unexpected: ResultRow[];
}

export interface DatasetVerification {
  id: ScenarioId;
  title: string;
  question: string;
  query: string;
  project: string;
  /** True when every step passed. */
  passed: boolean;
  steps: StepVerification[];
}

/** `evaluation/e2/report.json`. */
export interface E2Report {
  passed: boolean;
  datasets: DatasetVerification[];
}
