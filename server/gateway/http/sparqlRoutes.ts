/** `GET /sparql` and `POST /sparql`: the SPARQL query and update protocol. */
import { MutationRejected } from "#shared/mutation-commands/types.js";
import type { Express, Request, RequestHandler, Response } from "express";

import {
  classifySparqlOperation,
  SparqlProtocolError,
} from "../domain/sparqlOperation.js";
import { evaluateQuery, type QueryResult } from "../services/evaluateQuery.js";
import type { GraphGatewayState } from "../services/gatewayState.js";
import { applyUpdate } from "../services/updates.js";
import {
  postOperation,
  readActorHeader,
  readLabelHeader,
  type DeclaredOperation,
} from "./sparqlRequest.js";

function sendQueryResult(response: Response, result: QueryResult): void {
  response.status(result.status).type(result.contentType);
  if ("json" in result) response.json(result.json);
  else response.send(result.text);
}

/**
 * Applies an update. A rejected update answers 422 with the SHACL messages,
 * or 403 for a policy refusal, so a caller can tell a malformed request (400)
 * from a well-formed one the shapes or the policy refuse.
 */
async function sendUpdate(
  state: GraphGatewayState,
  source: string,
  request: Request,
  response: Response,
): Promise<void> {
  const actor = readActorHeader(request);
  const label = readLabelHeader(request);
  try {
    response.status(201).json(await applyUpdate(state, source, actor, label));
  } catch (error) {
    if (!(error instanceof MutationRejected)) throw error;
    response.status(error.kind === "shape-violation" ? 422 : 403).json({
      error: error.message,
      kind: error.kind,
      violations: error.violations,
    });
  }
}

async function executeOperation(
  state: GraphGatewayState,
  source: string,
  declared: DeclaredOperation,
  request: Request,
  response: Response,
): Promise<void> {
  const operation = classifySparqlOperation(source);
  if (declared && declared !== operation.kind) {
    throw new SparqlProtocolError(
      `The request declares a SPARQL ${declared}, but the body contains a SPARQL ${operation.kind}`,
      400,
    );
  }
  if (operation.kind === "update") {
    await sendUpdate(state, source, request, response);
    return;
  }
  sendQueryResult(
    response,
    await evaluateQuery(
      state.dataset.store,
      source,
      operation,
      state.publicBaseIri,
    ),
  );
}

export function registerSparqlRoutes(
  app: Express,
  state: GraphGatewayState,
  serviceDescription: RequestHandler,
): void {
  app.get("/sparql", async (request, response, next) => {
    // A GET without a query is a service description request. This is what
    // makes the endpoint IRI itself discoverable, as SPARQL 1.1 intends.
    if (request.query.query === undefined) {
      serviceDescription(request, response, next);
      return;
    }
    if (typeof request.query.query !== "string") {
      throw new SparqlProtocolError("The query parameter is required", 400);
    }
    await executeOperation(
      state,
      request.query.query,
      "query",
      request,
      response,
    );
  });

  app.post("/sparql", async (request, response) => {
    const { source, declared } = postOperation(request);
    await executeOperation(state, source, declared, request, response);
  });
}
