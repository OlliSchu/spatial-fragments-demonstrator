/**
 * The drag handle on the origin of a query that starts from a point (§7).
 *
 * A picked point lands wherever the ray happened to meet the scene, which is
 * a starting guess rather than an answer. Dragging the handle is how the user
 * says where the question is really asked from, and the buffer redraws as it
 * moves.
 */
import type { Camera, Object3D, Scene } from "three";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";

import { tuple } from "./previewGeometry.js";

export class OriginGizmo {
  private gizmo?: TransformControls;
  /** What the gizmo is attached to; also the marker that the preview drew. */
  private attached?: Object3D;

  constructor(
    private readonly scene: Scene,
    private readonly domElement: HTMLElement,
    private readonly camera: () => Camera,
    private readonly controls: () => OrbitControls,
    private readonly onMove?: (position: [number, number, number]) => void,
  ) {}

  /** The marker that the gizmo moves, if one is attached. */
  get handle(): Object3D | undefined {
    return this.attached;
  }

  /**
   * Whether the gizmo is being dragged right now.
   *
   * The preview is redrawn from the drag's own callback, and rebuilding the
   * marker under the handle mid-drag would detach the gizmo from the object it
   * is moving.
   */
  isDragging(): boolean {
    return this.gizmo?.dragging === true;
  }

  /** Puts a translate gizmo on the marker. */
  attach(handle: Object3D): void {
    const gizmo = new TransformControls(this.camera(), this.domElement);
    gizmo.setMode("translate");
    gizmo.setSpace("world");
    // The marker is drawn at a fixed pixel size over everything else, so a
    // gizmo at its true scale would be swamped by it at some zooms.
    gizmo.setSize(0.9);
    gizmo.attach(handle);
    // The gizmo and the camera both want the drag. Orbit yields for its
    // duration and is handed back however the drag ends.
    gizmo.addEventListener("dragging-changed", (event: { value: unknown }) => {
      this.controls().enabled = event.value !== true;
    });
    // Reported as it moves rather than on release, so the form and the buffer
    // follow the handle.
    gizmo.addEventListener("objectChange", () => {
      if (this.attached) this.onMove?.(tuple(this.attached.position));
    });
    // The controller draws through its helper. The helper goes into the
    // scene, not into the preview group, which is emptied on every redraw.
    this.scene.add(gizmo.getHelper());
    this.gizmo = gizmo;
    this.attached = handle;
  }

  /** Takes the gizmo off the scene, restoring the camera if a drag was live. */
  detach(): void {
    const gizmo = this.gizmo;
    if (!gizmo) return;
    this.gizmo = undefined;
    this.attached = undefined;
    // A preview replaced mid-drag never raises `dragging-changed` with false.
    this.controls().enabled = true;
    gizmo.detach();
    this.scene.remove(gizmo.getHelper());
    gizmo.disconnect();
    gizmo.dispose();
  }
}
