import type { Request, Response } from "express";

import { BlobRejected, uploadBlob } from "../services/blobs.js";

/**
 * `POST /blobs`, the upload half of the content-addressed store.
 *
 * SPARQL Update cannot carry bytes, so a client uploads content here
 * first and references the returned IRI in a subsequent update. This replaces
 * `CommandBlob`, which travelled inside a typed `MutationCommand` and was
 * persisted by `persistCommandBlobs` ahead of the commit it belonged to — the
 * same "write the file before the statement that names it" ordering, just
 * split across two requests instead of one, because a raw SPARQL Update has
 * nowhere to carry a payload.
 *
 * The gap this admits: a blob with no referencing statement, an orphan
 * invisible to every query and removable by a sweep. The gap it closes is the
 * one that matters — a statement referencing a blob that does not exist —
 * because the upload completes and the client holds the IRI before the update
 * naming it is ever sent.
 */
export function createBlobUploadRoute(options: {
  blobsDir: string;
  publicBaseIri: string;
}) {
  return async function handleUpload(
    request: Request,
    response: Response,
  ): Promise<void> {
    const mediaType = request.headers["content-type"]
      ?.split(";", 1)[0]
      ?.trim()
      .toLowerCase();
    if (!mediaType) {
      response
        .status(400)
        .json({ error: "A blob upload needs a Content-Type header." });
      return;
    }
    const body = request.body as unknown;
    if (!Buffer.isBuffer(body)) {
      response
        .status(400)
        .json({ error: "The blob body must be sent as raw bytes." });
      return;
    }

    try {
      response
        .status(201)
        .json(
          await uploadBlob(
            options.blobsDir,
            options.publicBaseIri,
            body,
            mediaType,
          ),
        );
    } catch (error) {
      if (error instanceof BlobRejected) {
        response
          .status(422)
          .json({ error: error.message, kind: "blob-rejected" });
        return;
      }
      throw error;
    }
  };
}
