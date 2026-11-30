import {
  type DemoScenario,
  parseScenarioCatalog,
} from "../../domain/scenarioCatalog.js";

// The files in semantic/queries/scenarios are the only source. The build
// bundles them, so the tab shows the query text that the repository keeps.
import CATALOG from "../../../../semantic/queries/scenarios/scenarios.ttl?raw";

const queryModules = import.meta.glob(
  "../../../../semantic/queries/scenarios/*.rq",
  { eager: true, query: "?raw", import: "default" },
) as Record<string, string>;

const queryFiles = new Map(
  Object.entries(queryModules).map(([path, text]) => [
    path.split("/").pop() ?? path,
    text,
  ]),
);

/** The scenarios of the catalog, read once when the module loads. */
export function loadDemoScenarios(): DemoScenario[] {
  return parseScenarioCatalog(CATALOG, queryFiles);
}
