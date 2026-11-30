/**
 * The cameras of the viewport and their orbit controls: the perspective
 * camera for models, the orthographic camera for drawings, and the ways to
 * fit, frame, read, and restore a view.
 */
import type { Aabb3 } from "@spot-demonstrator/spatial-core";
import {
  Box3,
  MOUSE,
  OrthographicCamera,
  PerspectiveCamera,
  TOUCH,
  Vector3,
  type Camera,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

import { pivotDistanceFor } from "../domain/queryDefaults.js";
import type {
  SpatialContext,
  ViewerCameraState,
  ViewportState,
} from "../domain/types.js";
import { tuple, vector } from "./previewGeometry.js";

export interface ViewportCameraHooks {
  /** Called before the camera changes, for example to end a walk-through. */
  beforeSwitch: () => void;
  /** Called after a view is restored, so markers can be sized for it. */
  afterRestore: () => void;
  /** The least half extent that a framed box gets, in world units. */
  leastExtent: () => number;
}

export class ViewportCamera {
  readonly perspective = new PerspectiveCamera(50, 1, 0.001, 1_000_000);
  readonly orthographic = new OrthographicCamera(
    -1,
    1,
    1,
    -1,
    -1_000_000,
    1_000_000,
  );
  camera: Camera = this.perspective;
  controls: OrbitControls;

  constructor(
    private readonly container: HTMLElement,
    private readonly domElement: HTMLElement,
    private readonly hooks: ViewportCameraHooks,
  ) {
    this.perspective.up.set(0, 0, 1);
    this.orthographic.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, domElement);
  }

  private aspect(): number {
    return (
      Math.max(1, this.container.clientWidth) /
      Math.max(1, this.container.clientHeight)
    );
  }

  /** Sets the orthographic frustum to a height and the current aspect. */
  private setOrthographicHeight(size: number): void {
    const aspect = this.aspect();
    this.orthographic.left = (-size * aspect) / 2;
    this.orthographic.right = (size * aspect) / 2;
    this.orthographic.top = size / 2;
    this.orthographic.bottom = -size / 2;
    this.orthographic.updateProjectionMatrix();
  }

  /**
   * Follows a new size of the viewport.
   *
   * The orthographic frustum keeps the height it was given — that height is
   * the scale a viewpoint is captured and restored with — and the new aspect
   * only decides how much width goes beside it. Leaving the old width in
   * place would stretch the sheet instead of widening the view of it.
   */
  resize(): void {
    this.perspective.aspect = this.aspect();
    this.perspective.updateProjectionMatrix();
    this.setOrthographicHeight(
      this.orthographic.top - this.orthographic.bottom,
    );
  }

  /**
   * Reads the current view as neutral camera state.
   *
   * The exact inverse of `applyCamera`: that method sets the orbit target to
   * `position + direction`, so the direction is the vector from the camera to
   * the target. It is normalized on the way out, because BCF does not require a
   * unit direction but a captured one should not encode the orbit distance.
   */
  readCamera(): ViewerCameraState {
    const toTarget = this.controls.target.clone().sub(this.camera.position);
    const shared = {
      position: tuple(this.camera.position),
      // Unit length, as BCF stores it. The distance travels separately.
      direction: tuple(toTarget.clone().normalize()),
      up: tuple(this.camera.up),
      aspectRatio: this.aspect(),
      pivotDistance: toTarget.length(),
    };
    if (this.camera === this.orthographic) {
      return {
        ...shared,
        projection: "orthographic",
        // applyCamera derives top and bottom from the scale, so the height of
        // the frustum recovers it.
        viewToWorldScale: this.orthographic.top - this.orthographic.bottom,
      };
    }
    return {
      ...shared,
      projection: "perspective",
      fieldOfView: this.perspective.fov,
    };
  }

  /**
   * Restores a view.
   *
   * `direction` is a unit vector, so it says which way the camera looks and
   * nothing about how far away the user was turning. The pivot goes at the
   * distance that `pivotDistanceFor` gives: the captured one, or the distance
   * to the centre of the scene. A pivot close to the eye makes the orbit swing
   * around a point just in front of the eye, and the zoom steps shrink.
   */
  applyCamera(
    state: NonNullable<ViewportState["camera"]>,
    bounds: Aabb3 | undefined,
  ): void {
    if (state.projection === "orthographic") {
      this.setOrthographicHeight(state.viewToWorldScale ?? 10);
      this.setCamera(this.orthographic);
    } else {
      this.perspective.fov = state.fieldOfView ?? 50;
      this.perspective.updateProjectionMatrix();
      this.setCamera(this.perspective);
    }
    this.camera.position.copy(vector(state.position));
    this.camera.up.copy(vector(state.up));
    this.controls.target
      .copy(vector(state.direction))
      .multiplyScalar(pivotDistanceFor(state, bounds))
      .add(vector(state.position));
    this.camera.lookAt(this.controls.target);
    this.controls.update();
    // A viewpoint can restore a projection different from the one the markers
    // in the scene were sized against, so they are settled here as well.
    this.hooks.afterRestore();
  }

  /** The box of a context: its bounds, its occurrences, and the origin. */
  private contextBox(context: SpatialContext): Box3 {
    const box = new Box3();
    box.expandByPoint(new Vector3());
    if (context.bounds) {
      box.expandByPoint(vector(context.bounds.min));
      box.expandByPoint(vector(context.bounds.max));
    }
    for (const occurrence of context.occurrences) {
      if (!occurrence.worldAabb) continue;
      box.expandByPoint(vector(occurrence.worldAabb.min));
      box.expandByPoint(vector(occurrence.worldAabb.max));
    }
    if (box.isEmpty()) {
      box.setFromCenterAndSize(new Vector3(), new Vector3(10, 10, 10));
    }
    return box;
  }

  /** Shows the whole context, from above for a drawing, at an angle for a model. */
  fit(context: SpatialContext): void {
    const box = this.contextBox(context);
    const center = box.getCenter(new Vector3());
    const size = Math.max(box.getSize(new Vector3()).length(), 1);
    if (context.cameraMode === "orthographic") {
      this.setOrthographicHeight(size);
      this.setCamera(this.orthographic);
      this.camera.up.set(0, 0, 1);
      this.camera.position
        .copy(center)
        .add(new Vector3(0, -size * 0.001, size));
    } else {
      this.setCamera(this.perspective);
      this.camera.up.set(0, 0, 1);
      this.camera.position
        .copy(center)
        .add(new Vector3(size, -size, size * 0.8));
    }
    this.controls.target.copy(center);
    this.camera.lookAt(center);
    this.controls.update();
  }

  /** The half extents of a box along the axes of the camera. */
  private halfExtents(box: Box3, center: Vector3, direction: Vector3) {
    this.camera.updateMatrixWorld();
    const right = new Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
    const up = new Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
    let width = 0;
    let height = 0;
    let depth = 0;
    for (const x of [box.min.x, box.max.x]) {
      for (const y of [box.min.y, box.max.y]) {
        for (const z of [box.min.z, box.max.z]) {
          const offset = new Vector3(x, y, z).sub(center);
          width = Math.max(width, Math.abs(offset.dot(right)));
          height = Math.max(height, Math.abs(offset.dot(up)));
          depth = Math.max(depth, Math.abs(offset.dot(direction)));
        }
      }
    }
    return { width, height, depth };
  }

  /** Moves the camera so that a box fills the view, from the same side. */
  frameBox(box: Box3, margin = 1.3): void {
    const center = box.getCenter(new Vector3());
    const direction = this.camera.position.clone().sub(this.controls.target);
    const distance = direction.length();
    if (distance === 0) direction.set(1, -1, 0.8);
    direction.normalize();
    const half = this.halfExtents(box, center, direction);
    // A single point still needs an extent to look at.
    const least = this.hooks.leastExtent();
    const halfWidth = Math.max(half.width, least) * margin;
    const halfHeight = Math.max(half.height, least) * margin;
    if (this.camera === this.orthographic) {
      const frustumHalfWidth =
        (this.orthographic.right - this.orthographic.left) / 2;
      const frustumHalfHeight =
        (this.orthographic.top - this.orthographic.bottom) / 2;
      this.orthographic.zoom = Math.min(
        frustumHalfWidth / halfWidth,
        frustumHalfHeight / halfHeight,
      );
      this.orthographic.updateProjectionMatrix();
      this.camera.position
        .copy(center)
        .addScaledVector(direction, Math.max(distance, half.depth * 2));
    } else {
      const tanVertical = Math.tan((this.perspective.fov * Math.PI) / 360);
      const fit = Math.max(
        halfHeight / tanVertical,
        halfWidth / (tanVertical * this.aspect()),
      );
      this.camera.position
        .copy(center)
        .addScaledVector(direction, fit + half.depth);
    }
    this.controls.target.copy(center);
    this.camera.lookAt(center);
    this.controls.update();
  }

  /**
   * Switches to another camera, with new orbit controls for it.
   *
   * The hook runs first: a walk-through ends, because the new context has its
   * own frame, and the origin gizmo goes, because it sizes and orients itself
   * against the camera it was built with.
   */
  private setCamera(camera: Camera): void {
    this.hooks.beforeSwitch();
    this.camera = camera;
    this.controls.dispose();
    this.controls = new OrbitControls(camera, this.domElement);
    this.applyControlScheme();
  }

  /**
   * Matches the controls to what is being looked at.
   *
   * A drawing is flat: it is read by panning and zooming across the sheet, and
   * an orbit around it only ever tilts the page out of view. A model has depth,
   * and turning it is the whole point. The projection already follows the
   * dimensionality of the context, so it is the one signal needed here.
   *
   * A pan follows the pointer in every context (`screenSpacePanning`). Without
   * it, `OrbitControls` pans a vertical drag along the ground plane of this
   * Z-up viewer, which reads as a zoom.
   */
  private applyControlScheme(): void {
    const flat = this.camera === this.orthographic;
    this.controls.enableRotate = !flat;
    this.controls.screenSpacePanning = true;
    this.controls.mouseButtons = flat
      ? { LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN }
      : { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN };
    this.controls.touches = flat
      ? { ONE: TOUCH.PAN, TWO: TOUCH.DOLLY_PAN }
      : { ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN };
    this.controls.update();
  }
}
