/**
 * The plan-scope queries. The files in `semantic/queries/spatial-viewer` are
 * the only source: the build bundles them.
 */
import MATRICES_OF_PAIRS from "../../../semantic/queries/viewer/matrices-of-pairs.rq?raw";
import SECTION_SPACES_OF_SHEETS from "../../../semantic/queries/viewer/section-spaces-of-sheets.rq?raw";
import STOREY_SPACES_OF_SHEETS from "../../../semantic/queries/viewer/storey-spaces-of-sheets.rq?raw";
import STOREYS_OF_SHEETS from "../../../semantic/queries/viewer/storeys-of-sheets.rq?raw";

import type { PlanScopeQueries } from "./SpatialQueryClient.js";

export const planScopeQueries: PlanScopeQueries = {
  storeySpacesOfSheets: STOREY_SPACES_OF_SHEETS,
  storeysOfSheets: STOREYS_OF_SHEETS,
  sectionSpacesOfSheets: SECTION_SPACES_OF_SHEETS,
  matricesOfPairs: MATRICES_OF_PAIRS,
};
