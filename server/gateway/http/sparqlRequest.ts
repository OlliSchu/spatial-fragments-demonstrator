/** Reads the parts of a SPARQL protocol request. */
import type { MutationActor } from "#shared/mutation-commands/types.js";
import type { Request } from "express";

import { SparqlProtocolError } from "../domain/sparqlOperation.js";

export type DeclaredOperation = "query" | "update" | undefined;

export interface RequestOperation {
  source: string;
  declared: DeclaredOperation;
}

/** The media type of the request body, without parameters. */
export function contentType(request: Request): string {
  return (
    request.headers["content-type"]?.split(";", 1)[0]?.trim().toLowerCase() ??
    ""
  );
}

/** The operation of a direct POST: the body is the query or the update. */
function directOperation(mediaType: string, body: unknown): RequestOperation {
  if (typeof body !== "string") {
    throw new SparqlProtocolError("The SPARQL request body must be text", 400);
  }
  return {
    source: body,
    declared:
      mediaType === "application/sparql-query"
        ? "query"
        : mediaType === "application/sparql-update"
          ? "update"
          : undefined,
  };
}

/** The operation of a form POST: exactly one `query` or `update` field. */
function formOperation(body: unknown): RequestOperation {
  if (typeof body !== "object" || body === null) {
    throw new SparqlProtocolError("The SPARQL form body is invalid", 400);
  }
  const form = body as Record<string, unknown>;
  if (typeof form.query === "string" && form.update === undefined) {
    return { source: form.query, declared: "query" };
  }
  if (typeof form.update === "string" && form.query === undefined) {
    return { source: form.update, declared: "update" };
  }
  throw new SparqlProtocolError(
    "Provide exactly one query or update form field",
    400,
  );
}

/** The operation of a `POST /sparql` request. */
export function postOperation(request: Request): RequestOperation {
  const mediaType = contentType(request);
  if (
    mediaType === "application/sparql-query" ||
    mediaType === "application/sparql-update" ||
    mediaType === "text/plain"
  ) {
    return directOperation(mediaType, request.body);
  }
  if (mediaType === "application/x-www-form-urlencoded") {
    return formOperation(request.body);
  }
  throw new SparqlProtocolError(
    `Unsupported SPARQL request media type: ${mediaType || "none"}`,
    415,
  );
}

/**
 * Reads the actor a SPARQL Update is attributed to.
 *
 * The demonstrator has no authentication: the actor is seeded, not authenticated, because
 * nothing in this repository authenticates a caller. `POST /mutations` used
 * to carry `{command, actor}` in a JSON body; a SPARQL Update body is plain
 * update text, so the actor travels as a header instead. There is no
 * gateway-side default pool to fall back to — unlike the BCF service, which
 * seeds from a specific project's declared users, the gateway does not know
 * which project a bare update touches, so a request naming no actor is
 * refused rather than guessed.
 */
export function readActorHeader(request: Request): MutationActor {
  const iri = request.headers["x-actor-iri"];
  const name = request.headers["x-actor-name"];
  if (typeof iri !== "string" || !iri) {
    throw new SparqlProtocolError(
      "A SPARQL Update must identify the actor it is attributed to, in the X-Actor-Iri header.",
      400,
    );
  }
  return { iri, ...(typeof name === "string" && name ? { name } : {}) };
}

/**
 * The label a request supplies for the activity a SPARQL Update generates.
 *
 * An update may carry a description of intent in a request header.
 * If it does not, the pipeline derives one from the delta. The label is the
 * one part of an activity a client may influence, because it is descriptive
 * and carries no authority.
 */
export function readLabelHeader(request: Request): string | undefined {
  const label = request.headers["x-mutation-label"];
  return typeof label === "string" && label ? label : undefined;
}
