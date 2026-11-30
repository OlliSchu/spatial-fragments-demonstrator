/**
 * The governed write path, entered through `POST /sparql`.
 *
 * Writes enter as SPARQL Update rather than a typed command posted to a second
 * endpoint. The gateway parses the operation (never with regular expressions),
 * computes its delta against a copy of the store, applies the provenance
 * policy, and commits — the same
 * serialization and dataset-digest discipline `POST /mutations` used to
 * provide.
 */
import { applySparqlUpdate, type MutationActor } from "./mutations/index.js";

import type { GraphGatewayState } from "./gatewayState.js";
import { advanceDigest, withPrefixes } from "./sessionLog.js";

export interface UpdateOutcome {
  resourceIri: string;
  activityIri?: string;
  addedQuadCount: number;
  removedQuadCount?: number;
  /**
   * True for an update that requested the state the graph already had. It
   * is a success that wrote nothing. The caller needs to know which happened.
   */
  unchanged?: boolean;
  datasetDigest: string;
}

/** A new identifier for a resource that an update creates. */
function mintIri(publicBaseIri: string, hint: string): string {
  return `${publicBaseIri}id/${hint}-${crypto.randomUUID()}`;
}

/**
 * Applies one update and records it in the session. Throws
 * `MutationRejected` when the shapes or the policy refuse it.
 */
export async function applyUpdate(
  state: GraphGatewayState,
  source: string,
  actor: MutationActor,
  label: string | undefined,
): Promise<UpdateOutcome> {
  const result = await state.serialize(async () => {
    const dataset = state.dataset;
    let written = { delta: "", retraction: "" };
    const applied = await applySparqlUpdate(dataset.store, source, actor, {
      shapes: state.shapes,
      baseIri: state.publicBaseIri,
      ...(label ? { label } : {}),
      mintIri: (hint) => mintIri(state.publicBaseIri, hint),
      // The commit stays in memory. The pipeline gives the readable form
      // of the delta here, and the session keeps it for `GET /mutations`.
      persist: async (delta, retraction, prefixes) => {
        written = {
          delta: withPrefixes(delta, prefixes),
          retraction: withPrefixes(retraction, prefixes),
        };
        advanceDigest(dataset, delta, retraction);
      },
    });
    if (!applied.unchanged) {
      state.session.record({
        committedAt: new Date().toISOString(),
        resourceIri: applied.resourceIri,
        ...(applied.activityIri ? { activityIri: applied.activityIri } : {}),
        actorIri: actor.iri,
        ...(label ? { label } : {}),
        delta: written.delta,
        retraction: written.retraction,
        addedQuadCount: applied.addedQuadCount,
        removedQuadCount: applied.removedQuadCount ?? 0,
      });
    }
    return applied;
  });
  return {
    resourceIri: result.resourceIri,
    ...(result.activityIri ? { activityIri: result.activityIri } : {}),
    addedQuadCount: result.addedQuadCount,
    ...(result.removedQuadCount
      ? { removedQuadCount: result.removedQuadCount }
      : {}),
    ...(result.unchanged ? { unchanged: true } : {}),
    datasetDigest: state.dataset.datasetDigest,
  };
}
