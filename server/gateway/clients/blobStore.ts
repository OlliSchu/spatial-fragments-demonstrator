import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { mkdir, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  extensionForMediaType,
  isServableMediaType,
  mediaTypeForExtension,
  servableMediaTypes,
} from "../domain/mediaTypes.js";

export interface ResolvedBlob {
  /** The absolute path of the file on disk. */
  filePath: string;
  mediaType: string;
  byteSize: number;
}

export class BlobRejected extends Error {}

/**
 * Resolves one request path against a mounted directory.
 *
 * Returns `undefined` when nothing servable is there, which is what lets the
 * caller fall through to the RDF resource handler: an identifier under
 * `/assets/` may well have statements about it and no file beside them.
 */
export async function resolveBlob(
  root: string,
  relativePath: string,
): Promise<ResolvedBlob | undefined> {
  // `path.resolve` collapses `..` before the prefix check, so a traversal
  // attempt lands outside the root and is refused rather than followed.
  const filePath = path.resolve(
    root,
    `.${path.posix.resolve("/", relativePath)}`,
  );
  if (filePath !== root && !filePath.startsWith(root + path.sep)) {
    return undefined;
  }

  const mediaType = mediaTypeForExtension(path.extname(filePath));
  if (!mediaType) {
    return undefined;
  }

  const stats = await stat(filePath).catch(() => undefined);
  if (!stats?.isFile()) {
    return undefined;
  }

  return { filePath, mediaType, byteSize: stats.size };
}

export interface StoredBlob {
  /** The lowercase hex SHA-256 of the bytes. */
  digest: string;
  /** The name the blob has inside the store, `<digest><extension>`. */
  name: string;
  filePath: string;
  mediaType: string;
  byteSize: number;
}

/**
 * Writes bytes into a content-addressed store.
 *
 * The name is derived from the digest, so writing the same bytes twice is one
 * blob and one identifier. That is what makes the mutation log replayable: an
 * entry that references a blob names it by content, and re-committing the entry
 * cannot produce a second copy or a dangling reference.
 */
export async function putBlob(
  root: string,
  bytes: Uint8Array,
  mediaType: string,
): Promise<StoredBlob> {
  if (!isServableMediaType(mediaType)) {
    throw new BlobRejected(
      `"${mediaType}" is not a stored media type. Permitted: ${servableMediaTypes().join(", ")}.`,
    );
  }
  if (bytes.byteLength === 0) {
    throw new BlobRejected("A blob cannot be empty.");
  }

  const digest = createHash("sha256").update(bytes).digest("hex");
  const name = `${digest}${extensionForMediaType(mediaType)}`;
  const filePath = path.join(root, name);

  const existing = await stat(filePath).catch(() => undefined);
  if (existing?.isFile()) {
    // Same content, same name. Rewriting it would only risk truncating a file a
    // concurrent reader is streaming.
    return {
      digest,
      name,
      filePath,
      mediaType,
      byteSize: existing.size,
    };
  }

  await mkdir(root, { recursive: true });
  await writeFile(filePath, bytes, { flag: "wx" }).catch((error: unknown) => {
    // `wx` loses a race against another writer of the same content. The bytes
    // are identical by construction, so the loser has nothing to correct.
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
      throw error;
    }
  });

  return { digest, name, filePath, mediaType, byteSize: bytes.byteLength };
}

/** A temporary blob directory for this process, removed when it exits. */
export function createSessionBlobsDir(): string {
  const directory = mkdtempSync(path.join(os.tmpdir(), "graph-gateway-blobs-"));
  process.once("exit", () =>
    rmSync(directory, { recursive: true, force: true }),
  );
  return directory;
}
