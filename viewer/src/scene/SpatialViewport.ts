import { colors } from "#shared/tokens/index.js";
import {
  AmbientLight,
  Box3,
  Color,
  DirectionalLight,
  Group,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  PCFSoftShadowMap,
  MeshBasicMaterial,
  PlaneGeometry,
  type Texture,
  Scene,
  Sprite,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
  type Camera,
  type Object3D,
} from "three";
import type {
  SpatialDataset,
  SpatialContext,
  ViewerCameraState,
  ViewportState,
} from "../domain/types.js";
import type { EntityRole } from "../domain/entityRoles.js";
import { hasRegionExtent, worldOrigin } from "../domain/geometry.js";
import {
  identityMatrix,
  isPageMediaType,
  transformAabb,
} from "@spot-demonstrator/spatial-core";
import type {
  AxisDirections,
  Matrix4 as SpatialMatrix4,
} from "@spot-demonstrator/spatial-core";
import { ifcModelObject } from "./ifcModel.js";
import { ModelAmbientOcclusion } from "./modelAmbientOcclusion.js";
import { TextureCache } from "./textureCache.js";
import type { ViewportFiles } from "./viewportFiles.js";
import {
  POINT_HIGHLIGHT_PIXELS,
  directionArrow,
  isDirectionArrow,
  markerWorldScale,
  orientDirectionArrow,
  pointMarker,
  poseViewDirection,
  type MarkerCamera,
} from "./pointMarkers.js";
import { CandidatePicker, type ProjectedPickable } from "./CandidatePicker.js";
import { FpsControls } from "./FpsControls.js";
import { DragGesture } from "./pointerGesture.js";
import type { HoverCandidate } from "../domain/candidates.js";
import { coordinateFrameMarker, type GuideKind } from "./coordinateFrame.js";
import { ViewportCamera } from "./viewportCamera.js";
import { ViewportGuides } from "./viewportGuides.js";
import {
  buildProjectedSpace,
  type MarkerContext,
  type ProjectedPlacement,
  type Projection,
} from "./projectedSpaces.js";
import { placeholderTexture } from "./placeholderTexture.js";
import { missingFileText } from "../lib/placeholder.js";
import {
  originOccurrenceBox,
  radiusSphere,
  sheetFootprint,
  type QueryPreview,
} from "./queryPreview.js";
import { OriginGizmo } from "./originGizmo.js";
import {
  clippingPlanes,
  isViewpointMarkup,
  viewpointMarkup,
} from "./viewpointMarkup.js";
import { buildOccurrenceObjects } from "./occurrenceObjects.js";
import {
  candidateClassOf,
  candidateIdentity,
  isTextEntry,
} from "./hoverCandidates.js";
import {
  CONTEXT_PLAN_ID,
  flattenOntoSheet,
  isMarkerEntity,
  markerOrigin,
} from "./markerPlacement.js";
import { roundedBuffer, tuple, vector } from "./previewGeometry.js";
import { boundedBox, clearHighlightGroup, tag } from "./sceneObjects.js";
import {
  type ModelSurface,
  PDF_PAGE_LONG_EDGE,
  type TextureSurface,
  applyTextureCrop,
  texturePlaneGeometry,
} from "./surfaces.js";
import {
  HOVER_COLOR,
  PAGE_LAYER,
  PREVIEW_COLOR,
  SELECTION_CASING_COLOR,
  SELECTION_COLOR,
} from "./viewportStyle.js";

/**
 * A right click that asked for the spatial-query menu.
 *
 * Carries both halves of what was clicked, because §5 needs them apart: the
 * exact hit position is one query origin and the occupied occurrence is
 * another, and a menu offers both at once.
 */
export interface ContextMenuRequest {
  clientX: number;
  clientY: number;
  candidate?: HoverCandidate;
  /** The ray hit in viewer world coordinates, when the ray met anything. */
  point?: [number, number, number];
}

/**
 * How far a pointer may travel and still count as a click.
 *
 * The same number decides a left click and a right click, so the two gestures
 * behave alike: below it the button was pressed at a place, above it the
 * pointer was dragged and the camera has moved (§1).
 */
const DRAG_THRESHOLD_PIXELS = 4;

export class SpatialViewport {
  private readonly scene = new Scene();
  private readonly content = new Group();
  private readonly selectionHighlights = new Group();
  private readonly hoverHighlights = new Group();
  /**
   * The results of a query filter. A group of its own, because the hover group
   * is cleared on every hover and every render of the scene tree, and the
   * results must stay marked until the filter goes.
   */
  private readonly resultHighlights = new Group();
  /**
   * The pointer's own hover, kept apart from `hoverHighlights`.
   *
   * The outliner highlights by entity through `highlightEntityIds`, which
   * clears the group it draws into. Sharing one group meant a pointer hover
   * and a row hover erased each other, and every outliner render wiped the
   * highlight the pointer was showing.
   */
  private readonly pointerHighlights = new Group();
  /**
   * Query scenery: the picked point, a generated buffer, a highlighted source.
   *
   * Its own group so it is removed in one call and can never be picked as an
   * occurrence — nothing in it carries an occurrence tag (§7).
   */
  private readonly queryPreview = new Group();
  private readonly overlays = new Group();
  private readonly renderer: WebGLRenderer;
  private readonly textureCache: TextureCache;
  private readonly textureSurfaces = new Map<string, TextureSurface>();
  private readonly modelSurfaces = new Map<string, ModelSurface>();
  /**
   * The spaces whose model the user asked for, by entity id. A step through
   * the history draws the same context again, and the models come back
   * without a second request. Another context starts without them.
   */
  private readonly requestedModelEntityIds = new Set<string>();
  /**
   * Where each projected entity landed on its sheet, keyed by entity id.
   *
   * A projection drawn as a marker keeps no trace of the region it came from —
   * the sprite carries a position and nothing else. Selecting it is how the
   * user asks to see that region, exactly as in an asset context, so the
   * placement is kept here for the highlight to rebuild the box from.
   */
  private readonly projectedPlacements = new Map<string, ProjectedPlacement>();
  /** The cameras and the orbit controls. */
  private readonly view: ViewportCamera;
  private readonly pointerDown = new Vector2();
  private context?: SpatialContext;
  private dataset?: SpatialDataset;
  /** The grid, the origin, the extent, and the corner gizmo. */
  private readonly guides = new ViewportGuides();
  /** What the builders of markers need from the current view. */
  private readonly markers: MarkerContext = {
    viewportHeight: () => this.viewportHeight(),
    markerCamera: () => this.markerCamera(),
    pictureArrow: (role, worldMatrix, color) =>
      this.pictureArrow(role, worldMatrix, color),
  };
  private showGeneration = 0;
  /** The last visibility filter, for content that arrives after it. */
  private visibleOccurrenceIds: ReadonlySet<string> | undefined;
  /** The IFC models in the current context. They are the only shadow casters. */
  private readonly models = new Set<Object3D>();
  /** The space the models fill, which the sun and the occlusion are fitted to. */
  private modelBounds: Box3 | undefined;
  /** Created with the first model, so a scene without one pays nothing. */
  private ambientOcclusion: ModelAmbientOcclusion | undefined;
  private readonly sun = new DirectionalLight(0xffffff, 2.4);
  /** The orthographic zoom the markers in the scene are currently sized for. */
  private markerZoom = 0;
  private readonly picker: CandidatePicker;
  private readonly fps: FpsControls;
  /** The candidate the hover highlight and the tooltip are currently showing. */
  private activeCandidate?: HoverCandidate;
  /** Where the last pick's ray met the scene, for a query from the picked point. */
  private pickedPoint?: Vector3;
  /**
   * Tells a right click apart from a right drag that pans the camera (§1).
   * The rules, and why they are not a boolean, are in `pointerGesture.ts`.
   */
  private readonly rightGesture = new DragGesture(DRAG_THRESHOLD_PIXELS);
  /**
   * Moves the origin of a query that starts from a point (§7).
   *
   * Built on demand and torn down with the preview: a gizmo is only meaningful
   * while a form is open on a point the user is allowed to move, and one left
   * attached to a stale marker would drag scenery that no longer means
   * anything.
   */
  private readonly origin: OriginGizmo;
  private readonly disposers: Array<() => void> = [];

