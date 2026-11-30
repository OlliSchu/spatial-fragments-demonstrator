import type { Quad } from "@rdfjs/types";
import {
  identityMatrix,
  invertAffineMatrix,
  type Matrix4,
  type SpatialScene,
} from "@spot-demonstrator/spatial-core";

import { objectValues } from "./rdfDataset.js";
import {
  DCAT_ACCESS_URL,
  DCAT_DISTRIBUTION,
  DCAT_DOWNLOAD_URL,
  DCAT_MEDIA_TYPE,
  MEDIA_TYPE_IFC,
  SPOT,
  SPOT_REPRESENTS,
} from "./vocabulary.js";

const SPOT_DOCUMENT_APPEARANCE = `${SPOT}DocumentAppearance`;

/** The IFC file a space shows, and where the file's frame sits in the space. */
export interface ModelFile {
  url: string;
  /**
   * Maps the coordinates of the IFC file into the local frame of the space.
   * The model is drawn at the occurrence's world matrix times this one.
   */
  modelToSpace: Matrix4;
}

/**
 * Finds the IFC file of every Entity Space that shows a model.
 *
 * A graph states this in one of two ways:
 *
 * - The Blender add-on exports the file like a plan sheet. The file is a
 *   `spot:DocumentSpace` with the distribution, and the space has a
 *   `spot:DocumentAppearance` in it. The model is in the coordinates of the
 *   document, so the space reads it through the inverse of that appearance.
 * - A space `spot:represents` a `dcat:Dataset` with the distribution. The
 *   local frame of the space is then the frame of the IFC project.
 *
 * Either way, the distribution that carries the STEP media type is the model
 * file. The document form is read from the normalized scene, which already
 * holds the document's distribution and the appearance matrix.
 */
export function buildModelFiles(
  quads: Quad[],
  scene: SpatialScene,
): Map<string, ModelFile> {
  const files = new Map<string, ModelFile>();

  for (const placement of [...scene.placements.values()].sort((left, right) =>
    left.id.localeCompare(right.id),
  )) {
    if (placement.type !== SPOT_DOCUMENT_APPEARANCE) continue;
    if (files.has(placement.entityId)) continue;
    const document = placement.parentEntityId
      ? scene.entities.get(placement.parentEntityId)
      : undefined;
    if (!document?.geometryRef) continue;
    if (document.geometryMediaType !== MEDIA_TYPE_IFC) continue;
    files.set(placement.entityId, {
      url: document.geometryRef,
      modelToSpace: invertAffineMatrix(placement.localMatrix),
    });
  }

  for (const quad of quads) {
    if (quad.predicate.value !== SPOT_REPRESENTS) continue;
    if (files.has(quad.subject.value)) continue;
    for (const distribution of objectValues(
      quads,
      quad.object.value,
      DCAT_DISTRIBUTION,
    )) {
      if (
        !objectValues(quads, distribution, DCAT_MEDIA_TYPE).includes(
          MEDIA_TYPE_IFC,
        )
      ) {
        continue;
      }
      const url =
        objectValues(quads, distribution, DCAT_DOWNLOAD_URL)[0] ??
        objectValues(quads, distribution, DCAT_ACCESS_URL)[0];
      if (url) {
        files.set(quad.subject.value, { url, modelToSpace: identityMatrix() });
      }
    }
  }
  return files;
}
