/** `/health` and `/admin/reload`: the state of the projection. */
import type { Express } from "express";

import type { BcfProjection, ProjectionStore } from "../domain/projection.js";

/**
 * Digest and age per source make staleness visible from outside, so an
 * operator can see how old the projection is.
 */
function sourceHealth(projection: BcfProjection) {
  return projection.sources.map((snapshot) => ({
    sourceId: snapshot.sourceId,
    datasetId: snapshot.datasetId,
    datasetDigest: snapshot.datasetDigest,
    quadCount: snapshot.quadCount,
    fetchedAt: snapshot.fetchedAt,
    ageMs: Date.now() - Date.parse(snapshot.fetchedAt),
  }));
}

function resourceCounts(projection: BcfProjection) {
  return {
    projects: projection.projectsById.size,
    topics: projection.topicByGuid.size,
    comments: projection.commentByGuid.size,
    viewpoints: projection.viewpointByGuid.size,
    invalidViewpoints: projection.invalidViewpoints.size,
  };
}

export function registerStatusRoutes(
  app: Express,
  store: ProjectionStore,
  enableManualReload: boolean,
): void {
  app.get("/health", (_request, response) => {
    const projection = store.current();
    response.json({
      ok: true,
      service: "bcf-service",
      builtAt: projection.builtAt,
      buildTimeMs: projection.buildTimeMs,
      ingestTimeMs: projection.ingestTimeMs,
      quadCount: projection.totalQuadCount,
      collidingSubjectCount: projection.collidingSubjectCount,
      lastReloadReason: store.lastReloadReason(),
      sources: sourceHealth(projection),
      counts: resourceCounts(projection),
    });
  });

  if (!enableManualReload) return;
  // A manual trigger keeps development and tests from waiting on the poll
  // interval.
  app.post("/admin/reload", async (_request, response) => {
    const projection = await store.reload({ kind: "manual" });
    response.json({ ok: true, builtAt: projection.builtAt });
  });
}
