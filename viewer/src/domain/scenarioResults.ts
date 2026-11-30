import type { BindingRow } from "../lib/sparql/index.js";

import type { DemoScenario } from "./scenarioCatalog.js";

/** One result of a query scenario, as the tab lists it. */
export interface ScenarioResult {
  entityId: string;
  distance?: number;
  note?: string;
}

/**
 * The results of a query scenario, one per result space, in the order of the
 * rows. A space that several rows name is listed once, with the values of its
 * first row: the query orders its rows, for example by distance.
 */
export function scenarioResults(
  rows: readonly BindingRow[],
  scenario: Pick<DemoScenario, "distanceVariable" | "noteVariable">,
  resultEntitiesOf: (row: BindingRow) => readonly string[],
): ScenarioResult[] {
  const results: ScenarioResult[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const distanceText = scenario.distanceVariable
      ? row.get(scenario.distanceVariable)?.value
      : undefined;
    const distance =
      distanceText === undefined ? Number.NaN : Number.parseFloat(distanceText);
    const note = scenario.noteVariable
      ? row.get(scenario.noteVariable)?.value
      : undefined;
    for (const entityId of resultEntitiesOf(row)) {
      if (seen.has(entityId)) continue;
      seen.add(entityId);
      results.push({
        entityId,
        ...(Number.isFinite(distance) ? { distance } : {}),
        ...(note ? { note } : {}),
      });
    }
  }
  return results;
}
