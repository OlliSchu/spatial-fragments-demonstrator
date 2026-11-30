import type {
  DatasetVerification,
  E2Report,
  ResultRow,
  StepVerification,
} from "./types.js";

/**
 * The report of `npm run eval:e2`.
 *
 * `report.json` holds every row. `report.md` is the short summary for a
 * reader: one result per dataset, one line per step, and the differences of
 * each step that failed.
 */

export function buildReport(datasets: DatasetVerification[]): E2Report {
  return {
    passed: datasets.length > 0 && datasets.every((dataset) => dataset.passed),
    datasets,
  };
}

const PREFIXES: ReadonlyArray<readonly [string, string]> = [
  [":", "http://localhost:4000/scene/"],
  ["spot:", "https://w3id.org/spot#"],
  ["xsd:", "http://www.w3.org/2001/XMLSchema#"],
  ["gom:", "https://w3id.org/gom#"],
  ["spot-sg:", "https://w3id.org/spot/sg#"],
];

function compact(iri: string): string {
  for (const [prefix, namespace] of PREFIXES) {
    if (iri.startsWith(namespace)) return prefix + iri.slice(namespace.length);
  }
  return `<${iri}>`;
}

/** A term of a row in a short form for a reader. */
export function shortTerm(text: string): string {
  const iri = /^<(.*)>$/u.exec(text);
  if (iri) return compact(iri[1]!);
  return text.replace(
    /\^\^<([^>]*)>$/u,
    (_match, datatype: string) => `^^${compact(datatype)}`,
  );
}

function cell(text: string | undefined): string {
  return text === undefined ? "–" : shortTerm(text).replaceAll("|", "\\|");
}

function rowTable(rows: readonly ResultRow[], variables: readonly string[]) {
  return [
    `| ${variables.join(" | ")} |`,
    `| ${variables.map(() => "---").join(" | ")} |`,
    ...rows.map(
      (row) =>
        `| ${variables.map((variable) => cell(row[variable])).join(" | ")} |`,
    ),
  ];
}

function variablesOf(rows: readonly ResultRow[]): string[] {
  return [...new Set(rows.flatMap((row) => Object.keys(row)))];
}

function stepLine(step: StepVerification): string {
  return `| ${step.step} | ${step.label} | ${step.t ?? "missing"} | ${step.passed ? "pass" : "**fail**"} | ${step.expected.length} | ${step.actual.length} |`;
}

function stepDiff(step: StepVerification): string[] {
  const variables = variablesOf([...step.missing, ...step.unexpected]);
  const lines = [`#### Step ${step.step}: ${step.label}`, ""];
  if (step.missing.length > 0) {
    lines.push("Expected, but not in the result:", "");
    lines.push(...rowTable(step.missing, variables), "");
  }
  if (step.unexpected.length > 0) {
    lines.push("In the result, but not expected:", "");
    lines.push(...rowTable(step.unexpected, variables), "");
  }
  return lines;
}

export function renderReportMarkdown(report: E2Report): string {
  const lines = [
    "# Evaluation E2: report",
    "",
    "`npm run eval:e2` writes this file. For each step, the runner sends the query of the dataset to the gateway, which serves the export. `?t` is the end time of the activity of the step in the export. The runner compares the result with the expected snapshot of the step.",
    "",
    "| Dataset | Question | Result | Steps that pass |",
    "| --- | --- | --- | --- |",
    ...report.datasets.map(
      (dataset) =>
        `| ${dataset.title} | ${dataset.question} | ${dataset.passed ? "pass" : "**fail**"} | ${dataset.steps.filter((step) => step.passed).length} of ${dataset.steps.length} |`,
    ),
    "",
  ];
  for (const dataset of report.datasets) {
    lines.push(
      `## ${dataset.title}`,
      "",
      `Query: \`${dataset.query}\``,
      "",
      "| Step | Label | ?t | Result | Expected rows | Result rows |",
      "| --- | --- | --- | --- | --- | --- |",
      ...dataset.steps.map(stepLine),
      "",
    );
    const failed = dataset.steps.filter((step) => !step.passed);
    if (failed.length > 0) {
      lines.push("### Differences", "");
      for (const step of failed) lines.push(...stepDiff(step));
    }
  }
  return `${lines.join("\n").trimEnd()}\n`;
}