  constructor(
    private readonly container: HTMLElement,
    /** The loaders of the textures, PDF pages, and IFC models. */
    private readonly files: ViewportFiles,
    private readonly onSelect: (occurrenceId: string | undefined) => void,
    /** A projected space was picked; it has no occurrence on this page. */
    private readonly onSelectProjected?: (entityId: string) => void,
    /** The hover candidate changed; the caller draws the tooltip. */
    private readonly onHover?: (candidate: HoverCandidate | undefined) => void,
    /** A right click without a drag, on the candidate that was highlighted. */
    private readonly onContextMenu?: (request: ContextMenuRequest) => void,
    /** Walk-through navigation started or stopped, including via Escape. */
    private readonly onFpsChange?: (active: boolean) => void,
    /** The walking camera moved; the overlay shows where it now is. */
    private readonly onFpsMove?: (position: [number, number, number]) => void,
    /**
     * The query origin was dragged to a new point by its gizmo. Reported
     * continuously while the drag is in progress, so the form and the buffer
     * follow the handle rather than jumping when it is let go.
     */
    private readonly onQueryOriginMove?: (
      position: [number, number, number],
    ) => void,
  ) {
    this.renderer = new WebGLRenderer({ antialias: true });
    this.textureCache = new TextureCache(files.textureLoader, {
      rasterizePdf: files.rasterizePdf,
      pdfLongEdge: Math.min(
        PDF_PAGE_LONG_EDGE,
        this.renderer.capabilities.maxTextureSize,
      ),
    });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setClearColor(new Color(colors.background));
    this.renderer.localClippingEnabled = true;
    this.container.append(this.renderer.domElement);
    this.scene.add(
      this.guides.group,
      this.content,
      this.selectionHighlights,
      this.hoverHighlights,
      this.resultHighlights,
      this.pointerHighlights,
      this.queryPreview,
      this.overlays,
      new AmbientLight(0xffffff, 1.2),
    );
    // The sun shines from the same direction it always did. It casts shadows
    // only once a model is there to cast them, fitted to that model.
    this.sun.position.set(4, -6, 8);
    this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.bias = -0.0002;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    this.view = new ViewportCamera(this.container, this.renderer.domElement, {
      // Changing what is on screen ends a walk-through, and the origin gizmo
      // of the old camera would draw and drag wrongly (§11).
      beforeSwitch: () => {
        if (this.fps.isActive()) this.fps.exit();
        this.origin.detach();
      },
      afterRestore: () => this.rescaleMarkers(),
      // The axis length of the context is the scale of its own guides.
      leastExtent: () => this.guides.axisLength * 0.25 || 1,
    });
    this.origin = new OriginGizmo(
      this.scene,
      this.renderer.domElement,
      () => this.camera,
      () => this.controls,
      this.onQueryOriginMove,
    );
    this.picker = new CandidatePicker(() => this.camera, this.container);
    this.fps = new FpsControls(
      () => this.camera,
      this.renderer.domElement,
      { base: 2, sprint: 3 },
      () => {
        // Reached however the lock ended, Escape included, so the orbit
        // controls are always handed back.
        this.controls.enabled = true;
        this.onFpsChange?.(false);
      },
      (position) => this.onFpsMove?.(tuple(position)),
    );
    this.bindPointerEvents();
    const resizeObserver = new ResizeObserver(() => this.resize());
    resizeObserver.observe(container);
    this.disposers.push(() => resizeObserver.disconnect());
    this.resize();
    this.animate();
  }

