/**
 * Spaces that belong on a plan sheet but have no appearance in the document
 * tree at all.
 *
 * A floor plan's rooms live only under the asset space, so there is no
 * occurrence to make visible: the geometry is created here, from the entity's
 * own extent and the matrix that maps it into the sheet's frame. The outlines
 * are drawn in the foreground, because a plan image sits in the same plane.
 * They are pickable by entity id: the graph asserts no occurrence for them on
 * the page, but a user still expects a click on a room to select it.
 */
import {
  multiplyMatrices,
  parseColumnMajorMatrixLiteral,
  transformAabb,
  transformPoint,
  type Aabb3,
  type Matrix4 as SpatialMatrix4,
  type SpatialOccurrence,
} from "@spot-demonstrator/spatial-core";
import { Group, Sprite, Vector3, type Object3D } from "three";

import { ROLE_APPEARANCE, type EntityRole } from "../domain/entityRoles.js";
import type { SpatialContext, SpatialDataset } from "../domain/types.js";
import type { ProjectedPickable } from "./CandidatePicker.js";
import {
  darken,
  footprintBorder,
  projectedBorderThickness,
  PROJECTED_BORDER_LIGHTNESS,
} from "./footprintBorder.js";
import { candidateClassOf } from "./hoverCandidates.js";
import {
  flattenOntoSheet,
  isMarkerEntity,
  regionCentre,
} from "./markerPlacement.js";
import { pointMarker, type MarkerCamera } from "./pointMarkers.js";
import { boundedBox } from "./sceneObjects.js";
import { PAGE_LAYER } from "./viewportStyle.js";

/** One space to draw on a sheet, as the plan queries give it. */
export interface Projection {
  entityId: string;
  sheetEntityId: string;
  matrixLiteral: string;
}

/** Where a projected space landed: into the sheet, then into the world. */
export interface ProjectedPlacement {
  intoSheet: SpatialMatrix4;
  sheetToWorld: SpatialMatrix4;
}

/** What the viewport gives for markers of the current view. */
export interface MarkerContext {
  viewportHeight(): number;
  markerCamera(): MarkerCamera;
  pictureArrow(
    role: EntityRole,
    worldMatrix: SpatialMatrix4,
    color: number,
  ): Sprite | undefined;
}

export interface ProjectedSpace {
  outline: Object3D;
  arrow?: Sprite;
  pickable: ProjectedPickable;
  placement: ProjectedPlacement;
}

interface Input {
  dataset: SpatialDataset;
  projection: Projection;
  sheet: SpatialOccurrence;
  intoSheet: SpatialMatrix4;
  role: EntityRole;
}

function pickableBase(input: Input) {
  const { dataset, projection, role } = input;
  const entity = dataset.scene.entities.get(projection.entityId);
  return {
    entityId: projection.entityId,
    label: dataset.labels.get(projection.entityId) ?? projection.entityId,
    role,
    candidateClass: candidateClassOf(entity, role, false),
    worldMatrix: input.sheet.worldMatrix,
  };
}

/**
 * A point as a marker, as in an asset context.
 *
 * The marker is placed in world space, never parented to the sheet. A sheet's
 * placement carries a page-to-metre scale of about 0.006, which would shrink
 * an unattenuated sprite to well under a pixel. The two matrices are composed
 * here instead, so only the position comes from the sheet.
 */
function markerProjection(
  input: Input,
  localAabb: Aabb3 | undefined,
  markers: MarkerContext,
) {
  const appearance = ROLE_APPEARANCE[input.role];
  const marker = pointMarker(
    markers.viewportHeight(),
    { color: appearance.color, foreground: true },
    markers.markerCamera(),
  );
  const onSheet = transformPoint(input.intoSheet, regionCentre(localAabb));
  const position = transformPoint(input.sheet.worldMatrix, [
    onSheet.x,
    onSheet.y,
    onSheet.z,
  ]);
  marker.position.set(position.x, position.y, position.z);
  const arrow = markers.pictureArrow(
    input.role,
    multiplyMatrices(input.sheet.worldMatrix, input.intoSheet),
    appearance.color,
  );
  arrow?.position.copy(marker.position);
  return {
    outline: marker,
    arrow,
    pickable: {
      ...pickableBase(input),
      markerPosition: new Vector3(position.x, position.y, position.z),
    },
  };
}

