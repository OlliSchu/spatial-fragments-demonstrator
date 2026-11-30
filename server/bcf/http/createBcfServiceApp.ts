/** Assembles the routes of the BCF service. */
import express from "express";

import {
  READ_ONLY_CAPABILITIES,
  type ServiceCapabilities,
} from "../domain/bcfResponses.js";
import type { ProjectionStore } from "../domain/projection.js";
import { errorResponse } from "./errorResponse.js";
import { registerEventRoutes } from "./eventRoutes.js";
import { registerExportRoutes } from "./exportRoutes.js";
import { registerFallbackRoutes } from "./fallbackRoutes.js";
import { registerProjectRoutes } from "./projectRoutes.js";
import { registerStatusRoutes } from "./statusRoutes.js";
import { registerTopicRoutes } from "./topicRoutes.js";
import { registerViewpointRoutes } from "./viewpointRoutes.js";
import { registerWriteRoutes, type WriteRouteOptions } from "./writeRoutes.js";

export interface CreateBcfServiceAppOptions {
  store: ProjectionStore;
  /** Enables `POST /admin/reload`. Off unless a caller opts in. */
  enableManualReload?: boolean;
  /**
   * Enables the BCF creation endpoints. Without it the service stays
   * read-only and every write answers 501, as before.
   */
  write?: Omit<WriteRouteOptions, "capabilities">;
  /**
   * Fetches snapshot bytes from the gateway's blob mount. The same injectable
   * seam the ingestor uses, so a test can answer for the gateway without a
   * network.
   */
  fetch?: typeof globalThis.fetch;
}

/**
 * Reads advertise what this deployment can do, so a client knows whether to
 * offer a create control without probing with a POST.
 */
function capabilitiesOf(
  options: CreateBcfServiceAppOptions,
): ServiceCapabilities {
  return options.write
    ? {
        createTopic: true,
        updateTopic: true,
        createComment: true,
        createViewpoint: true,
      }
    : READ_ONLY_CAPABILITIES;
}

export function createBcfServiceApp(options: CreateBcfServiceAppOptions) {
  const { store } = options;
  const fetchImplementation = options.fetch ?? globalThis.fetch;
  const capabilities = capabilitiesOf(options);
  const app = express();
  app.disable("x-powered-by");
  // 32mb rather than the usual 1mb, because BCF 3.0 carries a Viewpoint's
  // snapshot inside the JSON body as base64. A picture from a site camera is
  // several megabytes before base64 adds a third again. The gateway takes
  // 25mb of raw blob bytes; this is that limit with room for the encoding
  // overhead and the rest of the request.
  app.use(express.json({ limit: "32mb" }));

  // Express matches in registration order. The write routes and the event
  // routes come before the parameter routes that would otherwise claim their
  // paths, and the fallback routes come last.
  if (options.write) {
    registerWriteRoutes(app, { ...options.write, capabilities });
  }
  registerEventRoutes(app, store);
  registerStatusRoutes(app, store, options.enableManualReload ?? false);
  registerProjectRoutes(app, store, capabilities);
  registerTopicRoutes(app, store, capabilities);
  registerViewpointRoutes(app, store, fetchImplementation);
  registerExportRoutes(app, store, capabilities, fetchImplementation);
  registerFallbackRoutes(app);
  app.use(errorResponse);
  return app;
}
