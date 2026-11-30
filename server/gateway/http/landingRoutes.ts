/** `/` and `/profiles`: the service description and the profiles. */
import type { Express, RequestHandler } from "express";

import { exampleSubject } from "../domain/exampleSubject.js";
import { profileIndexGraph, profileSubgraph } from "../domain/profiles.js";
import { buildServiceDescription } from "../domain/serviceDescription.js";
import type { GraphGatewayState } from "../services/gatewayState.js";
import { renderLandingHtml } from "./html/landingPage.js";
import { renderProfileHtml } from "./html/profilePage.js";
import { renderProfileIndexHtml } from "./html/profileIndexPage.js";
import { respondRdf } from "./respondRdf.js";

/**
 * The service description as RDF, or the landing page as HTML.
 *
 * Both are built once. They describe the endpoint capability, which does not
 * change while the dataset is loaded.
 */
export function serviceDescriptionHandler(
  state: GraphGatewayState,
): RequestHandler {
  const { dataset, publicBaseIri, profiles } = state;
  const description = buildServiceDescription({
    publicBaseIri,
    datasetId: dataset.datasetId,
    quadCount: dataset.store.size,
    profiles: profiles.profiles,
  });
  // An identifier of the dataset, so the landing page can offer a real link
  // into the graph instead of a placeholder.
  const exampleIri = exampleSubject(dataset.store, publicBaseIri);
  return (request, response) =>
    respondRdf({
      request,
      response,
      store: description,
      prefixes: dataset.prefixes,
      html: () =>
        renderLandingHtml({
          publicBaseIri,
          datasetId: dataset.datasetId,
          quadCount: dataset.store.size,
          rdfFileCount: dataset.rdfFiles.length,
          profiles: profiles.profiles,
          exampleIri,
        }),
    });
}

export function registerLandingRoutes(
  app: Express,
  state: GraphGatewayState,
  serviceDescription: RequestHandler,
): void {
  const { dataset, profiles } = state;
  app.get("/", serviceDescription);

  const profileIndex = profileIndexGraph(profiles.store, profiles.profiles);
  app.get("/profiles", (request, response) => {
    respondRdf({
      request,
      response,
      store: profileIndex,
      prefixes: dataset.prefixes,
      html: () => renderProfileIndexHtml({ profiles: profiles.profiles }),
    });
  });

  app.get("/profiles/:token", (request, response, next) => {
    const profile = profiles.byToken.get(request.params.token);
    if (!profile) {
      // An unknown token may still be a dataset identifier, so the resource
      // handler gets its turn rather than a 404 from here.
      next();
      return;
    }
    respondRdf({
      request,
      response,
      store: profileSubgraph(profiles.store, profile.iri),
      prefixes: dataset.prefixes,
      html: () =>
        renderProfileHtml({
          profile,
          store: profiles.store,
          byToken: profiles.byToken,
        }),
    });
  });
}
