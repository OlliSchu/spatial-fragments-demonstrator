import {
  type EvaluationScenario,
  parseScenarioManifest,
} from "../../domain/scenarioManifest.js";

// The files in semantic/queries/evaluation are the only source. The build
// bundles them, so the viewer shows the text that the repository keeps.
import CUSTOM_QUERY_TEMPLATE from "../../../../semantic/queries/evaluation/custom-query-template.rq?raw";
import MANIFEST from "../../../../semantic/queries/evaluation/scenarios.ttl?raw";

const queryModules = import.meta.glob(
  [
    "../../../../semantic/queries/evaluation/*.sparql",
    "../../../../semantic/queries/evaluation/e2/*.rq",
    "../../../../semantic/queries/evaluation/e3/*.rq",
  ],
  { eager: true, query: "?raw", import: "default" },
) as Record<string, string>;

const queryFiles = new Map(
  Object.entries(queryModules).map(([path, text]) => [
    path.split("/").pop() ?? path,
    text,
  ]),
);

/** The scenarios of the manifest, read once when the module loads. */
export function loadScenarios(): EvaluationScenario[] {
  return parseScenarioManifest(MANIFEST, queryFiles);
}

/** The text of a custom query before the user writes one. */
export const customQueryTemplate: string = CUSTOM_QUERY_TEMPLATE;
