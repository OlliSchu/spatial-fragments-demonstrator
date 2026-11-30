/** `/assets` and `/blobs`: the files of the datasets and the session. */
import type { Express } from "express";

import { ASSETS_PATH, BLOBS_PATH } from "../domain/paths.js";
import { findAssetMount } from "../domain/project.js";
import type { GraphGatewayState } from "../services/gatewayState.js";
import { answerMissingFile, createBlobRoute } from "./blobRoute.js";
import { createBlobUploadRoute } from "./blobUploadRoute.js";

export function registerBlobRoutes(
  app: Express,
  state: GraphGatewayState,
): void {
  // Identifiers that name a file answer with that file, and with their RDF
  // description when the client asks for one. Registered ahead of the
  // catch-all because the resource handler matches every path: without this
  // an image request for a plan receives the HTML description page and
  // renders nothing.
  //
  // Each project maps its own asset paths to folders (`project.json`). The
  // mounts follow the loaded project, so a project switch changes them.
  app.get(`${ASSETS_PATH}/*splat`, (request, response, next) => {
    const mount = findAssetMount(state.dataset.assets, request.path);
    if (!mount) {
      // The project has no folder for this path, so the file is missing.
      answerMissingFile(request, response, next, request.path);
      return;
    }
    createBlobRoute(mount)(request, response, next);
  });
  // The blob routes follow the loaded dataset, as minted blobs live in it.
  app.get(`${BLOBS_PATH}/*splat`, (request, response, next) =>
    createBlobRoute({
      mountPath: BLOBS_PATH,
      root: state.blobsDir,
      immutable: true,
    })(request, response, next),
  );

  // SPARQL Update cannot carry bytes, so a client uploads content
  // here first and references the returned content-addressed IRI in a
  // subsequent update. No dataset lock: an uploaded blob is inert until a
  // statement references it, so a concurrent upload cannot race a concurrent
  // commit the way a domain write can.
  app.post(BLOBS_PATH, (request, response) =>
    createBlobUploadRoute({
      blobsDir: state.blobsDir,
      publicBaseIri: state.publicBaseIri,
    })(request, response),
  );
}
