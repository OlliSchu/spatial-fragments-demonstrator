/** `/health`, `/mutations`, and `/snapshot`: the state of the session. */
import type { Express } from "express";

import type { GraphGatewayState } from "../services/gatewayState.js";

export function registerSessionRoutes(
  app: Express,
  state: GraphGatewayState,
): void {
  app.get("/health", (_request, response) => {
    const { dataset } = state;
    response.json({
      ok: true,
      service: "graph-gateway",
      datasetId: dataset.datasetId,
      datasetDigest: dataset.datasetDigest,
      quadCount: dataset.store.size,
      rdfFileCount: dataset.rdfFiles.length,
      loadedAt: dataset.loadedAt,
      loadTimeMs: dataset.loadTimeMs,
    });
  });

  // The commits of the session, in order. `?after=<sequence>` gives only the
  // later ones. Nothing here is persisted: a restart or a project switch
  // starts an empty session.
  app.get("/mutations", (request, response) => {
    const after = Number.parseInt(String(request.query.after ?? "-1"), 10);
    response.json({
      datasetId: state.dataset.datasetId,
      datasetDigest: state.dataset.datasetDigest,
      commits: state.session.commits(Number.isFinite(after) ? after : -1),
    });
  });

  app.get("/snapshot", (_request, response) => {
    response
      .type("application/n-quads")
      .send(state.dataset.store.dump({ format: "application/n-quads" }));
  });
}
