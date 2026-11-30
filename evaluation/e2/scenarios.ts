import { readFile } from "node:fs/promises";
import path from "node:path";

import type { ScenarioId } from "#shared/evaluation/index.js";

/**
 * The scenarios of E2, read from `evaluation/e2/scenarios/<id>`.
 *
 * Each folder has a `scenario.json`, the update that prepares the base state
 * of the oracle, and one SPARQL Update file for each step. A step names the
 * activity of the export that makes it, and the agent and the sources that
 * the scenario expects for it. The values come from the files, not from this
 * code.
 */

export interface ScenarioStep {
  id: number;
  label: string;
  /** The IRI of the activity in the export. */
  activity: string;
  /** The IRI of the agent that the scenario expects. */
  agent: string;
  /** The sources (`prov:used`) that the scenario expects. */
  used?: string[];
  /** The SPARQL Update that gives the expected state, relative to the folder. */
  update: string;
}

export interface ScenarioDefinition {
  id: ScenarioId;
  title: string;
  question: string;
  /** The project folder in `data/`. */
  project: string;
  /** The scene files of the project that the oracle starts from. */
  authored: string[];
  /** The update that prepares the base state of the oracle. */
  base: string;
  /** The query of the scenario, relative to the repository. */
  query: string;
  steps: ScenarioStep[];
}

export const SCENARIO_IDS: readonly ScenarioId[] = ["domhof", "nbw"];

export async function readScenario(
  scenariosDir: string,
  id: ScenarioId,
): Promise<{ definition: ScenarioDefinition; folder: string }> {
  const folder = path.join(scenariosDir, id);
  const definition = JSON.parse(
    await readFile(path.join(folder, "scenario.json"), "utf8"),
  ) as ScenarioDefinition;
  if (definition.id !== id) {
    throw new Error(
      `${folder}/scenario.json names the scenario "${definition.id}".`,
    );
  }
  return { definition, folder };
}
