import type { GraphIngestor, SourceSnapshot } from "../domain/ingest.js";
import { buildBcfProjection } from "../domain/buildBcfProjection.js";
import type {
  BcfProjection,
  ProjectionStore,
  ReloadReason,
} from "../domain/projection.js";

export interface CreateProjectionStoreOptions {
  ingestor: GraphIngestor;
  /** Called after every successful swap. Used for logging. */
  onReload?: (projection: BcfProjection, reason: ReloadReason) => void;
}

/**
 * Holds the current projection and replaces it atomically.
 *
 * A reload builds the new projection in full before the reference moves, so a
 * request either sees the old projection or the new one, never a partial mix.
 * Concurrent reloads coalesce onto the in-flight build: two digest changes
 * arriving together should cost one ingest, not two.
 */
export async function createProjectionStore(
  options: CreateProjectionStoreOptions,
): Promise<ProjectionStore> {
  const { ingestor } = options;

  let current = buildBcfProjection(await ingestor.ingest());
  let lastReason: ReloadReason = { kind: "startup" };
  let inFlight: Promise<BcfProjection> | undefined;

  options.onReload?.(current, lastReason);

  async function build(reason: ReloadReason): Promise<BcfProjection> {
    // Unchanged sources are reused by digest, so a reload only refetches what
    // actually moved.
    const reuse: readonly SourceSnapshot[] = current.sources;
    const next = buildBcfProjection(await ingestor.ingest(reuse));
    current = next;
    lastReason = reason;
    options.onReload?.(next, reason);
    return next;
  }

  return {
    current: () => current,
    lastReloadReason: () => lastReason,
    async reload(reason: ReloadReason): Promise<BcfProjection> {
      if (inFlight) return inFlight;
      inFlight = build(reason).finally(() => {
        inFlight = undefined;
      });
      return inFlight;
    },
  };
}
