import type { GraphIngestor } from "../domain/ingest.js";
import type { ProjectionStore } from "../domain/projection.js";

export interface CreateDigestPollerOptions {
  ingestor: GraphIngestor;
  store: ProjectionStore;
  intervalMs: number;
  onError?: (error: Error) => void;
}

/**
 * Watches the dataset digest of every source and reloads when one changes.
 *
 * Polling is the only invalidation path a read-only service has. The service
 * performs no writes, so there is nothing to invalidate after; and the graph
 * can change through any other client. The digest is computed from the dataset
 * content and already exposed on `/health`, so a poll costs one small request
 * and a string comparison.
 */
export function startDigestPolling(
  options: CreateDigestPollerOptions,
): () => void {
  const { ingestor, store, intervalMs } = options;

  const timer = setInterval(() => {
    void (async () => {
      try {
        const digests = await ingestor.probeDigests();
        const known = new Map(
          store
            .current()
            .sources.map((snapshot) => [
              snapshot.sourceId,
              snapshot.datasetDigest,
            ]),
        );
        const changed = digests
          .filter(
            ({ sourceId, datasetDigest }) =>
              known.get(sourceId) !== datasetDigest,
          )
          .map(({ sourceId }) => sourceId);

        if (changed.length > 0) {
          await store.reload({ kind: "digest-changed", sourceIds: changed });
        }
      } catch (error) {
        // A failed poll must not stop the loop. The projection stays valid; it
        // is only stale, and the next tick tries again.
        options.onError?.(
          error instanceof Error ? error : new Error(String(error)),
        );
      }
    })();
  }, intervalMs);

  // Polling must not hold the process open on its own.
  timer.unref?.();

  return () => clearInterval(timer);
}
