/**
 * The guides of the viewport: the grid, the origin frame, the extent of the
 * context, and the orientation gizmo in the bottom-right corner.
 */
import { colors } from "#shared/tokens/index.js";
import type { AxisDirections } from "@spot-demonstrator/spatial-core";
import {
  GridHelper,
  Group,
  OrthographicCamera,
  Scene,
  Sprite,
  Vector2,
  type Camera,
  type Vector3,
  type WebGLRenderer,
} from "three";

import { spatialGuideLayout } from "../domain/geometry.js";
import type { SpatialContext } from "../domain/types.js";
import {
  coordinateFrameMarker,
  GIZMO_EXTENT_X,
  GIZMO_EXTENT_Y,
  GIZMO_HEIGHT,
  GIZMO_MARGIN,
  GIZMO_WIDTH,
  type GuideKind,
} from "./coordinateFrame.js";
import { clearHighlightGroup, contextExtent } from "./sceneObjects.js";

export class ViewportGuides {
  /** The grid, the origin, and the extent. The viewport adds it to its scene. */
  readonly group = new Group();
  private currentAxisLength = 1.5;
  private readonly visibility: Record<GuideKind, boolean> = {
    origin: true,
    grid: true,
    extent: true,
    gizmo: true,
  };
  /** The corner orientation gizmo: its own scene, camera and arrows. */
  private readonly gizmoScene = new Scene();
  private readonly gizmoFrame = new Group();
  private axisDirections: AxisDirections = {};
  private readonly gizmoCamera = new OrthographicCamera(
    -GIZMO_EXTENT_X,
    GIZMO_EXTENT_X,
    GIZMO_EXTENT_Y,
    -GIZMO_EXTENT_Y,
    0.1,
    10,
  );

  constructor() {
    this.gizmoScene.add(this.gizmoFrame);
    this.rebuildGizmo();
  }

  /** The length of the origin axes. Other markers scale with it. */
  get axisLength(): number {
    return this.currentAxisLength;
  }

  setVisible(guide: GuideKind, visible: boolean): void {
    this.visibility[guide] = visible;
    this.applyVisibility();
  }

  isVisible(guide: GuideKind): boolean {
    return this.visibility[guide];
  }

  private applyVisibility(): void {
    for (const child of this.group.children) {
      const kind = child.userData.guide as GuideKind | undefined;
      if (kind) child.visible = this.visibility[kind];
    }
  }

  /** Builds the grid, the origin, and the extent for a context. */
  show(context: SpatialContext): void {
    clearHighlightGroup(this.group);
    const layout = spatialGuideLayout(context.bounds, context.occurrences);
    this.currentAxisLength = layout.axisLength;
    const grid = new GridHelper(
      layout.size,
      layout.divisions,
      colors.derived["line-strong"],
      colors.derived.line,
    );
    grid.rotation.x = Math.PI / 2;
    grid.position.set(
      layout.center[0],
      layout.center[1],
      layout.floorZ - layout.size * 0.0001,
    );
    for (const material of Array.isArray(grid.material)
      ? grid.material
      : [grid.material]) {
      material.transparent = true;
      material.opacity = 0.52;
    }
    const origin = coordinateFrameMarker(layout.axisLength, colors.ink);
    origin.position.set(...layout.axisOrigin);
    grid.userData.guide = "grid";
    origin.userData.guide = "origin";
    this.group.add(grid, origin);
    const extent = contextExtent(context);
    if (extent) {
      extent.userData.guide = "extent";
      this.group.add(extent);
    }
    this.applyVisibility();
  }

  /**
   * Names the directions the graph declares for the axes, for example "rear".
   * The gizmo writes each one beside its arrow.
   */
  setAxisDirections(directions: AxisDirections | undefined): void {
    this.axisDirections = directions ?? {};
    this.rebuildGizmo();
  }

  private rebuildGizmo(): void {
    clearHighlightGroup(this.gizmoFrame);
    this.gizmoFrame.add(
      coordinateFrameMarker(0.8, colors.ink, this.axisDirections, 2.2),
    );
  }

  /** Draws the orientation gizmo in the bottom-right corner. */
  renderGizmo(renderer: WebGLRenderer, camera: Camera): void {
    if (!this.visibility.gizmo) return;
    const size = renderer.getSize(new Vector2());
    if (size.x < GIZMO_WIDTH * 1.5 || size.y < GIZMO_HEIGHT * 1.5) return;
    const rotation = camera.quaternion;
    this.gizmoCamera.quaternion.copy(rotation);
    this.gizmoCamera.position.set(0, 0, 4).applyQuaternion(rotation);
    this.placeAxisLabels(rotation.clone().invert());
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setScissorTest(true);
    const x = size.x - GIZMO_WIDTH - GIZMO_MARGIN;
    renderer.setViewport(x, GIZMO_MARGIN, GIZMO_WIDTH, GIZMO_HEIGHT);
    renderer.setScissor(x, GIZMO_MARGIN, GIZMO_WIDTH, GIZMO_HEIGHT);
    renderer.clearDepth();
    renderer.render(this.gizmoScene, this.gizmoCamera);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, size.x, size.y);
    renderer.autoClear = autoClear;
  }

  /**
   * A label runs away from the origin: to the right of a tip on the right of
   * the gizmo, to the left of a tip on the left. It never crosses its arrow.
   */
  private placeAxisLabels(inverse: Camera["quaternion"]): void {
    this.gizmoFrame.traverse((object) => {
      const direction = object.userData.axisDirection as Vector3 | undefined;
      if (!(object instanceof Sprite) || !direction) return;
      // Seen end-on, a tip sits on the origin and its side is decided by
      // rounding noise, so the label would jump every frame. Inside this
      // dead zone it keeps the side it had.
      const x = direction.clone().applyQuaternion(inverse).x;
      if (Math.abs(x) > 0.15) object.userData.onRight = x > 0;
      object.center.set(object.userData.onRight === false ? 1 : 0, 0.5);
    });
  }
}
