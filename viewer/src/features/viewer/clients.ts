import { BcfClient } from "../../api/BcfClient.js";
import { endpoints } from "../../api/endpoints.js";
import { EvaluationQueryClient } from "../../api/EvaluationQueryClient.js";
import { planScopeQueries } from "../../api/planScopeQueryFiles.js";
import { SpatialQueryClient } from "../../api/SpatialQueryClient.js";

export const bcfClient = new BcfClient(endpoints);

export const spatialQueryClient = new SpatialQueryClient(
  endpoints,
  planScopeQueries,
);

export const evaluationQueryClient = new EvaluationQueryClient(endpoints);
