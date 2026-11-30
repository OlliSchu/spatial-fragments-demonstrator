/** Finds and stores the files that the gateway serves. */
import {
  putBlob,
  resolveBlob,
  type ResolvedBlob,
} from "../clients/blobStore.js";
import { BLOBS_PATH } from "../domain/paths.js";

export { BlobRejected, type ResolvedBlob } from "../clients/blobStore.js";

/** The file at a path below a mounted directory, if one is servable. */
export function findBlob(
  root: string,
  relativePath: string,
): Promise<ResolvedBlob | undefined> {
  return resolveBlob(root, relativePath);
}

export interface UploadedBlob {
  /** The content-addressed IRI of the blob. */
  iri: string;
  mediaType: string;
  byteSize: number;
}

/** The IRI of a stored blob below the public base IRI. */
function blobIri(name: string, publicBaseIri: string): string {
  const base = publicBaseIri.endsWith("/")
    ? publicBaseIri
    : `${publicBaseIri}/`;
  return new URL(`${BLOBS_PATH.slice(1)}/${name}`, base).href;
}

/** Stores the bytes of an upload. Throws `BlobRejected` for invalid bytes. */
export async function uploadBlob(
  blobsDir: string,
  publicBaseIri: string,
  bytes: Uint8Array,
  mediaType: string,
): Promise<UploadedBlob> {
  const stored = await putBlob(blobsDir, bytes, mediaType);
  return {
    iri: blobIri(stored.name, publicBaseIri),
    mediaType: stored.mediaType,
    byteSize: stored.byteSize,
  };
}
