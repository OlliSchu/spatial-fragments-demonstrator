import type { Request, Response } from "express";
import { defaultGraph, Store } from "oxigraph";

import {
  descriptionStore,
  flattenToDefaultGraph,
  type ResourceDescription,
} from "../domain/describeResource.js";
import type { BlobLocals } from "./blobRoute.js";
import type { ResourceReader } from "../services/resourceDescriptions.js";
import { renderResourceHtml } from "./html/resourcePage.js";
import {
  negotiateRepresentation,
  REPRESENTATIONS,
  representationById,
  splitRepresentationExtension,
  type Representation,
} from "./representations.js";
import { writeTurtle } from "../domain/writeTurtle.js";

/**
 * Resolves the request path against the public base IRI. The result is the
 * identifier that the dataset uses, so a resource is dereferenced with exactly
 * the IRI that appears in the RDF.
 */
export function resourceIriForPath(
  resourcePath: string,
  publicBaseIri: string,
): string {
  const relative = resourcePath.replace(/^\/+/u, "");
  return new URL(relative, publicBaseIri).href;
}

function serialize(
  store: Store,
  representation: Representation,
  prefixes: Map<string, string>,
): string {
  // Turtle and TriG use the gateway writer, because Oxigraph expands every
  // IRI and the prefixes of the source data are what keep these two formats
  // readable.
  if (representation.id === "turtle") {
    return writeTurtle(
      flattenToDefaultGraph(store).match(null, null, null, null),
      prefixes,
    );
  }
  if (representation.id === "trig") {
    return writeTurtle(store.match(null, null, null, null), prefixes, {
      dataset: true,
    });
  }

  // No published JSON-LD version can express an RDF 1.2 triple term. The
  // W3C charter defers that work to a tentative JSON-LD 1.3, because
  // JSON-LD 1.2 itself is only due as a Recommendation in Q4 2027. Oxigraph
  // therefore refuses the whole document when a triple term is present.
  // Dropping those statements returns the rest of the description instead of
  // failing a valid request. The response says so in a header, and Turtle,
  // TriG, N-Triples, N-Quads, and RDF/XML all keep them.
  const source =
    representation.id === "jsonld" ? withoutTripleTerms(store) : store;

  if (representation.kind === "dataset") {
    return source.dump({ format: representation.oxigraphFormat! });
  }
  // RDF/XML and N-Triples cannot express named graphs. The named graph
  // statements are kept and their graph names are dropped.
  return flattenToDefaultGraph(source).dump({
    format: representation.oxigraphFormat!,
    from_graph_name: defaultGraph(),
  });
}

/** True when the payload holds a statement that only RDF 1.2 can express. */
function hasTripleTerms(store: Store): boolean {
  return store
    .match(null, null, null, null)
    .some(
      (quad) =>
        quad.subject.termType === "Quad" || quad.object.termType === "Quad",
    );
}

function withoutTripleTerms(store: Store): Store {
  return new Store(
    store
      .match(null, null, null, null)
      .filter(
        (quad) =>
          quad.subject.termType !== "Quad" && quad.object.termType !== "Quad",
      ),
  );
}

/**
 * The representation that the request asks for. Answers 400 for an unknown
 * format and 406 when nothing acceptable is available, and then gives
 * undefined.
 */
function requestedRepresentation(
  request: Request,
  response: Response,
  extension: Representation | undefined,
): Representation | undefined {
  const format =
    typeof request.query.format === "string" ? request.query.format : undefined;
  if (format && !representationById(format)) {
    response.status(400).json({
      error: `Unsupported format: ${format}`,
      supported: REPRESENTATIONS.map((item) => item.id),
    });
    return undefined;
  }
  const representation = negotiateRepresentation({
    accept: request.headers.accept,
    format,
    extension,
  });
  if (!representation) {
    response
      .status(406)
      .type("application/json")
      .json({
        error: "No acceptable representation is available",
        supported: REPRESENTATIONS.map((item) => item.mediaType),
      });
  }
  return representation;
}

/** The 404 for an identifier that the dataset says nothing about. */
function sendMissing(
  response: Response,
  representation: Representation,
  description: ResourceDescription,
  state: ResourceReader,
): void {
  if (representation.kind !== "html") {
    response.status(404).json({
      error: `The dataset contains no statements about ${description.iri}`,
    });
    return;
  }
  response
    .status(404)
    .type("text/html")
    .send(
      renderResourceHtml({
        description,
        prefixes: state.prefixes,
        publicBaseIri: state.publicBaseIri,
        datasetId: state.datasetId,
        labels: new Map(),
        history: [],
      }),
    );
}

/**
 * Advertises the other representations, and the file when one backs the
 * identifier. `Vary` tells caches that the same identifier has several
 * representations, which is what makes content negotiation safe to cache.
 */
function setAlternates(
  response: Response,
  iri: string,
  blob: BlobLocals["blob"],
): void {
  response.set("Vary", "Accept");
  response.set(
    "Link",
    [
      ...REPRESENTATIONS.map(
        (item) =>
          `<${iri}?format=${item.id}>; rel="alternate"; type="${item.mediaType}"`,
      ),
      ...(blob
        ? [`<${iri}?format=blob>; rel="alternate"; type="${blob.mediaType}"`]
        : []),
    ].join(", "),
  );
}

function sendHtml(
  response: Response,
  description: ResourceDescription,
  state: ResourceReader,
  blob: BlobLocals["blob"],
): void {
  response.type("text/html").send(
    renderResourceHtml({
      description,
      prefixes: state.prefixes,
      publicBaseIri: state.publicBaseIri,
      datasetId: state.datasetId,
      ...state.pageDetails(description),
      blob,
    }),
  );
}

function sendRdf(
  response: Response,
  description: ResourceDescription,
  representation: Representation,
  state: ResourceReader,
): void {
  const payload = descriptionStore(description);
  if (representation.id === "jsonld" && hasTripleTerms(payload)) {
    response.set(
      "Warning",
      '299 - "No published JSON-LD version can express RDF 1.2 triple terms. The reifying statements are omitted. Request Turtle, TriG, N-Triples, N-Quads, or RDF/XML to receive them."',
    );
  }
  response
    .type(representation.mediaType)
    .send(serialize(payload, representation, state.prefixes));
}

export function createResourceHandler(state: ResourceReader) {
  return function handleResource(request: Request, response: Response): void {
    const { resourcePath, representation: fromExtension } =
      splitRepresentationExtension(decodeURIComponent(request.path));
    const representation = requestedRepresentation(
      request,
      response,
      fromExtension,
    );
    if (!representation) return;
    const iri = resourceIriForPath(resourcePath, state.publicBaseIri);
    const description = state.describe(iri);
    if (description.empty) {
      sendMissing(response, representation, description, state);
      return;
    }
    // A file backs this identifier and the client preferred the description.
    // The bytes stay reachable and advertised, so nothing about dereferencing
    // the identifier hides that it names a distribution.
    const blob = (response.locals as BlobLocals).blob;
    setAlternates(response, iri, blob);
    if (representation.kind === "html") {
      sendHtml(response, description, state, blob);
      return;
    }
    sendRdf(response, description, representation, state);
  };
}
