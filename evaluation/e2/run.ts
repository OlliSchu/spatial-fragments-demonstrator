#!/usr/bin/env node
/**
 * `npm run eval:e2`: evaluates the graph of each project in `data/` and
 * writes the report.
 *
 *   evaluation/e2/fixtures/<scenario>/steps.json, base.nq, and step-<n>.nq
 *   evaluation/e2/report.json and evaluation/e2/report.md
 *
 * The command needs no running service. It starts its own graph gateway for
 * each scenario. The exit code is 1 when a dataset fails.
 */

import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildReport,
  renderReportMarkdown,
  type DatasetVerification,
  type ScenarioId,
} from "#shared/evaluation/index.js";

import { runScenario } from "./runScenario.js";
import { readScenario, SCENARIO_IDS } from "./scenarios.js";

const REPOSITORY_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const EVAL_DIR = path.join(REPOSITORY_ROOT, "evaluation", "e2");

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

async function main(): Promise<void> {
  const log = (message: string) => console.log(message);
  const domainStateQuery = await readFile(
    path.join(
      REPOSITORY_ROOT,
      "semantic/queries/evaluation/e2/domain-state.rq",
    ),
    "utf8",
  );
  const dataRoot = path.join(REPOSITORY_ROOT, "data");
  const verifications: DatasetVerification[] = [];
  for (const id of SCENARIO_IDS as ScenarioId[]) {
    const { definition, folder } = await readScenario(
      path.join(EVAL_DIR, "scenarios"),
      id,
    );
    const run = await runScenario({
      repositoryRoot: REPOSITORY_ROOT,
      dataRoot,
      definition,
      folder,
      domainStateQuery,
      log,
    });
    const fixturesDir = path.join(EVAL_DIR, "fixtures", id);
    await rm(fixturesDir, { recursive: true, force: true });
    await mkdir(fixturesDir, { recursive: true });
    for (const [file, text] of run.snapshots) {
      await writeFile(path.join(fixturesDir, file), text);
    }
    await writeFile(path.join(fixturesDir, "steps.json"), json(run.record));
    verifications.push(run.verification);
  }

  const report = buildReport(verifications);
  await writeFile(path.join(EVAL_DIR, "report.json"), json(report));
  await writeFile(
    path.join(EVAL_DIR, "report.md"),
    renderReportMarkdown(report),
  );
  for (const dataset of report.datasets) {
    const passed = dataset.steps.filter((step) => step.passed).length;
    log(
      `E2 ${dataset.title}: ${dataset.passed ? "pass" : "FAIL"} (${passed} of ${dataset.steps.length} steps)`,
    );
  }
  log("See evaluation/e2/report.md.");
  if (!report.passed) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? (error.stack ?? error.message) : error,
  );
  process.exitCode = 2;
});
