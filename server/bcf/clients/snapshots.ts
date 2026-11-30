import type { BcfViewpoint } from "#shared/bcf-projection/index.js";

/**
 * Snapshot bytes.
 *
 * The bytes are not this service's to hold. `BcfViewpoint.snapshotUrl` is
 * resolved by `shared/bcf-projection` from the graph's `dcat:downloadURL`,
 * and the file itself is served by the graph gateway's `/assets` mount.
 * This module only fetches what the graph already points at. A second
 * copy of the image inside this service would be a second thing to keep in
 * step with the dataset.
 */

/** Media types for the two snapshot formats BCF allows. */
const MEDIA_TYPES: Record<"png" | "jpg", string> = {
  png: "image/png",
  jpg: "image/jpeg",
};

export function snapshotMediaType(type: "png" | "jpg"): string {
  return MEDIA_TYPES[type];
}

export interface SnapshotBytes {
  bytes: Uint8Array;
  mediaType: string;
  snapshotType: "png" | "jpg";
}

/**
 * Fetches the bytes a Viewpoint's snapshot URL points at.
 *
 * Returns `undefined` when the Viewpoint has no snapshot at all. Throws when it
 * has one that cannot be read: the two are different answers, and the callers
 * treat them differently. The single-snapshot route turns the first into a 404
 * and reports the second; the export leaves a failed snapshot out and still
 * succeeds.
 */
export async function fetchSnapshot(
  viewpoint: BcfViewpoint,
  fetchImplementation: typeof globalThis.fetch,
): Promise<SnapshotBytes | undefined> {
  if (!viewpoint.snapshotUrl) return undefined;
  const response = await fetchImplementation(viewpoint.snapshotUrl);
  if (!response.ok) {
    throw new Error(
      `The snapshot of Viewpoint ${JSON.stringify(viewpoint.guid)} is not readable: ` +
        `${viewpoint.snapshotUrl} answered ${response.status}.`,
    );
  }
  // `snapshotType` comes from the graph and is what the BCF response already
  // advertises. The upstream content type is not used: a mount that answers
  // `application/octet-stream` would otherwise contradict the JSON.
  const snapshotType = viewpoint.snapshotType ?? "png";
  return {
    bytes: new Uint8Array(await response.arrayBuffer()),
    mediaType: snapshotMediaType(snapshotType),
    snapshotType,
  };
}
