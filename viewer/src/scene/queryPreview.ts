/** What a query is about to ask, drawn before the query runs. */
import {
  invertAffineMatrix,
  multiplyMatrices,
  transformPoint,
  type Aabb3,
  type Matrix4 as SpatialMatrix4,
} from "@spot-demonstrator/spatial-core";
import {
  BufferGeometry,
  DoubleSide,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  SphereGeometry,
  Sprite,
  Vector3,
  WireframeGeometry,
  type Object3D,
} from "three";

import { hasRegionExtent } from "../domain/geometry.js";
import type { SpatialContext, SpatialDataset } from "../domain/types.js";
import {
  outlineSegments,
  previewLines,
  roundedRectangle,
} from "./previewGeometry.js";
import type { ProjectedPlacement } from "./projectedSpaces.js";
import { boundedBox } from "./sceneObjects.js";
import { PREVIEW_COLOR } from "./viewportStyle.js";

/** The parts of a query preview. Each part is optional. */
export interface QueryPreview {
  /** The exact origin point, when the query starts from one. */
  point?: [number, number, number];
  /** Radius of the generated buffer, in world units. */
  radius?: number;
  /** The occurrence the query starts from, filled translucently. */
  originOccurrenceId?: string;
  /**
   * Everything within `distance` of the box `aabb`, in world units:
   * the box grown by the distance, with rounded edges and corners.
   *
   * This is the region that `spot-q:nearby` searches when its centre
   * is a space: it measures the gap between two boxes, not the
   * distance from a centre point, so a sphere would draw the wrong
   * region.
   */
  buffer?: { aabb: Aabb3; distance: number };
  /**
   * The footprint of `buffer` on the plan sheet that draws the space
   * `entityId` as a projection. `aabb` is in the frame of the
   * AssetSpace, and `entityToAsset` places the space there. The
   * footprint is the region seen from above: the box grown by the
   * distance, with rounded corners.
   */
  sheetBuffer?: {
    entityId: string;
    entityToAsset: SpatialMatrix4;
    aabb: Aabb3;
    distance: number;
  };
  /**
   * Puts a drag gizmo on the origin, for a point the user may move.
   *
   * Only a picked point can carry one: an origin that *is* an
   * occurrence has its position from the graph, and dragging it would
   * say the model had moved.
   */
  draggable?: boolean;
}

/**
 * The buffer around an origin point, as a wireframe ball. A solid ball would
 * hide the scene that it covers.
 *
 * Built with `WireframeGeometry`, not `EdgesGeometry`. The latter keeps only
 * edges whose faces meet above an angle threshold, and on a sphere, which is
 * smooth by construction, that discards nearly every line and leaves a few
 * stray arcs.
 */
export function radiusSphere(origin: Vector3, radius: number): LineSegments {
  const sphere = new LineSegments(
    new WireframeGeometry(new SphereGeometry(radius, 16, 8)),
    new LineBasicMaterial({ color: PREVIEW_COLOR, depthTest: false }),
  );
  sphere.position.copy(origin);
  sphere.renderOrder = 8;
  return sphere;
}

/** The search region on a sheet, as `QueryPreview.sheetBuffer` gives it. */
export type SheetBuffer = NonNullable<QueryPreview["sheetBuffer"]>;

/** The matrix from the AssetSpace into the sheet, if the matrix inverts. */
function assetToSheetMatrix(
  buffer: SheetBuffer,
  placement: ProjectedPlacement,
): SpatialMatrix4 | undefined {
  try {
    return multiplyMatrices(
      placement.intoSheet,
      invertAffineMatrix(buffer.entityToAsset),
    );
  } catch {
    return undefined;
  }
}

/** The outline of the region as seen from above, in world coordinates. */
function footprintOutline(
  buffer: SheetBuffer,
  assetToSheet: SpatialMatrix4,
  sheetToWorld: SpatialMatrix4,
): Vector3[] {
  const { min, max } = buffer.aabb;
  const center = [0, 1, 2].map((axis) => (min[axis]! + max[axis]!) / 2);
  return roundedRectangle(
    (max[0] - min[0]) / 2,
    (max[1] - min[1]) / 2,
    buffer.distance,
  ).map(([x, y]) => {
    const onSheet = transformPoint(assetToSheet, [
      center[0]! + x,
      center[1]! + y,
      center[2]!,
    ]);
    const world = transformPoint(sheetToWorld, [onSheet.x, onSheet.y, 0]);
    return new Vector3(world.x, world.y, world.z);
  });
}

/**
 * A light fill under an outline: a line one pixel wide disappears in the
 * grain of a scanned drawing. The outline is convex, so a fan from its centre
 * covers it.
 */
function footprintFill(outline: Vector3[]): Mesh {
  const middle = outline
    .reduce((sum, point) => sum.add(point), new Vector3())
    .divideScalar(outline.length);
  const fan = outline
    .slice(1)
    .flatMap((point, index) => [middle, outline[index]!, point]);
  const fill = new Mesh(
    new BufferGeometry().setFromPoints(fan),
    new MeshBasicMaterial({
      color: PREVIEW_COLOR,
      transparent: true,
      opacity: 0.14,
      side: DoubleSide,
      depthTest: false,
      depthWrite: false,
    }),
  );
  fill.renderOrder = 7;
  return fill;
}

/**
 * The footprint of a search region on a plan sheet, or undefined until the
 * sheet draws the space as a projection.
 *
 * The sheet knows the matrix from the space into the sheet. With the
 * placement of the space in the AssetSpace, that gives the matrix from the
 * AssetSpace into the sheet. Setting the depth on the sheet to zero then
 * draws the region as seen from above.
 */
export function sheetFootprint(
  buffer: SheetBuffer,
  placement: ProjectedPlacement | undefined,
): Group | undefined {
  if (!placement || buffer.distance <= 0) return undefined;
  const assetToSheet = assetToSheetMatrix(buffer, placement);
  if (!assetToSheet) return undefined;
  const outline = footprintOutline(
    buffer,
    assetToSheet,
    placement.sheetToWorld,
  );
  const footprint = new Group();
  footprint.add(footprintFill(outline), previewLines(outlineSegments(outline)));
  return footprint;
}

/** The translucent box of the occurrence that a query starts from. */
export function originOccurrenceBox(
  occurrenceId: string,
  dataset: SpatialDataset,
  context: SpatialContext | undefined,
): Object3D | undefined {
  const occurrence = context?.occurrences.find(
    (candidate) => candidate.id === occurrenceId,
  );
  const entity = occurrence
    ? dataset.scene.entities.get(occurrence.entityId)
    : undefined;
  if (!occurrence || !entity?.localAabb) return undefined;
  if (!hasRegionExtent(entity.localAabb)) return undefined;
  const box = boundedBox(
    entity.localAabb,
    occurrence.worldMatrix,
    PREVIEW_COLOR,
    0.2,
    true,
  );
  box.traverse((object) => {
    if (!(object instanceof Sprite)) object.renderOrder = 8;
  });
  return box;
}
