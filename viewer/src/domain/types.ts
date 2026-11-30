import type {
  Aabb3,
  AxisDirections,
  SpatialOccurrence,
  SpatialScene,
} from "@spot-demonstrator/spatial-core";

import type { EntityRole } from "./entityRoles.js";
import type { ModelFile } from "./modelFiles.js";

export type SpatialContextKind = "asset" | "document";

export interface SpatialContext {
  rootEntityId: string;
  kind: SpatialContextKind;
  label: string;
  unitId?: string;
  axisDirections?: AxisDirections;
  bounds?: Aabb3;
  nonzeroDimensions: number;
  cameraMode: "orthographic" | "perspective";
  warning?: string;
  occurrences: SpatialOccurrence[];
}

export interface ContextGroup {
  id: string;
  label: string;
  projectId?: string;
  projectResourceIri?: string;
  assetSpaceId?: string;
  contexts: SpatialContext[];
}

export interface SpatialDataset {
  scene: SpatialScene;
  groups: ContextGroup[];
  labels: Map<string, string>;
  /** What each Entity Space represents. Absent for spaces without a referent. */
  roles: Map<string, EntityRole>;
  /** The IFC file of each space that shows a model, by space id. */
  modelFiles: Map<string, ModelFile>;
  /**
   * Every space that `spot:represents` the same referent, keyed by referent
   * id. Two spaces of one referent (a room split across a `_2` duplicate,
   * say) stay as separate rows in the outliner; this is what lets the UI
   * mark them as related without folding them together.
   */
  spacesByReferent: Map<string, string[]>;
}

export interface ViewerCameraState {
  projection: "perspective" | "orthographic";
  position: [number, number, number];
  direction: [number, number, number];
  up: [number, number, number];
  fieldOfView?: number;
  viewToWorldScale?: number;
  /**
   * Only set when the state was captured from the viewport. Playback ignores
   * it — the viewport is sized by its container, not by the Viewpoint — but BCF
   * requires it on a camera, so a capture has to carry it.
   */
  aspectRatio?: number;
  /**
   * How far in front of the camera the orbit pivot sat, in world units.
   *
   * `direction` is a unit vector because that is what BCF stores, so it cannot
   * say where along itself the user was turning. Without this, restoring a
   * camera put the pivot one unit ahead of the eye: orbiting then swung about a
   * point at arm's length instead of about the model, and every zoom step was
   * scaled to that one unit. The view looked right and handled wrongly.
   *
   * Absent on a camera that came from BCF rather than from a capture. Restoring
   * such a camera has to fall back on the scene's own extent.
   */
  pivotDistance?: number;
}

export interface ViewerLine {
  start: [number, number, number];
  end: [number, number, number];
}

export interface ViewerClippingPlane {
  location: [number, number, number];
  direction: [number, number, number];
}

export interface ViewerBitmapMarker {
  location: [number, number, number];
  normal: [number, number, number];
  up: [number, number, number];
  height: number;
  mediaType: string;
  guid?: string;
}

export interface ViewportState {
  camera?: ViewerCameraState;
  lines: ViewerLine[];
  clippingPlanes: ViewerClippingPlane[];
  bitmaps: ViewerBitmapMarker[];
  selectedOccurrenceId?: string;
  selectedCameraEntityId?: string;
}