  /**
   * The one interaction model: navigate, hover, cycle, select and ask, all
   * without a mode switch (§1).
   *
   * Every listener is registered here and remembered in `disposers`, so a
   * viewport that is torn down leaves nothing attached to the canvas or the
   * window (§17, §19.23).
   */
  private bindPointerEvents(): void {
    const canvas = this.renderer.domElement;
    const listen = <K extends keyof HTMLElementEventMap>(
      type: K,
      handler: (event: HTMLElementEventMap[K]) => void,
    ): void => {
      canvas.addEventListener(type, handler);
      this.disposers.push(() => canvas.removeEventListener(type, handler));
    };

    listen("pointerdown", (event) => {
      if (event.button === 0) {
        this.pointerDown.set(event.clientX, event.clientY);
        return;
      }
      if (event.button === 2) {
        this.rightGesture.press(event.clientX, event.clientY);
        // The overlays sit over the canvas, so a pan that crosses one stops
        // delivering `pointermove` here and the travel that decides pan from
        // click stops accumulating — a long pan across the query pill then
        // released as a click and opened the menu. Capturing routes the rest
        // of the gesture back to the canvas whatever it passes over.
        this.renderer.domElement.setPointerCapture(event.pointerId);
      }
    });

    listen("pointermove", (event) => {
      this.rightGesture.move(event.clientX, event.clientY);
      // Hovering while a button is held is a drag, not a hover.
      if (event.buttons !== 0) return;
      this.applyPick(this.picker.pick(event.clientX, event.clientY));
    });

    listen("pointerleave", () => {
      this.picker.invalidateCycle();
      this.setActiveCandidate(undefined);
    });

    listen("pointerup", (event) => {
      if (event.button === 2) {
        if (this.renderer.domElement.hasPointerCapture(event.pointerId)) {
          this.renderer.domElement.releasePointerCapture(event.pointerId);
        }
        // The release is where the menu is decided: only here is the travel
        // complete on every platform. `contextmenu` is too early on Chrome and
        // Safari, and absent altogether for some trackpad gestures.
        if (this.rightGesture.endPress()) {
          this.openContextMenu(event.clientX, event.clientY);
        }
        return;
      }
      if (
        event.button === 0 &&
        this.pointerDown.distanceTo(new Vector2(event.clientX, event.clientY)) <
          DRAG_THRESHOLD_PIXELS
      ) {
        this.confirmSelection(event);
      }
    });

    // A right-drag that ends off the canvas never delivers `pointerup` here,
    // which would strand the gesture as held and make the next right click
    // accumulate travel from the wrong origin. A cancelled gesture opens
    // nothing, so its verdict is discarded.
    listen("pointercancel", () => {
      this.rightGesture.endPress();
    });

    // The browser's own menu would cover the viewer's, so it is suppressed for
    // the whole canvas (§1). It does not decide anything: the pointer gesture
    // was judged at the release. What is left for this handler is the request
    // that follows no press at all — Shift+F10, the menu key.
    listen("contextmenu", (event) => {
      event.preventDefault();
      if (!this.rightGesture.isKeyboardRequest()) return;
      this.openContextMenu(event.clientX, event.clientY);
    });

    // Tab is a document-level key: the canvas is not focusable, so a viewport
    // that only listened on itself would never see it.
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!this.activeCandidate) return;
      if (isTextEntry(event.target)) return;
      if (event.key === "Tab") {
        // Tab cycles candidates before a selection is confirmed (§3), so the
        // focus ring must not move instead.
        event.preventDefault();
        this.applyPick(this.picker.step(event.shiftKey ? -1 : 1));
        return;
      }
      if (event.key === "Escape") {
        this.applyPick(this.picker.cancelCycle());
      }
    };
    window.addEventListener("keydown", onKeyDown);
    this.disposers.push(() => window.removeEventListener("keydown", onKeyDown));
  }

  /**
   * Picks under the given point and asks the page to open the menu there.
   *
   * Shared by the two ways a menu can be asked for — the right button's
   * release and a keyboard request — so both show the menu for the same
   * candidate, picked the same way.
   */
  private openContextMenu(clientX: number, clientY: number): void {
    const result = this.picker.pick(clientX, clientY, true);
    this.applyPick(result);
    this.onContextMenu?.({
      clientX,
      clientY,
      candidate: result.active,
      point: result.point ? tuple(result.point) : undefined,
    });
  }

  /** Draws the highlight for whatever the picker now considers active. */
  private applyPick(result: {
    active: HoverCandidate | undefined;
    point?: Vector3;
  }): void {
    this.pickedPoint = result.point;
    this.setActiveCandidate(result.active);
  }

  private setActiveCandidate(candidate: HoverCandidate | undefined): void {
    const previous = this.activeCandidate;
    const changed =
      (previous && candidateIdentity(previous)) !==
      (candidate && candidateIdentity(candidate));
    this.activeCandidate = candidate;
    if (!changed) return;
    this.renderHoverCandidate(candidate);
    this.onHover?.(candidate);
  }

  /** Confirms the highlighted candidate; empty space clears the selection. */
  private confirmSelection(event: PointerEvent): void {
    const result = this.picker.pick(event.clientX, event.clientY);
    this.applyPick(result);
    const candidate = result.active;
    if (!candidate) {
      this.onSelect(undefined);
      return;
    }
    if (candidate.occurrenceId) this.onSelect(candidate.occurrenceId);
    else if (candidate.projectedEntityId) {
      this.onSelectProjected?.(candidate.projectedEntityId);
    }
  }

  /** The exact ray hit of the last pick, for a query from the picked point. */
  lastPickedPoint(): [number, number, number] | undefined {
    return this.pickedPoint ? tuple(this.pickedPoint) : undefined;
  }

  /**
   * Enters walk-through navigation (§11).
   *
   * The orbit controls are disabled rather than disposed, so leaving the mode
   * hands the camera back exactly as it was found. Only the perspective camera
   * can walk: a plan sheet is orthographic, and walking through a drawing is
   * not a view of anything.
   */
  async enterFpsMode(): Promise<void> {
    if (this.camera !== this.perspective) {
      throw new Error(
        "Walk-through navigation needs a three-dimensional context.",
      );
    }
    this.controls.enabled = false;
    // Nothing under the pointer is meaningful once the pointer is locked.
    this.picker.invalidateCycle();
    this.setActiveCandidate(undefined);
    await this.fps.enter();
    this.onFpsChange?.(true);
  }

  exitFpsMode(): void {
    this.fps.exit();
  }

  isFpsActive(): boolean {
    return this.fps.isActive();
  }

  /** The camera's position and facing, for a query from where the user stands. */
  cameraPose(): {
    position: [number, number, number];
    direction: [number, number, number];
  } {
    const direction = new Vector3(0, 0, -1)
      .applyQuaternion(this.camera.quaternion)
      .normalize();
    return {
      position: tuple(this.camera.position),
      direction: tuple(direction),
    };
  }

  /**
   * What the crosshair is pointing at (§12).
   *
   * The same candidate machinery the pointer uses, aimed at the centre of the
   * view instead of at the cursor — so cycling, ranking and the menu behave
   * identically whether the user is walking or orbiting.
   */
  pickAtCrosshair(): {
    candidate: HoverCandidate | undefined;
    point?: [number, number, number];
  } {
    const bounds = this.renderer.domElement.getBoundingClientRect();
    const result = this.picker.pick(
      bounds.left + bounds.width / 2,
      bounds.top + bounds.height / 2,
      true,
    );
    this.applyPick(result);
    return {
      candidate: result.active,
      ...(result.point ? { point: tuple(result.point) } : {}),
    };
  }

  /**
   * A point at a stated distance along the view direction.
   *
   * For a crosshair that met nothing: rather than inventing a depth, the
   * caller asks for one and the resulting point is shown before it is used
   * (§12, §19.21).
   */
  pointAlongView(distance: number): [number, number, number] {
    const { position, direction } = this.cameraPose();
    return [
      position[0] + direction[0] * distance,
      position[1] + direction[1] * distance,
      position[2] + direction[2] * distance,
    ];
  }

  /** Releases every listener and the proxy geometry (§19.23). */
  dispose(): void {
    for (const disposer of this.disposers.splice(0)) disposer();
    this.fps.dispose();
    this.picker.clear();
    this.origin.detach();
    this.controls.dispose();
    this.ambientOcclusion?.dispose();
    this.renderer.dispose();
  }

  /**
   * Puts a context on screen.
   *
   * Returns once the scene is complete, including the page of a document
   * context: that page is shown without being asked for, so a caller that
   * reports on the plan has to know when it arrived. Everything else is already
   * on screen when the promise is created.
   */
  show(dataset: SpatialDataset, context: SpatialContext): Promise<void> {
    ++this.showGeneration;
    if (this.context?.rootEntityId !== context.rootEntityId) {
      this.requestedModelEntityIds.clear();
    }
    this.dataset = dataset;
    this.context = context;
    this.guides.show(context);
    clearHighlightGroup(this.content);
    clearHighlightGroup(this.selectionHighlights);
    clearHighlightGroup(this.hoverHighlights);
    clearHighlightGroup(this.resultHighlights);
    clearHighlightGroup(this.pointerHighlights);
    clearHighlightGroup(this.queryPreview);
    // `clearHighlightGroup` already disposed every mesh in `content`. The
    // surfaces of the previous context are retired with it, so a request that
    // is still in flight cannot attach to the new one.
    this.textureSurfaces.clear();
    this.modelSurfaces.clear();
    this.models.clear();
    this.fitModelLighting();
    for (const occurrence of context.occurrences) {
      const built = buildOccurrenceObjects(
        occurrence,
        dataset,
        context,
        this.markers,
        this.files.resolveUrl,
      );
      if (!built) continue;
      this.content.add(built.object);
      if (built.arrow) this.content.add(built.arrow);
      if (built.model) this.modelSurfaces.set(occurrence.id, built.model);
      if (built.texture) this.textureSurfaces.set(occurrence.id, built.texture);
    }
    this.registerContextPlan(dataset, context);
    this.restoreRequestedModels(context);
    this.rebuildSelectionProxies(dataset, context);
    this.view.fit(context);
    // The markers above were built against the camera of the *previous*
    // context, because only `fit` knows which projection this one calls for.
    // A sheet's orthographic scale carried into an asset's perspective view
    // is a sprite metres across, so the sizes are settled once the camera is.
    this.rescaleMarkers();
    // The page is the content of a document context; an empty sheet of outlines
    // is not a view of it. It is shown straight away, and the control that
    // hides it is still there for a user who wants only the regions.
    if (!this.hasContextPlan()) return Promise.resolve();
    return this.setContextPlanVisible(true);
  }

  /**
   * Offers the page of the context itself.
   *
   * The root space has no occurrence of its own view — it *is* the view — so it
   * is not reached by the loop above. In a document context that root is the
   * page every region cites, and it is the one surface that shows the drawing
   * whole rather than a piece of it.
   */
  private registerContextPlan(
    dataset: SpatialDataset,
    context: SpatialContext,
  ): void {
    const entity = dataset.scene.entities.get(context.rootEntityId);
    const url = this.files.resolveUrl(entity?.textureRef ?? "");
    if (!url || !isPageMediaType(entity?.textureMediaType)) return;
    const bounds = entity?.localAabb ?? context.bounds;
    if (!bounds) return;
    this.textureSurfaces.set(CONTEXT_PLAN_ID, {
      url,
      mediaType: entity?.textureMediaType,
      crop: entity?.textureCrop,
      bounds,
      worldMatrix: identityMatrix(),
      selectable: false,
    });
  }

  /** Whether the context itself is a page this viewer can show. */
  hasContextPlan(): boolean {
    return this.textureSurfaces.has(CONTEXT_PLAN_ID);
  }

  isContextPlanVisible(): boolean {
    return this.isTextureVisible(CONTEXT_PLAN_ID);
  }

  setContextPlanVisible(visible: boolean): Promise<void> {
    return this.setTextureVisible(CONTEXT_PLAN_ID, visible);
  }

  /** Whether this occurrence has an image the viewer can put in the scene. */
  hasTexture(occurrenceId: string): boolean {
    return this.textureSurfaces.has(occurrenceId);
  }

  isTextureVisible(occurrenceId: string): boolean {
    return Boolean(this.textureSurfaces.get(occurrenceId)?.mesh);
  }

  /**
   * Shows or hides the image of one occurrence.
   *
   * Resolves once the image is on screen, so a caller can report a failed load
   * on the control the user pressed.
   */
  async setTextureVisible(
    occurrenceId: string,
    visible: boolean,
  ): Promise<void> {
    const surface = this.textureSurfaces.get(occurrenceId);
    if (!surface) return;
    if (!visible) {
      this.disposeSurfaceMesh(surface);
      return;
    }
    if (surface.mesh) return;

    const generation = this.showGeneration;
    const geometry = texturePlaneGeometry(surface.bounds);
    const { texture, placeholder } = await this.surfaceTexture(
      surface,
      geometry,
    );
    // The context can change while the image is in flight, which retires every
    // surface of the old one. Adding the mesh now would put it in the scene
    // that replaced it.
    if (
      generation !== this.showGeneration ||
      this.textureSurfaces.get(occurrenceId) !== surface ||
      surface.mesh
    ) {
      texture.dispose();
      geometry.dispose();
      return;
    }

    // A placeholder fills the whole plane. The crop selects a region of the
    // real file, so it does not apply.
    if (!placeholder) applyTextureCrop(texture, surface.crop);
    texture.needsUpdate = true;
    const mesh = new Mesh(
      geometry,
      new MeshBasicMaterial({
        color: 0xffffff,
        map: texture,
        transparent: true,
        opacity: 0.82,
        side: 2,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    );
    mesh.applyMatrix4(new Matrix4().fromArray(surface.worldMatrix));
    // Under the sheets and the projections that describe it. A transparent mesh
    // is drawn after opaque geometry whatever the scene order says, so the page
    // needs a stated layer to stay beneath them rather than sorting by depth
    // against things that share its plane.
    mesh.renderOrder = PAGE_LAYER.planImage;
    if (surface.selectable === false) {
      // Clicking the page would select an occurrence that does not exist, and
      // would put the page between the pointer and every region drawn on it.
      mesh.raycast = () => {};
    } else {
      tag(mesh, occurrenceId);
    }
    surface.mesh = mesh;
    this.content.add(mesh);
  }

  /**
   * Sets the opacity of the image of one occurrence, if it is on screen.
   * Below 1, the image does not write depth, so the spaces under the page
   * stay visible through it.
   */
  /**
   * The texture of a surface. If the file cannot be loaded, for example
   * because the repository does not have it, the surface shows a placeholder
   * with the name of the file. The scene stays usable.
   */
  private async surfaceTexture(
    surface: TextureSurface,
    geometry: PlaneGeometry,
  ): Promise<{ texture: Texture; placeholder: boolean }> {
    try {
      return {
        texture: await this.textureCache.acquire(
          surface.url,
          surface.mediaType,
        ),
        placeholder: false,
      };
    } catch (error) {
      console.warn(`The file ${surface.url} could not be loaded:`, error);
      const { width, height } = geometry.parameters;
      return {
        texture: placeholderTexture(
          missingFileText(surface.url),
          width / height,
        ),
        placeholder: true,
      };
    }
  }

  setTextureOpacity(occurrenceId: string, opacity: number): void {
    const material = this.textureSurfaces.get(occurrenceId)?.mesh?.material as
      MeshBasicMaterial | undefined;
    if (!material) return;
    material.opacity = opacity;
    material.depthWrite = opacity >= 1;
    material.needsUpdate = true;
  }

  private disposeSurfaceMesh(surface: TextureSurface): void {
    const mesh = surface.mesh;
    if (!mesh) return;
    surface.mesh = undefined;
    this.content.remove(mesh);
    mesh.geometry.dispose();
    const material = mesh.material as MeshBasicMaterial;
    material.map?.dispose();
    material.dispose();
  }

  /**
   * Shows only the given occurrences; `undefined` shows everything again.
   * Toggles `object.visible` on the tagged children of `content` — the same
   * `userData.occurrenceId` tag the picking raycast reads — so a hidden
   * object is skipped by three.js's own intersection test for free. Texture
   * surfaces keyed by occurrence id follow the same toggle so a hidden
   * region's image does not linger.
   */
  private restoreRequestedModels(context: SpatialContext): void {
    for (const occurrence of context.occurrences) {
      if (!this.modelSurfaces.has(occurrence.id)) continue;
      if (!this.requestedModelEntityIds.has(occurrence.entityId)) continue;
      this.setModelVisible(occurrence.id, true).catch((error: unknown) => {
        console.warn(
          `The IFC model of ${occurrence.entityId} could not be shown:`,
          error,
        );
      });
    }
  }

  /** Whether this occurrence has an IFC model the viewer can show. */
  hasModel(occurrenceId: string): boolean {
    return this.modelSurfaces.has(occurrenceId);
  }

  isModelVisible(occurrenceId: string): boolean {
    return Boolean(this.modelSurfaces.get(occurrenceId)?.object);
  }

  /**
   * Shows or hides the IFC model of one occurrence.
   *
   * The file is read and parsed in the browser, so a model is only loaded
   * when the user asks for it. Resolves once the model is on screen, so a
   * caller can report a failed load on the control the user pressed. A
   * context that changed in the meantime does not receive it.
   */
  async setModelVisible(occurrenceId: string, visible: boolean): Promise<void> {
    const surface = this.modelSurfaces.get(occurrenceId);
    if (!surface) return;
    const entityId = this.context?.occurrences.find(
      (occurrence) => occurrence.id === occurrenceId,
    )?.entityId;
    if (entityId && visible) this.requestedModelEntityIds.add(entityId);
    if (entityId && !visible) this.requestedModelEntityIds.delete(entityId);
    if (!visible) {
      const object = surface.object;
      if (!object) return;
      surface.object = undefined;
      this.content.remove(object);
      this.models.delete(object);
      // Detached from the scene first, so emptying it releases only the model.
      clearHighlightGroup(object);
      this.fitModelLighting();
      return;
    }
    if (surface.object) return;

    const generation = this.showGeneration;
    const model = await this.files.loadModel(surface.url);
    if (
      generation !== this.showGeneration ||
      this.modelSurfaces.get(occurrenceId) !== surface ||
      surface.object
    ) {
      return;
    }
    const object = ifcModelObject(model, surface.worldMatrix);
    tag(object, occurrenceId);
    object.visible =
      !this.visibleOccurrenceIds || this.visibleOccurrenceIds.has(occurrenceId);
    surface.object = object;
    this.content.add(object);
    this.models.add(object);
    this.fitModelLighting();
  }

  /**
   * Fits the sun's shadow to the models, or turns shadows off without one.
   *
   * A directional shadow covers a box. Fitted to the model, its texels are
   * centimetres; fitted to a whole site, a window reveal would not show.
   */
  private fitModelLighting(): void {
    const bounds = new Box3();
    for (const model of this.models) {
      model.updateMatrixWorld(true);
      model.traverse((object) => {
        // The ground plane is three times the model. It only receives.
        if (object instanceof Mesh && !object.userData.ground) {
          bounds.expandByObject(object);
        }
      });
    }
    this.modelBounds = bounds.isEmpty() ? undefined : bounds;
    this.sun.castShadow = Boolean(this.modelBounds);
    if (!this.modelBounds) {
      this.sun.position.set(4, -6, 8);
      this.sun.target.position.set(0, 0, 0);
      return;
    }
    const center = this.modelBounds.getCenter(new Vector3());
    const radius = this.modelBounds.getSize(new Vector3()).length() / 2;
    const direction = new Vector3(4, -6, 8).normalize();
    this.sun.target.position.copy(center);
    this.sun.position.copy(center).addScaledVector(direction, radius * 3);
    const camera = this.sun.shadow.camera;
    // Wide enough for the shadow on the ground, not only the building.
    camera.left = -radius * 1.6;
    camera.right = radius * 1.6;
    camera.top = radius * 1.6;
    camera.bottom = -radius * 1.6;
    camera.near = radius * 0.5;
    camera.far = radius * 6;
    camera.updateProjectionMatrix();
    this.ambientOcclusion?.setBounds(
      this.modelBounds.clone().expandByScalar(1),
    );
  }

  /** The occurrences that the scene shows, or undefined for all of them. */
  visibleOccurrences(): ReadonlySet<string> | undefined {
    return this.visibleOccurrenceIds;
  }

  setVisibleOccurrenceIds(ids: ReadonlySet<string> | undefined): void {
    this.visibleOccurrenceIds = ids;
    for (const object of this.content.children) {
      const occurrenceId = object.userData.occurrenceId;
      if (typeof occurrenceId !== "string") continue;
      object.visible = !ids || ids.has(occurrenceId);
    }
    // The proxies live outside the scene, so three.js's own `visible` skip
    // does not reach them: something hidden would still be hoverable, and a
    // query filter would leave the results it hid pickable underneath.
    this.picker.setHidden(ids);
    if (
      this.activeCandidate?.occurrenceId &&
      ids &&
      !ids.has(this.activeCandidate.occurrenceId)
    ) {
      this.setActiveCandidate(undefined);
    }
  }

  highlightEntityIds(entityIds: Iterable<string>): void {
    const selected = new Set(entityIds);
    this.renderHighlights(this.hoverHighlights, (occurrence) =>
      selected.has(occurrence.entityId),
    );
  }

  highlightOccurrenceIds(
    occurrenceIds: Iterable<string>,
    color: number = SELECTION_COLOR,
  ): void {
    const selected = new Set(occurrenceIds);
    this.renderHighlights(
      this.hoverHighlights,
      (occurrence) => selected.has(occurrence.id),
      color,
    );
  }

  /**
   * Selects a space that is drawn on this page but asserted elsewhere.
   *
   * A projection has no occurrence in this context, so `renderHighlights` —
   * which walks `context.occurrences` — can never match it. The geometry that
   * already sits in `overlays` is the only thing that knows where the space
   * landed on the sheet, so the highlight is built from that object rather
   * than recomputed from an occurrence that does not exist.
   *
   * It goes into `selectionHighlights`, not the hover group: a click is a
   * selection, and the hover group is cleared on every outliner render.
   */
  selectProjectedEntityId(entityId: string | undefined): void {
    clearHighlightGroup(this.selectionHighlights);
    if (!entityId) return;

    // The extent, whenever the graph states one — the same answer to a click
    // that an asset context gives. A damage pinned to a sheet is drawn as a
    // marker because it is not precisely located, but the region it does state
    // is geometry the graph asserts, and selecting the marker is how the user
    // asks to see how far it reaches. Flattened onto the sheet's plane for the
    // reason the footprint branch of `showProjectedSpaces` flattens: a box
    // standing out of the page is not what the drawing means.
    const entity = this.dataset?.scene.entities.get(entityId);
    const placement = this.projectedPlacements.get(entityId);
    if (
      entity?.localAabb &&
      hasRegionExtent(entity.localAabb) &&
      placement &&
      isMarkerEntity(entity)
    ) {
      // Cased, and filled harder than the same box gets in an asset context.
      // There the selection lands on an unfilled outline against an empty dark
      // scene; here it lands on a projected room whose own fill was already
      // raised to compete with the printed page, and yellow on lit green needs
      // the extra contrast to be seen at all.
      const box = boundedBox(
        flattenOntoSheet(transformAabb(placement.intoSheet, entity.localAabb)),
        placement.sheetToWorld,
        SELECTION_COLOR,
        0.34,
        true,
        SELECTION_CASING_COLOR,
      );
      // Over the projected outlines (10) and over the hover (14), but under the
      // markers (20): the dot that says where the damage is must stay on top of
      // the box that says how far it reaches, while the selection has to stay
      // readable under the pointer that is resting on it.
      // The casing keeps its offset within the group, so it is still drawn
      // beneath the outline it widens.
      box.traverse((object) => {
        if (object instanceof Sprite || object === box) return;
        object.renderOrder = 16 + (object.userData.casing === true ? -1 : 0);
      });
      this.selectionHighlights.add(box);
    }

    for (const object of this.overlays.children) {
      if (object.userData.projectedEntityId !== entityId) continue;
      // A clone keeps the highlight independent of the projection beneath it,
      // so re-running the plan query cannot dispose geometry still in use.
      const highlight = object.clone(true);
      highlight.traverse((child) => {
        if (child instanceof Sprite) {
          // Recoloured in place: a sprite's material is its own, and the clone
          // shares the marker layer it was built with.
          child.material = child.material.clone();
          child.material.color.set(SELECTION_COLOR);
          return;
        }
        // Above the hover (14), for the reason the extent box above is: a
        // selection the pointer happens to rest on must stay the selection.
        child.renderOrder = 15;
        if (child instanceof Mesh || child instanceof LineSegments) {
          child.material = new (
            child instanceof Mesh ? MeshBasicMaterial : LineBasicMaterial
          )({
            color: SELECTION_COLOR,
            transparent: true,
            opacity: child instanceof Mesh ? 0.38 : 1,
            depthTest: false,
            depthWrite: false,
          });
        }
      });
      this.selectionHighlights.add(highlight);
    }
  }

  /**
   * Marks the results of a query filter, or removes the marks.
   *
   * A result is an occurrence of the context, or a space that a plan sheet
   * shows as a projection. On a plan, most results are projections: a picture
   * in a storey has no appearance in the document tree. The projections are
   * read from the overlays, so call this again after `showProjectedSpaces`
   * has rebuilt them.
   */
  showResultHighlights(
    highlight:
      | {
          occurrenceIds: Iterable<string>;
          projectedEntityIds: Iterable<string>;
          /** The selection yellow when not given. */
          color?: number;
        }
      | undefined,
  ): void {
    clearHighlightGroup(this.resultHighlights);
    if (!highlight) return;
    const color = highlight.color ?? SELECTION_COLOR;
    const occurrenceIds = new Set(highlight.occurrenceIds);
    this.renderHighlights(
      this.resultHighlights,
      (occurrence) => occurrenceIds.has(occurrence.id),
      color,
    );
    const projected = new Set(highlight.projectedEntityIds);
    if (projected.size === 0) return;
    for (const object of this.overlays.children) {
      if (!projected.has(object.userData.projectedEntityId)) continue;
      // The dot beside the arrow gets the halo. A second one would only cover it.
      if (isDirectionArrow(object)) continue;
      if (object instanceof Sprite) {
        // A halo behind the marker, as `renderHighlights` draws one for an
        // occurrence.
        const halo = pointMarker(
          this.viewportHeight(),
          {
            color,
            pixels: POINT_HIGHLIGHT_PIXELS,
            opacity: 0.9,
            foreground: true,
            renderOrderOffset: -1,
          },
          this.markerCamera(),
        );
        halo.position.copy(object.position);
        this.resultHighlights.add(halo);
        continue;
      }
      // An outline: a recoloured clone, as a selection of a projection is.
      const outline = object.clone(true);
      outline.traverse((child) => {
        if (!(child instanceof Mesh || child instanceof LineSegments)) return;
        child.renderOrder = 15;
        child.material = new (
          child instanceof Mesh ? MeshBasicMaterial : LineBasicMaterial
        )({
          color,
          transparent: true,
          opacity: child instanceof Mesh ? 0.3 : 1,
          depthTest: false,
          depthWrite: false,
        });
      });
      this.resultHighlights.add(outline);
    }
  }

  /**
   * Moves the camera so that the given results fill the view, and keeps the
   * direction that the user looks from.
   *
   * An occurrence counts with its marker or its box. A projection counts with
   * what the sheet draws for it. The query preview, for example a search
   * region, counts as a whole. Nothing moves when nothing is given.
   */
  frameResults(results: {
    occurrenceIds: Iterable<string>;
    projectedEntityIds: Iterable<string>;
    includePreview: boolean;
  }): void {
    if (!this.context || !this.dataset) return;
    const box = new Box3();
    const occurrenceIds = new Set(results.occurrenceIds);
    for (const occurrence of this.context.occurrences) {
      if (!occurrenceIds.has(occurrence.id)) continue;
      const entity = this.dataset.scene.entities.get(occurrence.entityId);
      if (isMarkerEntity(entity)) {
        box.expandByPoint(
          markerOrigin(entity?.localAabb, occurrence.worldMatrix),
        );
      } else if (occurrence.worldAabb) {
        box.expandByPoint(vector(occurrence.worldAabb.min));
        box.expandByPoint(vector(occurrence.worldAabb.max));
      }
    }
    const projected = new Set(results.projectedEntityIds);
    for (const object of this.overlays.children) {
      if (!projected.has(object.userData.projectedEntityId)) continue;
      if (object instanceof Sprite) box.expandByPoint(object.position);
      else box.expandByObject(object);
    }
    if (results.includePreview) {
      for (const object of this.queryPreview.children) {
        if (object instanceof Sprite) box.expandByPoint(object.position);
        else box.expandByObject(object);
      }
    }
    if (box.isEmpty()) return;
    this.view.frameBox(box);
  }

  selectOccurrenceId(occurrenceId: string | undefined): void {
    this.renderHighlights(
      this.selectionHighlights,
      (occurrence) => occurrence.id === occurrenceId,
    );
    const occurrence = this.context?.occurrences.find(
      (candidate) => candidate.id === occurrenceId,
    );
    if (!occurrence) return;

    const axes = coordinateFrameMarker(
      this.guides.axisLength * 0.75,
      SELECTION_COLOR,
      false,
    );
    const matrix = new Matrix4().fromArray(occurrence.worldMatrix);
    axes.position.copy(vector(worldOrigin(occurrence.worldMatrix)));
    axes.setRotationFromMatrix(new Matrix4().extractRotation(matrix));
    this.selectionHighlights.add(axes);
  }

  private renderHighlights(
    group: Group,
    includes: (occurrence: SpatialContext["occurrences"][number]) => boolean,
    color: number = SELECTION_COLOR,
  ): void {
    clearHighlightGroup(group);
    if (!this.context || !this.dataset) return;
    for (const occurrence of this.context.occurrences) {
      if (!includes(occurrence)) continue;
      const entity = this.dataset.scene.entities.get(occurrence.entityId);
      // The extent, whenever the graph states one.
      //
      // A point space with a region is drawn as a marker, because the dot is
      // what stays readable at any zoom — but the region is geometry the graph
      // asserts, and selecting the marker is how the user asks to see it. So
      // the box is not the alternative to the halo here; it is the answer to
      // the click, and both are shown.
      if (entity?.localAabb && hasRegionExtent(entity.localAabb)) {
        group.add(
          boundedBox(
            entity.localAabb,
            occurrence.worldMatrix,
            color,
            0.26,
            true,
          ),
        );
      }
      // The location, whenever `show` put a marker there — a box of its own is
      // its own highlight, and a halo in the middle of a room would only claim
      // a point the graph never asserted.
      if (isMarkerEntity(entity)) {
        const halo = pointMarker(
          this.viewportHeight(),
          {
            color,
            pixels: POINT_HIGHLIGHT_PIXELS,
            opacity: 0.9,
            foreground: true,
            // A backdrop to the marker it surrounds, so it is drawn just before
            // it — but still within the marker layer, above the spaces.
            renderOrderOffset: -1,
          },
          this.markerCamera(),
        );
        halo.position.copy(
          markerOrigin(entity?.localAabb, occurrence.worldMatrix),
        );
        group.add(halo);
      }
    }
  }

  /**
   * The height a marker's screen size is measured against.
   *
   * An unattenuated sprite's scale is a fraction of the viewport height, so
   * this is the one number that turns a size in pixels into a size in the
   * scene. `resize` rescales the markers already in the scene when it changes.
   */
  private viewportHeight(): number {
    return Math.max(this.container.clientHeight, 1);
  }

  /**
   * The arrow that shows where a picture looks, or nothing for other points.
   *
   * Only an observation gets one: its pose is a camera, and the camera looks
   * along -Z of that pose. A damage or another point also has a frame, but its
   * axes state no direction, so an arrow there would claim one.
   */
  private pictureArrow(
    role: EntityRole,
    worldMatrix: SpatialMatrix4,
    color: number,
  ): Sprite | undefined {
    if (role !== "observation") return undefined;
    const direction = poseViewDirection(worldMatrix);
    if (!direction) return undefined;
    const arrow = directionArrow(
      this.viewportHeight(),
      { color, direction },
      this.markerCamera(),
    );
    this.orientArrow(arrow);
    return arrow;
  }

  /**
   * Turns every picture arrow to where its picture looks on screen.
   *
   * This runs on every frame: a sprite always faces the screen, so the turn
   * changes whenever the camera moves. Only the top level of each group is
   * read, because that is where the arrows are put.
   */
  private orientArrows(): void {
    this.camera.updateMatrixWorld();
    for (const group of [
      this.content,
      this.overlays,
      this.selectionHighlights,
      this.resultHighlights,
    ]) {
      for (const object of group.children) {
        if (isDirectionArrow(object)) this.orientArrow(object);
      }
    }
  }

  private orientArrow(arrow: Sprite): void {
    const size = this.renderer.getSize(this.arrowViewport);
    orientDirectionArrow(
      arrow,
      this.camera,
      Math.max(size.x, 1),
      Math.max(size.y, 1),
    );
  }

  private readonly arrowViewport = new Vector2();

  /**
   * How the active camera sizes a marker.
   *
   * Only the orthographic case needs a number: its frustum height is the world
   * span a screen height covers, which is what turns pixels into world units.
   * A perspective camera is described by the absence of one.
   */
  private markerCamera(): MarkerCamera {
    if (this.camera !== this.orthographic) return {};
    // Divided by zoom, because zoom is how an orthographic camera is zoomed:
    // OrbitControls scales `camera.zoom` and leaves the frustum bounds alone.
    // Sizing against the raw bounds pinned the marker to a world size, so it
    // grew and shrank on screen as the user zoomed the sheet — the very thing
    // a screen-sized marker exists to avoid.
    return {
      orthographicHeight:
        (this.orthographic.top - this.orthographic.bottom) /
        Math.max(this.orthographic.zoom, 1e-6),
    };
  }

  /**
   * Keeps every marker at its pixel size.
   *
   * A sprite's scale is relative to the viewport height, so a view that grows
   * taller would shrink the markers in it. Under an orthographic camera the
   * scale is a world size that also depends on zoom, and zoom changes as the
   * user reads the sheet — so this runs on tick as well, not only on resize.
   * `markerZoom` keeps that tick free when nothing has moved.
   */
  private rescaleMarkers(): void {
    const height = this.viewportHeight();
    const camera = this.markerCamera();
    for (const group of [
      this.content,
      this.selectionHighlights,
      this.hoverHighlights,
      this.resultHighlights,
      this.pointerHighlights,
      this.queryPreview,
      this.overlays,
    ]) {
      group.traverse((object) => {
        if (!(object instanceof Sprite)) return;
        const pixels = object.userData.markerPixels;
        if (typeof pixels !== "number") return;
        const { scale, attenuate } = markerWorldScale(pixels, height, camera);
        object.scale.set(scale, scale, 1);
        // Switching context switches camera, and the two projections need
        // opposite attenuation for the same apparent size.
        if (object.material.sizeAttenuation !== attenuate) {
          object.material.sizeAttenuation = attenuate;
          object.material.needsUpdate = true;
        }
      });
    }
  }

  applyState(state: ViewportState): void {
    // Only the Viewpoint markup goes, never the whole group: `overlays` also
    // holds the spaces projected onto a plan sheet, and clearing it deleted
    // them on every context activation and every restored Viewpoint.
    for (const object of [...this.overlays.children]) {
      if (isViewpointMarkup(object)) this.overlays.remove(object);
    }
    this.renderer.clippingPlanes = clippingPlanes(state);
    const markup = viewpointMarkup(state);
    if (markup.length > 0) this.overlays.add(...markup);
    if (state.camera) this.view.applyCamera(state.camera, this.context?.bounds);
    else if (this.context) this.view.fit(this.context);
  }

  /**
   * Draws the spaces that a plan sheet shows but that have no appearance in
   * the document tree (see `projectedSpaces.ts`).
   */
  showProjectedSpaces(projections: Projection[]): void {
    clearHighlightGroup(this.overlays);
    this.projectedPlacements.clear();
    // Collected as the outlines are built, then handed to the picker in one
    // call: the same placement decides where a projection is drawn and where
    // it can be picked, so the two cannot drift apart.
    const pickable: ProjectedPickable[] = [];
    if (this.dataset && this.context) {
      for (const projection of projections) {
        const built = buildProjectedSpace(
          projection,
          this.dataset,
          this.context,
          this.markers,
        );
        if (!built) continue;
        this.projectedPlacements.set(projection.entityId, built.placement);
        this.overlays.add(built.outline);
        if (built.arrow) this.overlays.add(built.arrow);
        pickable.push(built.pickable);
      }
    }
    this.picker.setProjected(pickable);
  }

  /**
   * Whether the origin gizmo is being dragged right now.
   *
   * The preview is redrawn from the drag's own callback, and rebuilding the
   * marker under the handle mid-drag would detach the gizmo from the object it
   * is moving. Callers ask this to redraw only the parts that are not the
   * handle.
   */
  isDraggingQueryOrigin(): boolean {
    return this.origin.isDragging();
  }

  /**
   * Draws what a query is about to ask, before it is run (§7).
   *
   * Everything here is scenery: it goes into its own group, is never tagged
   * with an occurrence id, and so cannot be picked as an occurrence. Passing
   * `undefined` removes it, which is what cancel and clear both do.
   */
  showQueryPreview(preview: QueryPreview | undefined): void {
    // The handle is kept across a redraw whenever it is still wanted, and moved
    // rather than rebuilt. Two reasons, both about not pulling it out from
    // under the user: a redraw during a drag comes from the gizmo itself, and
    // detaching mid-gesture would kill the drag under the pointer; and a redraw
    // from the coordinate boxes arrives on every keystroke, where a gizmo torn
    // down and rebuilt each time visibly flickers.
    const keepHandle = Boolean(preview?.point && preview.draggable);
    const handle = keepHandle ? this.origin.handle : undefined;
    if (!handle) {
      // Detached before the group is emptied: the gizmo holds the marker it is
      // attached to, and disposing after the clear would leave it pointing at
      // an object that is no longer in the scene.
      this.origin.detach();
    }
    clearHighlightGroup(this.queryPreview, handle);
    if (!preview) return;

    if (preview.point) {
      const origin = vector(preview.point);
      let marker = handle;
      if (!marker) {
        marker = pointMarker(
          this.viewportHeight(),
          {
            color: PREVIEW_COLOR,
            pixels: POINT_HIGHLIGHT_PIXELS,
            foreground: true,
          },
          this.markerCamera(),
        );
        marker.position.copy(origin);
        this.queryPreview.add(marker);
        if (preview.draggable) this.origin.attach(marker);
      } else if (!this.isDraggingQueryOrigin()) {
        // Typed in, not dragged: the boxes are the truth and the handle follows
        // them. During a drag the opposite holds — the handle is what produced
        // this point — so it is left exactly where the pointer put it.
        marker.position.copy(origin);
      }

      if (preview.radius && preview.radius > 0) {
        this.queryPreview.add(radiusSphere(origin, preview.radius));
      }
    }

    if (preview.buffer && preview.buffer.distance > 0) {
      this.queryPreview.add(roundedBuffer(preview.buffer));
    }
    const footprint = preview.sheetBuffer
      ? sheetFootprint(
          preview.sheetBuffer,
          this.projectedPlacements.get(preview.sheetBuffer.entityId),
        )
      : undefined;
    if (footprint) this.queryPreview.add(footprint);

    if (!preview.originOccurrenceId || !this.dataset) return;
    const box = originOccurrenceBox(
      preview.originOccurrenceId,
      this.dataset,
      this.context,
    );
    if (box) this.queryPreview.add(box);
  }

  /**
   * Builds the pick bodies for a context, once per `show` (§17).
   *
   * The proxies outlive every pointer move, so nothing is allocated while the
   * user is only looking around.
   */
  private rebuildSelectionProxies(
    dataset: SpatialDataset,
    context: SpatialContext,
  ): void {
    // Everything the current context root encloses. A candidate inside it is
    // preferred over an identical one outside, which is how "active storey"
    // breaks a tie without needing a separate notion of current storey.
    const activeContextEntityIds = new Set(
      context.occurrences.map((occurrence) => occurrence.entityId),
    );
    this.picker.rebuild(dataset, context, {
      roleOf: (entityId) => dataset.roles.get(entityId) ?? "unclassified",
      labelOf: (entityId) => dataset.labels.get(entityId) ?? entityId,
      classify: (entityId, role) =>
        candidateClassOf(
          dataset.scene.entities.get(entityId),
          role,
          entityId === context.rootEntityId,
        ),
      isMarker: isMarkerEntity,
      markerOrigin: (region, matrix) => markerOrigin(region, matrix),
      activeContextEntityIds,
    });
  }

  /**
   * Draws the candidate the pointer is on, before any click (§2).
   *
   * The hover group is reused: it already existed for the outliner's own
   * hover, and a hover from the pointer means the same thing. A candidate is
   * shown as a filled, cased outline rather than by colour alone, so it stays
   * legible for a reader who cannot separate the accent from the role colour
   * beneath it.
   */
  private renderHoverCandidate(candidate: HoverCandidate | undefined): void {
    clearHighlightGroup(this.pointerHighlights);
    if (!candidate || !this.dataset) return;

    const entity = this.dataset.scene.entities.get(candidate.entityId);
    const worldMatrix = this.candidateWorldMatrix(candidate);
    if (!worldMatrix) return;

    // A projection's extent is stated in the entity's own frame and has to be
    // mapped onto the page before it means anything here — the same two-step
    // `showProjectedSpaces` draws the outline with. Highlighting the raw
    // `localAabb` against the sheet's matrix put the box somewhere else on the
    // page at the wrong scale, which is why hovering a projected room drew a
    // rectangle that did not follow the room.
    const placement = candidate.occurrenceId
      ? undefined
      : this.projectedPlacements.get(candidate.entityId);
    const bounds =
      entity?.localAabb &&
      (placement
        ? flattenOntoSheet(transformAabb(placement.intoSheet, entity.localAabb))
        : entity.localAabb);

    if (bounds && hasRegionExtent(bounds)) {
      const box = boundedBox(
        bounds,
        worldMatrix,
        HOVER_COLOR,
        0.16,
        true,
        SELECTION_CASING_COLOR,
      );
      // Above the projected outlines, which sit at 10. A hover drawn at 9 was
      // painted over by the very outline it was highlighting, so on a plan the
      // only thing that appeared to react to the pointer was whatever had no
      // projection over it.
      box.traverse((object) => {
        if (object instanceof Sprite || object === box) return;
        object.renderOrder = 14 + (object.userData.casing === true ? -1 : 0);
      });
      this.pointerHighlights.add(box);
    }

    if (isMarkerEntity(entity)) {
      const halo = pointMarker(
        this.viewportHeight(),
        {
          color: HOVER_COLOR,
          pixels: POINT_HIGHLIGHT_PIXELS,
          opacity: 0.75,
          foreground: true,
          renderOrderOffset: -2,
        },
        this.markerCamera(),
      );
      halo.position.copy(markerOrigin(entity?.localAabb, worldMatrix));
      this.pointerHighlights.add(halo);
    }
  }

  /**
   * Where a candidate sits, whichever kind it is.
   *
   * An asserted occurrence carries its own matrix; a projected space is placed
   * by the sheet it was found through, exactly as `showProjectedSpaces` placed
   * the outline the user is hovering.
   */
  private candidateWorldMatrix(
    candidate: HoverCandidate,
  ): SpatialMatrix4 | undefined {
    if (candidate.occurrenceId) {
      return this.context?.occurrences.find(
        (occurrence) => occurrence.id === candidate.occurrenceId,
      )?.worldMatrix;
    }
    const placement = this.projectedPlacements.get(candidate.entityId);
    return placement?.sheetToWorld;
  }

  private resize(): void {
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.renderer.setSize(width, height, false);
    this.resizeAmbientOcclusion();
    this.view.resize();
    this.rescaleMarkers();
  }

  /**
   * The current view as a PNG, for a BCF Viewpoint snapshot.
   *
   * Drawn into an offscreen render target rather than read back from the
   * canvas. The renderer runs a continuous loop without `preserveDrawingBuffer`,
   * so the colour buffer may be discarded the moment a frame is composited and
   * `canvas.toDataURL` can return a blank or stale image. A render target is
   * owned by this call: its pixels are still there to be read whenever the read
   * happens, and the alternative — preserving the drawing buffer — pays for
   * every frame of the session to serve the rare capture.
   *
   * The rows are flipped on the way out. WebGL numbers them from the bottom of
   * the image and a canvas from the top, so a straight copy records the view
   * upside down.
   *
   * PNG, not JPEG: a viewpoint is line work over flat fill, which is what PNG
   * is for, and BCF allows either.
   *
   * Returns the bare base64 payload, without the `data:` prefix — that is what
   * BCF 3.0 carries in `snapshot_data`.
   */
  captureSnapshot(): { snapshotType: "png"; base64: string } {
    const size = this.renderer.getSize(new Vector2());
    const width = Math.max(Math.round(size.x), 1);
    const height = Math.max(Math.round(size.y), 1);
    const target = new WebGLRenderTarget(width, height);
    const previousTarget = this.renderer.getRenderTarget();
    const pixels = new Uint8Array(width * height * 4);
    try {
      this.renderer.setRenderTarget(target);
      this.renderer.render(this.scene, this.camera);
      this.renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
    } finally {
      this.renderer.setRenderTarget(previousTarget);
      target.dispose();
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const canvasContext = canvas.getContext("2d");
    if (!canvasContext) {
      throw new Error("This browser cannot encode a snapshot.");
    }
    const image = canvasContext.createImageData(width, height);
    const rowBytes = width * 4;
    for (let row = 0; row < height; ++row) {
      const source = (height - row - 1) * rowBytes;
      image.data.set(
        pixels.subarray(source, source + rowBytes),
        row * rowBytes,
      );
    }
    canvasContext.putImageData(image, 0, 0);

    const dataUrl = canvas.toDataURL("image/png");
    const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
    if (base64.length === 0) {
      throw new Error("The viewport produced an empty snapshot.");
    }
    return { snapshotType: "png", base64 };
  }

  private animate = (): void => {
    requestAnimationFrame(this.animate);
    // The walking camera owns the frame while it is active; the orbit
    // controls are disabled, and updating them would fight it for the camera.
    if (!this.fps.update()) this.controls.update();
    // Zooming an orthographic camera changes what a pixel is worth in world
    // units, so the markers have to be resized before the frame that shows the
    // new zoom. Comparing first keeps a still view from traversing the scene
    // sixty times a second for no change.
    if (
      this.camera === this.orthographic &&
      this.orthographic.zoom !== this.markerZoom
    ) {
      this.markerZoom = this.orthographic.zoom;
      this.rescaleMarkers();
    }
    this.orientArrows();
    this.renderFrame();
    this.guides.renderGizmo(this.renderer, this.camera);
  };

  /**
   * Draws the scene, with shadows and ambient occlusion when a model shows.
   *
   * The occlusion needs a perspective view: its shader is compiled for one
   * kind of camera. A plan sheet has no model, so it never asks for it.
   */
  private renderFrame(): void {
    const modelVisible = [...this.models].some((model) => model.visible);
    if (
      !modelVisible ||
      !this.modelBounds ||
      this.camera !== this.perspective
    ) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    if (!this.ambientOcclusion) {
      this.ambientOcclusion = new ModelAmbientOcclusion(
        this.renderer,
        this.scene,
        this.perspective,
      );
      this.resizeAmbientOcclusion();
      this.ambientOcclusion.setBounds(
        this.modelBounds.clone().expandByScalar(1),
      );
    }
    this.ambientOcclusion.render(this.perspective, this.modelBounds);
  }

  private resizeAmbientOcclusion(): void {
    this.ambientOcclusion?.setSize(
      Math.max(this.container.clientWidth, 1),
      Math.max(this.container.clientHeight, 1),
      this.renderer.getPixelRatio(),
    );
  }

  /** Reads the current view as neutral camera state. */
  readCamera(): ViewerCameraState {
    return this.view.readCamera();
  }

  private get camera(): Camera {
    return this.view.camera;
  }

  private get controls() {
    return this.view.controls;
  }

  private get perspective() {
    return this.view.perspective;
  }

  private get orthographic() {
    return this.view.orthographic;
  }

  setGuideVisible(guide: GuideKind, visible: boolean): void {
    this.guides.setVisible(guide, visible);
  }

  guideVisible(guide: GuideKind): boolean {
    return this.guides.isVisible(guide);
  }

  /**
   * Names the directions the graph declares for the axes, for example "rear".
   * The gizmo writes each one beside its arrow.
   */
  setAxisDirections(directions: AxisDirections | undefined): void {
    this.guides.setAxisDirections(directions);
  }
}
