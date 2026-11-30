/** The CORS headers, the body parsers, and the error response. */
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from "express";

import { BLOBS_PATH } from "../domain/paths.js";
import { SparqlProtocolError } from "../domain/sparqlOperation.js";

function allowCrossOrigin(app: Express): void {
  app.use((_request, response, next) => {
    response.set("Access-Control-Allow-Origin", "*");
    response.set(
      "Access-Control-Allow-Headers",
      "content-type, accept, x-actor-iri, x-actor-name, x-mutation-label",
    );
    response.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    next();
  });
  app.options("*splat", (_request, response) => response.status(204).end());
}

function parseBodies(app: Express): void {
  app.use(
    express.text({
      type: [
        "application/sparql-query",
        "application/sparql-update",
        "text/plain",
      ],
      limit: "1mb",
    }),
  );
  app.use(express.urlencoded({ extended: false, limit: "1mb" }));
  app.use(express.json({ limit: "1mb" }));
  // Scoped to the upload path only: a blob body is raw bytes, not one of the
  // text/JSON/form encodings the rest of the gateway accepts.
  app.use(BLOBS_PATH, express.raw({ type: "*/*", limit: "25mb" }));
}

/** The middleware that runs before every route. */
export function useRequestMiddleware(app: Express): void {
  app.disable("x-powered-by");
  allowCrossOrigin(app);
  parseBodies(app);
}

/** Answers an error with its status and its message as JSON. */
export function useErrorResponse(app: Express): void {
  app.use(
    (
      error: unknown,
      _request: Request,
      response: Response,
      _next: NextFunction,
    ) => {
      const status = error instanceof SparqlProtocolError ? error.status : 400;
      const message = error instanceof Error ? error.message : String(error);
      response.status(status).json({ error: message });
    },
  );
}
