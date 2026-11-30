/** Every other GET: the description of an identifier of the dataset. */
import type { Express } from "express";

import type { LoadedDataset } from "../domain/dataset.js";
import type { GraphGatewayState } from "../services/gatewayState.js";
import { createResourceReader } from "../services/resourceDescriptions.js";
import { createResourceHandler } from "./resourceRoute.js";

/**
 * Registers the catch-all route. Register it last, so it never shadows an
 * operational endpoint. There is one handler per loaded dataset, as the
 * handler indexes its store.
 */
export function registerResourceRoutes(
  app: Express,
  state: GraphGatewayState,
): void {
  const handlers = new WeakMap<
    LoadedDataset,
    ReturnType<typeof createResourceHandler>
  >();
  app.get("*splat", (request, response) => {
    let handler = handlers.get(state.dataset);
    if (!handler) {
      handler = createResourceHandler(
        createResourceReader({
          ...state.dataset,
          publicBaseIri: state.publicBaseIri,
        }),
      );
      handlers.set(state.dataset, handler);
    }
    return handler(request, response);
  });
}
