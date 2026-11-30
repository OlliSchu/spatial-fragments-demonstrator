import type { NextFunction, Request, Response } from "express";

import { prefersBlobBytes } from "./representations.js";
import { mediaTypeForExtension } from "../domain/mediaTypes.js";
import { BLOB_FORMAT } from "../domain/paths.js";
import { findBlob, type ResolvedBlob } from "../services/blobs.js";

export interface BlobMount {
  /** The path prefix this mount answers, for example `/assets`. */
  mountPath: string;
  /** The directory the prefix maps onto. */
  root: string;
  /**
   * Whether the bytes at one path can ever change. A content-addressed store
   * can be cached forever; an authored directory cannot.
   */
  immutable?: boolean;
}

/**
 * The blob description attached to a request that fell through to the RDF
 * resource handler. The handler uses it to advertise the file alongside the
 * RDF representations.
 */
export interface BlobLocals {
  blob?: { mediaType: string; byteSize: number };
}

/**
 * Whether a request asks for the bytes of a file rather than its description.
 * An explicit `format` is an instruction, not a preference. Anything other
 * than `blob` is a request for a description, which the resource handler
 * answers — including the 400 for a format that does not exist.
 */
function asksForBytes(request: Request, mediaType: string): boolean {
  const format =
    typeof request.query.format === "string"
      ? request.query.format.toLowerCase()
      : undefined;
  return (
    format === BLOB_FORMAT ||
    (format === undefined &&
      prefersBlobBytes(request.headers.accept, mediaType))
  );
}

/**
 * Answers a request for a file that is not on disk.
 *
 * The graph can refer to files that the repository does not have, for example
 * the pictures of the NBW project. A client that asks for the bytes gets the
 * status 404, so an image element fails and the viewer shows a placeholder. A
 * client that asks for a description goes on to the resource handler.
 */
export function answerMissingFile(
  request: Request,
  response: Response,
  next: NextFunction,
  relativePath: string,
): void {
  const extension = relativePath.slice(relativePath.lastIndexOf("."));
  const mediaType = mediaTypeForExtension(extension);
  if (!mediaType || !asksForBytes(request, mediaType)) {
    next();
    return;
  }
  response
    .status(404)
    .json({ error: `The file is not available: ${request.path}` });
}

/**
 * Serves the files of one mount, or defers to the RDF resource handler.
 *
 * This is registered ahead of the catch-all resource route, which otherwise
 * answers every path with a description and leaves an `<img>` holding an HTML
 * page. It is deliberately not `express.static`: the same identifier has to be
 * able to return its own RDF, and static middleware neither negotiates nor
 * falls through on a matched path.
 */
export function createBlobRoute(mount: BlobMount) {
  const prefix = mount.mountPath.endsWith("/")
    ? mount.mountPath.slice(0, -1)
    : mount.mountPath;

  return async function handleBlob(
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> {
    let relativePath: string;
    try {
      relativePath = decodeURIComponent(request.path.slice(prefix.length));
    } catch {
      // A malformed percent-escape is not a path this mount can resolve. The
      // resource handler decodes it too and owns the error.
      next();
      return;
    }

    let resolved: ResolvedBlob | undefined;
    try {
      resolved = await findBlob(mount.root, relativePath);
    } catch (error) {
      next(error);
      return;
    }
    if (!resolved) {
      answerMissingFile(request, response, next, relativePath);
      return;
    }

    const wantsBytes = asksForBytes(request, resolved.mediaType);

    if (!wantsBytes) {
      (response.locals as BlobLocals).blob = {
        mediaType: resolved.mediaType,
        byteSize: resolved.byteSize,
      };
      next();
      return;
    }

    response.set("Vary", "Accept");
    response.set(
      "Cache-Control",
      mount.immutable
        ? "public, max-age=31536000, immutable"
        : "public, max-age=60",
    );
    response.type(resolved.mediaType).sendFile(resolved.filePath, (error) => {
      if (error && !response.headersSent) {
        next(error);
      }
    });
  };
}
