import { readFileSync } from "node:fs";

import type { PlanScopeQueries } from "./SpatialQueryClient.js";

/** The query files, as the build bundles them. */
function queryFile(name: string): string {
  return readFileSync(
    new URL(`../../../semantic/queries/viewer/${name}`, import.meta.url),
    "utf8",
  );
}

export const planScopeQueries: PlanScopeQueries = {
  storeySpacesOfSheets: queryFile("storey-spaces-of-sheets.rq"),
  storeysOfSheets: queryFile("storeys-of-sheets.rq"),
  sectionSpacesOfSheets: queryFile("section-spaces-of-sheets.rq"),
  matricesOfPairs: queryFile("matrices-of-pairs.rq"),
};
