import type { Request, Response } from "express";
import { Store, defaultGraph } from "oxigraph";

import {
  negotiateRepresentation,
  REPRESENTATIONS,
  representationById,
  type Representation,
} from "./representations.js";
import { writeTurtle } from "../domain/writeTurtle.js";

/**
 * Serves one metadata graph with the same content negotiation the dataset
 * resources use, so a service description and a profile are reachable in every
 * RDF format the gateway offers.
 *
 * The caller supplies the HTML view, because a landing page and a profile
 * page present the same graph differently.
 */
export function respondRdf(options: {
  request: Request;
  response: Response;
  store: Store;
  prefixes: Map<string, string>;
  html: () => string;
}): void {
  const { request, response } = options;

  const formatParameter =
    typeof request.query.format === "string" ? request.query.format : undefined;
  if (formatParameter && !representationById(formatParameter)) {
    response.status(400).json({
      error: `Unsupported format: ${formatParameter}`,
      supported: REPRESENTATIONS.map((item) => item.id),
    });
    return;
  }

  const representation = negotiateRepresentation({
    accept: request.headers.accept,
    format: formatParameter,
  });

  if (!representation) {
    response
      .status(406)
      .type("application/json")
      .json({
        error: "No acceptable representation is available",
        supported: REPRESENTATIONS.map((item) => item.mediaType),
      });
    return;
  }

  response.set("Vary", "Accept");

  if (representation.kind === "html") {
    response.type("text/html").send(options.html());
    return;
  }

  response
    .type(representation.mediaType)
    .send(serialize(options.store, representation, options.prefixes));
}

function serialize(
  store: Store,
  representation: Representation,
  prefixes: Map<string, string>,
): string {
  // These graphs hold no triple terms, so the Oxigraph writers are safe. Turtle
  // still uses the gateway writer, because it is what keeps the prefixes.
  if (representation.id === "turtle") {
    return writeTurtle(store.match(null, null, null, null), prefixes);
  }
  if (representation.id === "trig") {
    return writeTurtle(store.match(null, null, null, null), prefixes, {
      dataset: true,
    });
  }
  if (representation.kind === "dataset") {
    return store.dump({ format: representation.oxigraphFormat! });
  }
  return store.dump({
    format: representation.oxigraphFormat!,
    from_graph_name: defaultGraph(),
  });
}
