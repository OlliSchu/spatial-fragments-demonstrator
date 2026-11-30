/** Assembles the routes of the graph gateway. */
import express from "express";

import {
  createGatewayState,
  type CreateGraphGatewayAppOptions,
} from "../services/gatewayState.js";
import { registerBlobRoutes } from "./blobRoutes.js";
import { registerDatasetRoutes } from "./datasetRoutes.js";
import { registerGraphViewRoutes } from "./graphViewRoutes.js";
import {
  registerLandingRoutes,
  serviceDescriptionHandler,
} from "./landingRoutes.js";
import { useErrorResponse, useRequestMiddleware } from "./middleware.js";
import { registerResourceRoutes } from "./resourceRoutes.js";
import { registerSessionRoutes } from "./sessionRoutes.js";
import { registerSparqlRoutes } from "./sparqlRoutes.js";

export type {
  CreateGraphGatewayAppOptions,
  GraphGatewayState,
} from "../services/gatewayState.js";

export async function createGraphGatewayApp(
  options: CreateGraphGatewayAppOptions,
) {
  const state = await createGatewayState(options);
  const app = express();
  useRequestMiddleware(app);
  registerSessionRoutes(app, state);
  if (options.dataRoot) {
    registerDatasetRoutes(app, state, options.dataRoot);
  }
  const serviceDescription = serviceDescriptionHandler(state);
  registerLandingRoutes(app, state, serviceDescription);
  await registerGraphViewRoutes(app, state);
  registerSparqlRoutes(app, state, serviceDescription);
  registerBlobRoutes(app, state);
  registerResourceRoutes(app, state);
  useErrorResponse(app);
  return { app, state };
}
