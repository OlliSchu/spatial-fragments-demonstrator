import type { MutationActor } from "#shared/mutation-commands/index.js";

import type { WriteRequest } from "../domain/updateCommands.js";

/**
 * Sends a write to the graph gateway.
 *
 * The BCF service never writes to a store. The gateway is the sole
 * caller of the mutation pipeline, so this posts SPARQL Update text and lets
 * the gateway own policy, SHACL validation, and provenance. A process-local
 * writer here would be a second write path with its own rules.
 *
 * The actor and the intent label travel as headers rather than a
 * JSON body field, because a SPARQL Update body is plain update text and
 * cannot carry them. A snapshot's bytes are uploaded to `POST /blobs` — a
 * sibling of the SPARQL endpoint under the same origin — before the update
 * that references them is sent.
 */

export interface MutationAccepted {
  resourceIri: string;
  activityIri?: string;
  datasetDigest: string;
  /**
   * True when an update requested the state the resource already had. The
   * caller can then skip the projection reload, because nothing was written.
   */
  unchanged?: boolean;
}

export interface ShapeViolationDto {
  focusNode?: string;
  path?: string;
  message: string;
}

export class MutationRefused extends Error {
  override readonly name = "MutationRefused";
  constructor(
    message: string,
    readonly status: number,
    readonly violations: ShapeViolationDto[] = [],
  ) {
    super(message);
  }
}

export interface GatewayWriteClient {
  submit(
    request: WriteRequest,
    actor: MutationActor,
  ): Promise<MutationAccepted>;
}

export interface CreateGatewayWriteClientOptions {
  /** The SPARQL endpoint, e.g. http://localhost:4000/sparql */
  endpoint: string;
  fetchImplementation?: typeof fetch;
}

/** The blob upload endpoint, a sibling of the SPARQL endpoint. */
function blobsEndpoint(sparqlEndpoint: string): string {
  return new URL("../blobs", sparqlEndpoint).href;
}

export function createGatewayWriteClient(
  options: CreateGatewayWriteClientOptions,
): GatewayWriteClient {
  const fetchImplementation = options.fetchImplementation ?? fetch;

  async function uploadBlob(blob: {
    iri: string;
    mediaType: string;
    base64: string;
  }): Promise<void> {
    let response: Response;
    try {
      response = await fetchImplementation(blobsEndpoint(options.endpoint), {
        method: "POST",
        headers: { "content-type": blob.mediaType },
        body: Buffer.from(blob.base64, "base64"),
      });
    } catch (cause) {
      throw new MutationRefused(
        `The graph gateway is unavailable: ${
          cause instanceof Error ? cause.message : String(cause)
        }`,
        502,
      );
    }
    if (response.status === 201) return;
    const body = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    throw new MutationRefused(
      body.error ?? `The blob upload failed with status ${response.status}.`,
      response.status === 422 ? 422 : 502,
    );
  }

  return {
    async submit(request, actor) {
      for (const blob of request.blobs ?? []) {
        // Ahead of the update: a blob written after the commit could fail and
        // leave the graph referencing a file that does not exist. A blob
        // written before an update that fails leaves an unreferenced file,
        // which costs disk and nothing else.
        await uploadBlob(blob);
      }

      let response: Response;
      try {
        response = await fetchImplementation(options.endpoint, {
          method: "POST",
          headers: {
            "content-type": "application/sparql-update",
            "x-actor-iri": actor.iri,
            ...(actor.name ? { "x-actor-name": actor.name } : {}),
            "x-mutation-label": request.label,
          },
          body: request.updateSource,
        });
      } catch (cause) {
        // The gateway being unreachable is an upstream failure, not a bad
        // request, so it must not surface as a 4xx to the BCF client.
        throw new MutationRefused(
          `The graph gateway is unavailable: ${
            cause instanceof Error ? cause.message : String(cause)
          }`,
          502,
        );
      }

      if (response.status === 201) {
        return (await response.json()) as MutationAccepted;
      }

      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        violations?: ShapeViolationDto[];
      };
      throw new MutationRefused(
        body.error ?? `The mutation failed with status ${response.status}.`,
        // A shape violation is the client's fault and keeps its status; any
        // other gateway failure is an upstream problem.
        response.status === 422 ? 422 : response.status === 403 ? 403 : 502,
        body.violations ?? [],
      );
    },
  };
}
