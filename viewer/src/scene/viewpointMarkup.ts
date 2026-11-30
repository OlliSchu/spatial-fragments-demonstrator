/** The markup of a BCF Viewpoint: its lines, its bitmap frames, its clipping planes. */
import { colors } from "#shared/tokens/index.js";
import {
  BufferGeometry,
  EdgesGeometry,
  Line,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Plane,
  PlaneGeometry,
  Vector3,
  type Object3D,
} from "three";

import type { ViewportState } from "../domain/types.js";
import { vector } from "./previewGeometry.js";

/** Whether an object is markup that `viewpointMarkup` made. */
export function isViewpointMarkup(object: Object3D): boolean {
  return object.userData.viewpointMarkup === true;
}

/** The clipping planes of a viewport state, for the renderer. */
export function clippingPlanes(state: ViewportState): Plane[] {
  return state.clippingPlanes.map((item) => {
    const normal = vector(item.direction).normalize();
    return new Plane(normal, -normal.dot(vector(item.location)));
  });
}

function markupLine(item: ViewportState["lines"][number]): Line {
  return new Line(
    new BufferGeometry().setFromPoints([vector(item.start), vector(item.end)]),
    new LineBasicMaterial({ color: colors.accent.yellow.strong }),
  );
}

/** The frame of a bitmap: where the image sits, not the image itself. */
function bitmapFrame(item: ViewportState["bitmaps"][number]): LineSegments {
  const normal = vector(item.normal).normalize();
  const up = vector(item.up).normalize();
  const right = new Vector3().crossVectors(up, normal).normalize();
  const marker = new LineSegments(
    new EdgesGeometry(new PlaneGeometry(item.height, item.height)),
    new LineBasicMaterial({ color: colors.accent.red.strong }),
  );
  marker.setRotationFromMatrix(new Matrix4().makeBasis(right, up, normal));
  marker.position.copy(vector(item.location));
  return marker;
}

/**
 * The lines and bitmap frames of a viewport state. Each object is marked, so
 * the next state removes it and leaves the projected spaces that share the
 * overlay group alone.
 */
export function viewpointMarkup(state: ViewportState): Object3D[] {
  const objects: Object3D[] = [
    ...state.lines.map(markupLine),
    ...state.bitmaps.map(bitmapFrame),
  ];
  for (const object of objects) object.userData.viewpointMarkup = true;
  return objects;
}