/**
 * A region as a footprint on the sheet.
 *
 * A plan shows footprints, not bodies, so the extent is flattened onto the
 * sheet's plane. The fill is denser than in an asset context, because it
 * competes with a printed drawing. A dark border of the same hue separates
 * neighbouring rooms. Its stroke is sized from the sheet, so every outline on
 * a page has the same weight, as in a drawn plan.
 */
function footprintProjection(input: Input, localAabb: Aabb3) {
  const appearance = ROLE_APPEARANCE[input.role];
  const footprint = flattenOntoSheet(transformAabb(input.intoSheet, localAabb));
  const body = boundedBox(
    footprint,
    input.sheet.worldMatrix,
    appearance.color,
    Math.max(appearance.fillOpacity, 0.22),
    true,
  );
  const sheetBounds = input.dataset.scene.entities.get(
    input.projection.sheetEntityId,
  )?.localAabb;
  const border = footprintBorder(
    footprint,
    input.sheet.worldMatrix,
    darken(appearance.color, PROJECTED_BORDER_LIGHTNESS),
    projectedBorderThickness(footprint, sheetBounds),
  );
  const group = new Group();
  group.add(body, border);
  return {
    outline: group,
    pickable: { ...pickableBase(input), bounds: footprint },
  };
}

/**
 * Puts the outline in its layer of the page.
 *
 * The plan image is transparent, so three.js draws it after opaque geometry
 * and paints over these outlines unless they have a render order. Within the
 * layer, containers go under the spaces they contain: every projection
 * disables the depth test, so draw order decides between two that overlap. A
 * border is drawn above every fill, not just its own. A marker keeps its own,
 * higher layer.
 */
function applyLayers(outline: Object3D, input: Input): void {
  const entity = input.dataset.scene.entities.get(input.projection.entityId);
  const projectedClass = candidateClassOf(entity, input.role, false);
  const layer =
    projectedClass === "container" || projectedClass === "storey"
      ? PAGE_LAYER.projectedContainer
      : PAGE_LAYER.projectedSpace;
  outline.traverse((object) => {
    if (!(object instanceof Sprite)) {
      object.renderOrder =
        object.userData.footprintBorder === true
          ? PAGE_LAYER.projectedBorder
          : layer;
    }
    object.userData.projectedEntityId = input.projection.entityId;
  });
}

/** The sheet occurrence and the matrix into the sheet, if both are valid. */
function placementOf(projection: Projection, context: SpatialContext) {
  const sheet = context.occurrences.find(
    (occurrence) => occurrence.entityId === projection.sheetEntityId,
  );
  if (!sheet) return undefined;
  try {
    return {
      sheet,
      intoSheet: parseColumnMajorMatrixLiteral(projection.matrixLiteral),
    };
  } catch {
    return undefined;
  }
}

/**
 * Builds one projected space, or nothing when its entity, its sheet, or its
 * matrix is missing.
 *
 * A point is a marker, for the same reason as in `show`: the dot carries a
 * location at any zoom. `isMarkerEntity` is the single answer to "is this
 * drawn as a marker", so the two paths cannot disagree about a point.
 */
export function buildProjectedSpace(
  projection: Projection,
  dataset: SpatialDataset,
  context: SpatialContext,
  markers: MarkerContext,
): ProjectedSpace | undefined {
  const entity = dataset.scene.entities.get(projection.entityId);
  const placement = placementOf(projection, context);
  if (!entity || !placement) return undefined;
  const role = dataset.roles.get(projection.entityId) ?? "unclassified";
  const input: Input = { dataset, projection, role, ...placement };
  const built =
    isMarkerEntity(entity) || !entity.localAabb
      ? markerProjection(input, entity.localAabb, markers)
      : footprintProjection(input, entity.localAabb);
  applyLayers(built.outline, input);
  if ("arrow" in built && built.arrow) {
    built.arrow.userData.projectedEntityId = projection.entityId;
  }
  return {
    ...built,
    placement: {
      intoSheet: placement.intoSheet,
      sheetToWorld: placement.sheet.worldMatrix,
    },
  };
}
