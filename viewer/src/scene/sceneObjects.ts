/** Small scene objects: tags, highlight groups, boxes, and context extents. */
import { colors } from "#shared/tokens/index.js";
import {
  BoxGeometry,
  BufferGeometry,
  EdgesGeometry,
  Group,
  Line,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Sprite,
  Vector3,
  type Object3D,
} from "three";
import type { SpatialContext } from "../domain/types.js";
import { areaRectangleCorners, hasRegionExtent } from "../domain/geometry.js";
import { identityMatrix } from "@spot-demonstrator/spatial-core";
import type {
  Aabb3,
  Matrix4 as SpatialMatrix4,
} from "@spot-demonstrator/spatial-core";
import { vector } from "./previewGeometry.js";

export function tag(object: Object3D, occurrenceId: string): void {
  object.userData.occurrenceId = occurrenceId;
  for (const child of object.children) tag(child, occurrenceId);
}

/**
 * Empties a group and releases what it owned.
 *
 * `keep` spares one subtree, disposing and removing everything else. It exists
 * for the query origin: its marker is being dragged by a gizmo attached to it,
 * so the preview around it is redrawn while the handle itself must survive.
 */
export function clearHighlightGroup(group: Group, keep?: Object3D): void {
  const survivors = new Set<Object3D>();
  if (keep) {
    for (let node: Object3D | null = keep; node; node = node.parent) {
      survivors.add(node);
    }
    keep.traverse((object) => survivors.add(object));
  }
  group.traverse((object) => {
    if (survivors.has(object)) return;
    // A sprite owns its material but not its map: every point marker shares
    // one disc texture, which outlives any context that draws with it.
    if (object instanceof Sprite) {
      object.material.dispose();
      return;
    }
    if (
      object instanceof Mesh ||
      object instanceof Line ||
      object instanceof LineSegments
    ) {
      object.geometry.dispose();
      const materials = Array.isArray(object.material)
        ? object.material
        : [object.material];
      for (const material of materials) {
        if (material instanceof MeshBasicMaterial) material.map?.dispose();
        material.dispose();
      }
    }
  });
  group.clear();
  // `clear` detaches every child, the spared one included, so it goes back.
  if (keep) group.add(keep);
}

export function boundedBox(
  bounds: Aabb3,
  worldMatrix: SpatialMatrix4,
  color: number,
  fillOpacity = 0,
  foreground = false,
  casingColor?: number,
): Object3D {
  const size = new Vector3(
    bounds.max[0] - bounds.min[0],
    bounds.max[1] - bounds.min[1],
    bounds.max[2] - bounds.min[2],
  );
  const geometry = new BoxGeometry(size.x, size.y, size.z);
  const group = new Group();
  // Drawn first, and slightly larger, so it reads as an edge around the
  // outline rather than as a second box. `linewidth` is not an option: WebGL
  // ignores it, so width has to come from geometry.
  if (casingColor !== undefined) {
    const casing = new LineSegments(
      new EdgesGeometry(geometry),
      new LineBasicMaterial({ color: casingColor, depthTest: !foreground }),
    );
    const widest = Math.max(size.x, size.y, size.z);
    const outset = Math.max(widest * 0.012, 1e-4);
    casing.scale.set(
      (size.x + outset) / Math.max(size.x, 1e-9),
      (size.y + outset) / Math.max(size.y, 1e-9),
      1,
    );
    casing.userData.casing = true;
    group.add(casing);
  }
  if (fillOpacity > 0) {
    group.add(
      new Mesh(
        geometry,
        new MeshBasicMaterial({
          color,
          transparent: true,
          opacity: fillOpacity,
          depthTest: !foreground,
          depthWrite: false,
        }),
      ),
    );
  }
  group.add(
    new LineSegments(
      new EdgesGeometry(geometry),
      new LineBasicMaterial({ color, depthTest: !foreground }),
    ),
  );
  group.position.set(
    (bounds.min[0] + bounds.max[0]) / 2,
    (bounds.min[1] + bounds.max[1]) / 2,
    (bounds.min[2] + bounds.max[2]) / 2,
  );
  group.applyMatrix4(new Matrix4().fromArray(worldMatrix));
  return group;
}

/**
 * The outline of the context itself. The root space is not an occurrence of
 * its own view, so its declared extent is drawn as a guide rather than as
 * content: it frames the entity spaces without being selectable.
 */
export function contextExtent(context: SpatialContext): Object3D | undefined {
  const bounds = context.bounds;
  if (!bounds || !hasRegionExtent(bounds)) return undefined;
  const color = colors.accent.blue.strong;
  if (context.nonzeroDimensions >= 3) {
    return boundedBox(bounds, identityMatrix(), color);
  }
  return new Line(
    new BufferGeometry().setFromPoints(
      areaRectangleCorners(bounds).map(vector),
    ),
    new LineBasicMaterial({ color, transparent: true, opacity: 0.75 }),
  );
}
