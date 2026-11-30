/**
 * The scene objects of the occurrences of a context: markers for points,
 * boxes for volumes, outlines for areas, and the surfaces that can show a
 * picture, a plan page, or a model.
 */
import {
  isPageMediaType,
  multiplyMatrices,
  type SpatialOccurrence,
} from "@spot-demonstrator/spatial-core";
import {
  BufferGeometry,
  Line,
  LineBasicMaterial,
  Matrix4,
  Sprite,
  type Object3D,
} from "three";

import { ROLE_APPEARANCE, type EntityRole } from "../domain/entityRoles.js";
import { areaRectangleCorners } from "../domain/geometry.js";
import type { SpatialContext, SpatialDataset } from "../domain/types.js";
import { SPOT_POINT_SPACE } from "../domain/vocabulary.js";
import { markerOrigin } from "./markerPlacement.js";
import { POINT_MARKER_PIXELS, pointMarker } from "./pointMarkers.js";
import { vector } from "./previewGeometry.js";
import type { MarkerContext } from "./projectedSpaces.js";
import { boundedBox, tag } from "./sceneObjects.js";
import type { ModelSurface, TextureSurface } from "./surfaces.js";
import { AREA_TYPES, PAGE_LAYER, VOLUME_TYPES } from "./viewportStyle.js";

export interface OccurrenceObjects {
  object: Object3D;
  arrow?: Sprite;
  /** The IFC model of the occurrence, if the graph names one. */
  model?: ModelSurface;
  /** The picture or the page of the occurrence, if the gateway serves it. */
  texture?: TextureSurface;
}

type Entity = NonNullable<
  ReturnType<SpatialDataset["scene"]["entities"]["get"]>
>;

interface Input {
  occurrence: SpatialOccurrence;
  entity: Entity;
  dataset: SpatialDataset;
  role: EntityRole;
  markers: MarkerContext;
  resolveUrl: (reference: string) => string | undefined;
}

/**
 * A point is a marker wherever it appears, extent or none. On a plan sheet a
 * PointSpace does carry a region, the crop of the page it was pinned to, but
 * that region says nothing about the point.
 */
function pointObject(input: Input, pixels: number, withArrow: boolean) {
  const { occurrence, entity, markers, role } = input;
  const color = ROLE_APPEARANCE[role].color;
  const object = pointMarker(
    markers.viewportHeight(),
    { color, pixels, foreground: true },
    markers.markerCamera(),
  );
  object.position.copy(markerOrigin(entity.localAabb, occurrence.worldMatrix));
  if (!withArrow) return { object };
  const arrow = markers.pictureArrow(role, occurrence.worldMatrix, color);
  arrow?.position.copy(object.position);
  return { object, arrow };
}

/**
 * A volume as a box. A model keeps its box: the box is what the graph states,
 * and it stays the outline that selection and queries work with.
 */
function volumeObject(input: Input) {
  const { occurrence, entity, dataset, role } = input;
  const appearance = ROLE_APPEARANCE[role];
  const object = boundedBox(
    entity.localAabb!,
    occurrence.worldMatrix,
    appearance.color,
    appearance.fillOpacity,
  );
  const modelFile = dataset.modelFiles.get(occurrence.entityId);
  const modelUrl = input.resolveUrl(modelFile?.url ?? "");
  if (!modelFile || !modelUrl) return { object };
  return {
    object,
    model: {
      url: modelUrl,
      worldMatrix: multiplyMatrices(
        occurrence.worldMatrix,
        modelFile.modelToSpace,
      ),
    },
  };
}

function areaObject(input: Input) {
  const points = areaRectangleCorners(input.entity.localAabb!).map(vector);
  const object = new Line(
    new BufferGeometry().setFromPoints(points),
    new LineBasicMaterial({ color: ROLE_APPEARANCE[input.role].color }),
  );
  object.applyMatrix4(new Matrix4().fromArray(input.occurrence.worldMatrix));
  return { object };
}

function shapeOf(input: Input) {
  const { entity } = input;
  if (entity.types.includes(SPOT_POINT_SPACE)) {
    return pointObject(input, POINT_MARKER_PIXELS, true);
  }
  if (entity.types.some((type) => VOLUME_TYPES.has(type)) && entity.localAabb) {
    return volumeObject(input);
  }
  if (entity.types.some((type) => AREA_TYPES.has(type)) && entity.localAabb) {
    return areaObject(input);
  }
  // Nothing here states an extent to draw. A smaller marker than a point
  // gets: this is a fallback for something the viewer could not place.
  return pointObject(input, POINT_MARKER_PIXELS * 0.65, false);
}

/**
 * The picture or page of an occurrence. The graph states an identifier, not
 * a URL that this page can load. Anything the gateway does not serve as bytes
 * resolves to `undefined`, and the occurrence is then not offered as a
 * surface at all.
 */
function textureOf(input: Input): TextureSurface | undefined {
  const { entity, occurrence } = input;
  const url = input.resolveUrl(entity.textureRef ?? "");
  if (!url || !isPageMediaType(entity.textureMediaType) || !entity.localAabb) {
    return undefined;
  }
  return {
    url,
    mediaType: entity.textureMediaType,
    crop: entity.textureCrop,
    bounds: entity.localAabb,
    worldMatrix: occurrence.worldMatrix,
  };
}

/**
 * On a page every occurrence shares one plane, so draw order alone decides
 * which of two overlapping sheets is readable. The sheets sit above the
 * document space that frames them and below the spaces projected onto them.
 * Markers carry their own, higher layer.
 */
function applyPageLayer(
  object: Object3D,
  occurrence: SpatialOccurrence,
  context: SpatialContext,
): void {
  if (context.kind !== "document") return;
  const layer =
    occurrence.entityId === context.rootEntityId
      ? PAGE_LAYER.documentSpace
      : PAGE_LAYER.sheet;
  object.traverse((child) => {
    if (!(child instanceof Sprite)) child.renderOrder = layer;
  });
}

/**
 * Builds the objects of one occurrence, or nothing when the dataset does not
 * describe its entity.
 *
 * The root frames its own view, so it keeps the guide colour whatever it
 * represents. Everything else is coloured by what it stands for.
 */
export function buildOccurrenceObjects(
  occurrence: SpatialOccurrence,
  dataset: SpatialDataset,
  context: SpatialContext,
  markers: MarkerContext,
  resolveUrl: (reference: string) => string | undefined,
): OccurrenceObjects | undefined {
  const entity = dataset.scene.entities.get(occurrence.entityId);
  if (!entity) return undefined;
  const role: EntityRole =
    occurrence.entityId === context.rootEntityId
      ? "building"
      : (dataset.roles.get(occurrence.entityId) ?? "unclassified");
  const input: Input = {
    occurrence,
    entity,
    dataset,
    role,
    markers,
    resolveUrl,
  };
  const built: OccurrenceObjects = shapeOf(input);
  tag(built.object, occurrence.id);
  applyPageLayer(built.object, occurrence, context);
  if (built.arrow) tag(built.arrow, occurrence.id);
  const texture = textureOf(input);
  return texture ? { ...built, texture } : built;
}
