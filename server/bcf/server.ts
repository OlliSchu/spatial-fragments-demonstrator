import type { Server } from "node:http";

import { createSparqlIngestor } from "./clients/sparqlIngestor.js";
import type { IngestSource } from "./domain/ingest.js";
import { startDigestPolling } from "./services/digestPoller.js";
import { createProjectionStore } from "./services/projectionStore.js";
import { createBcfServiceApp } from "./http/createBcfServiceApp.js";
import { ActorPool } from "./services/actors.js";
import { createGatewayWriteClient } from "./clients/gatewayClient.js";

export interface BcfServiceOptions {
  sources: readonly IngestSource[];
  port?: number;
  host?: string;
  /** Digest poll interval. Set to 0 to disable polling. */
  pollIntervalMs?: number;
  enableManualReload?: boolean;
  fetch?: typeof globalThis.fetch;
  log?: (message: string) => void;
  /**
   * Enables the BCF creation endpoints by naming the gateway that commits
   * them. Without it the service stays read-only.
   */
  write?: {
    mutationEndpoint: string;
    /** Base IRI for minted resources. Must match the gateway's public base. */
    baseIri: string;
    actorIris?: string[];
    pinnedActorIri?: string;
  };
}

export interface StartedBcfService {
  server: Server;
  port: number;
  stop(): Promise<void>;
}

export async function startBcfService(
  options: BcfServiceOptions,
): Promise<StartedBcfService> {
  const log = options.log ?? ((message: string) => console.log(message));
  const ingestor = createSparqlIngestor({
    sources: options.sources,
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });

  const store = await createProjectionStore({
    ingestor,
    onReload: (projection, reason) => {
      log(
        `bcf-service projection ${reason.kind}: ${projection.projectsById.size} projects, ` +
          `${projection.topicByGuid.size} topics, ${projection.viewpointByGuid.size} viewpoints, ` +
          `${projection.invalidViewpoints.size} invalid, ` +
          `ingest ${projection.ingestTimeMs.toFixed(0)} ms, build ${projection.buildTimeMs.toFixed(0)} ms`,
      );
    },
  });

  const pollIntervalMs = options.pollIntervalMs ?? 30_000;
  const stopPolling =
    pollIntervalMs > 0
      ? startDigestPolling({
          ingestor,
          store,
          intervalMs: pollIntervalMs,
          onError: (error) => {
            log(`bcf-service digest poll failed: ${error.message}`);
          },
        })
      : () => {};

  const app = createBcfServiceApp({
    store,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.enableManualReload !== undefined
      ? { enableManualReload: options.enableManualReload }
      : {}),
    ...(options.write
      ? {
          write: {
            store,
            gateway: createGatewayWriteClient({
              endpoint: options.write.mutationEndpoint,
              ...(options.fetch ? { fetchImplementation: options.fetch } : {}),
            }),
            actors: new ActorPool({
              actorIris: options.write.actorIris ?? [],
              ...(options.write.pinnedActorIri
                ? { pinnedActorIri: options.write.pinnedActorIri }
                : {}),
            }),
            baseIri: options.write.baseIri,
          },
        }
      : {}),
  });

  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 4004;

  const server = await new Promise<Server>((resolve, reject) => {
    const listener = app.listen(port, host, () => resolve(listener));
    listener.once("error", reject);
  });

  const address = server.address();
  const boundPort =
    typeof address === "object" && address ? address.port : port;
  log(`bcf-service listening on http://${host}:${boundPort}`);

  return {
    server,
    port: boundPort,
    async stop(): Promise<void> {
      stopPolling();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
}
