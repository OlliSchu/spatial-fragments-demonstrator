import type { Quad } from "@rdfjs/types";
import {
  buildSpatialView,
  normalizeScene,
  SPATIAL_EPSILON,
  type Aabb3,
  type SpatialScene,
} from "@spot-demonstrator/spatial-core";

import {
  objectValues,
  subjectsOfType,
  type BrowserQuadStore,
} from "./rdfDataset.js";
import {
  BCF_PROJECT,
  BCF_REFERENCE_SPACE,
  DCTERMS_IDENTIFIER,
  DCTERMS_TITLE,
  RDFS_LABEL,
  SPOT_ASSET_SPACE,
  SPOT_DOCUMENT_SPACE,
  SPOT_REPRESENTS,
} from "./vocabulary.js";
import { buildEntityRoles } from "./entityRoles.js";
import { buildModelFiles } from "./modelFiles.js";
import type { ContextGroup, SpatialContext, SpatialDataset } from "./types.js";

function labelOf(quads: Quad[], id: string): string {
  return (
    objectValues(quads, id, RDFS_LABEL)[0] ??
    objectValues(quads, id, DCTERMS_TITLE)[0] ??
    id.split(/[\/#]/u).at(-1) ??
    id
  );
}

function dimensionCount(bounds: Aabb3 | undefined): number {
  if (!bounds) return 0;
  return bounds.max.filter(
    (value, index) =>
      Math.abs(value - (bounds.min[index] as number)) > SPATIAL_EPSILON,
  ).length;
}

function context(
  scene: ReturnType<typeof normalizeScene>,
  labels: Map<string, string>,
  rootEntityId: string,
  kind: "asset" | "document",
): SpatialContext {
  const entity = scene.entities.get(rootEntityId);
  const bounds = entity?.localAabb;
  const nonzeroDimensions = dimensionCount(bounds);
  return {
    rootEntityId,
    kind,
    label: labels.get(rootEntityId) ?? rootEntityId,
    unitId: entity?.lengthUnitId,
    axisDirections: entity?.axisDirections,
    bounds,
    nonzeroDimensions,
    cameraMode:
      bounds && nonzeroDimensions < 3 ? "orthographic" : "perspective",
    warning:
      kind === "document" && !bounds
        ? "This Document Space has no bounds. Perspective navigation is active."
        : undefined,
    occurrences: buildSpatialView(scene, rootEntityId).occurrences,
  };
}

/**
 * Groups Entity Spaces by what they `spot:represents`, so two spaces of the
 * same referent (a room split into a `_2` duplicate on import, say) can be
 * marked as related without being folded into one row.
 */
function buildSpacesByReferent(quads: Quad[]): Map<string, string[]> {
  const spacesByReferent = new Map<string, string[]>();
  for (const quad of quads) {
    if (quad.predicate.value !== SPOT_REPRESENTS) continue;
    const spaces = spacesByReferent.get(quad.object.value) ?? [];
    spaces.push(quad.subject.value);
    spacesByReferent.set(quad.object.value, spaces);
  }
  return spacesByReferent;
}

function sharesEntity(left: SpatialContext, right: SpatialContext): boolean {
  const leftEntities = new Set(
    left.occurrences.map(({ entityId }) => entityId),
  );
  return right.occurrences.some(({ entityId }) => leftEntities.has(entityId));
}

export function buildSpatialDataset(
  store: BrowserQuadStore,
  scene: SpatialScene = normalizeScene(store),
): SpatialDataset {
  const labels = new Map(
    [...scene.entities.keys()].map((id) => [id, labelOf(store.quads, id)]),
  );
  const assets = subjectsOfType(store.quads, SPOT_ASSET_SPACE)
    .filter((id) => scene.entities.has(id))
    .map((id) => context(scene, labels, id, "asset"));
  const documents = subjectsOfType(store.quads, SPOT_DOCUMENT_SPACE)
    .filter((id) => scene.entities.has(id))
    .map((id) => context(scene, labels, id, "document"))
    .sort((left, right) => left.label.localeCompare(right.label));
  const groups: ContextGroup[] = [];
  const assignedAssets = new Set<string>();
  const assignedDocuments = new Set<string>();

  for (const projectResourceIri of subjectsOfType(store.quads, BCF_PROJECT)) {
    const assetSpaceId = objectValues(
      store.quads,
      projectResourceIri,
      BCF_REFERENCE_SPACE,
    )[0];
    const asset = assets.find(
      ({ rootEntityId }) => rootEntityId === assetSpaceId,
    );
    if (!asset || !assetSpaceId) continue;
    assignedAssets.add(assetSpaceId);
    const relatedDocuments = documents.filter((document) => {
      const related = sharesEntity(asset, document);
      if (related) assignedDocuments.add(document.rootEntityId);
      return related;
    });
    const projectId = objectValues(
      store.quads,
      projectResourceIri,
      DCTERMS_IDENTIFIER,
    )[0];
    groups.push({
      id: projectResourceIri,
      label: labelOf(store.quads, projectResourceIri),
      projectId,
      projectResourceIri,
      assetSpaceId,
      contexts: [asset, ...relatedDocuments],
    });
  }

  for (const asset of assets.filter(
    ({ rootEntityId }) => !assignedAssets.has(rootEntityId),
  )) {
    const relatedDocuments = documents.filter((document) => {
      const related = sharesEntity(asset, document);
      if (related) assignedDocuments.add(document.rootEntityId);
      return related;
    });
    groups.push({
      id: asset.rootEntityId,
      label: asset.label,
      assetSpaceId: asset.rootEntityId,
      contexts: [asset, ...relatedDocuments],
    });
  }

  const unassigned = documents.filter(
    ({ rootEntityId }) => !assignedDocuments.has(rootEntityId),
  );
  if (unassigned.length > 0) {
    groups.push({
      id: "dataset:unassigned-document-spaces",
      label: "Unassigned Document Spaces",
      contexts: unassigned,
    });
  }

  const modelFiles = buildModelFiles(store.quads, scene);
  return {
    scene,
    groups,
    labels,
    roles: buildEntityRoles(store.quads, new Set(modelFiles.keys())),
    modelFiles,
    spacesByReferent: buildSpacesByReferent(store.quads),
  };
}
