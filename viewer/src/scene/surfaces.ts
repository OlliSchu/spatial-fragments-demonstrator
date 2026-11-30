/** The texture planes of pictures and plans, and the surfaces of models. */
import { Group, Mesh, PlaneGeometry, Texture } from "three";
import type {
  Aabb3,
  Matrix4 as SpatialMatrix4,
  TextureCrop,
} from "@spot-demonstrator/spatial-core";

/**
 * The longer edge of a rasterized PDF page, in pixels. An A3 sheet at this size
 * is about 250 dpi, which keeps the room numbers of a plan legible when the
 * camera is close to the sheet.
 */
export const PDF_PAGE_LONG_EDGE = 4096;

export function texturePlaneGeometry(bounds: Aabb3): PlaneGeometry {
  const extents = [
    bounds.max[0] - bounds.min[0],
    bounds.max[1] - bounds.min[1],
    bounds.max[2] - bounds.min[2],
  ];
  const center = [
    (bounds.min[0] + bounds.max[0]) / 2,
    (bounds.min[1] + bounds.max[1]) / 2,
    (bounds.min[2] + bounds.max[2]) / 2,
  ] as [number, number, number];
  const collapsedAxis = extents.reduce(
    (smallestIndex, value, index, values) =>
      value < (values[smallestIndex] as number) ? index : smallestIndex,
    0,
  );

  let geometry: PlaneGeometry;
  switch (collapsedAxis) {
    case 0:
      geometry = new PlaneGeometry(
        Math.max(extents[2] as number, 0.001),
        Math.max(extents[1] as number, 0.001),
      );
      geometry.rotateY(Math.PI / 2);
      break;
    case 1:
      geometry = new PlaneGeometry(
        Math.max(extents[0] as number, 0.001),
        Math.max(extents[2] as number, 0.001),
      );
      geometry.rotateX(-Math.PI / 2);
      break;
    default:
      geometry = new PlaneGeometry(
        Math.max(extents[0] as number, 0.001),
        Math.max(extents[1] as number, 0.001),
      );
      break;
  }
  geometry.translate(...center);
  return geometry;
}

export function applyTextureCrop(
  texture: Texture,
  crop: TextureCrop | undefined,
): void {
  if (!crop) return;
  texture.offset.set(crop.uMin, crop.vMin);
  texture.repeat.set(crop.uMax - crop.uMin, crop.vMax - crop.vMin);
}

/**
 * A surface that *can* show an image, once the user asks for it.
 *
 * Nothing here is loaded when the context opens. A document context holds one
 * plan and every region that cites it; loading them all would fetch the same
 * page once per region and cover the regions with copies of it. The mesh is
 * built on the first request and torn down when the image is hidden again.
 */
export interface TextureSurface {
  url: string;
  /** Selects the decoder: a raster image or a one-page PDF. */
  mediaType?: string;
  crop?: TextureCrop;
  bounds: Aabb3;
  worldMatrix: SpatialMatrix4;
  /** Defaults to true. The page of the context is scenery, not an occurrence. */
  selectable?: boolean;
  mesh?: Mesh;
}

/**
 * An IFC model that one occurrence can show. Like an image, it is only
 * registered when the context is drawn, and loaded when the user asks for it.
 */
export interface ModelSurface {
  url: string;
  /** Places the coordinates of the file in the context. */
  worldMatrix: SpatialMatrix4;
  object?: Group;
}
