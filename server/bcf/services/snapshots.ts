/** The snapshot image of a Viewpoint, from the blob mount of the gateway. */
import type { BcfViewpoint } from "#shared/bcf-projection/index.js";

import { fetchSnapshot, type SnapshotBytes } from "../clients/snapshots.js";
import { BcfError } from "../domain/bcfError.js";

/**
 * The snapshot bytes. No snapshot is a 404 about the snapshot, not about the
 * Viewpoint: the Viewpoint itself is fine, it simply carries no image.
 */
export async function viewpointSnapshot(
  viewpoint: BcfViewpoint,
  viewpointGuid: string,
  fetchImplementation: typeof globalThis.fetch,
): Promise<SnapshotBytes> {
  const snapshot = await fetchSnapshot(viewpoint, fetchImplementation);
  if (!snapshot) {
    throw new BcfError(
      `Viewpoint ${JSON.stringify(viewpointGuid)} has no snapshot.`,
      404,
    );
  }
  return snapshot;
}
