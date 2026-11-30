import {
  CanvasTexture,
  LinearFilter,
  Sprite,
  SpriteMaterial,
  Vector3,
  type Camera,
  type Texture,
} from "three";

/**
 * A point is a location, not a body.
 *
 * A damage, a picture, a camera pose: none of them has an extent the graph
 * could state, so the viewer invents one to make them visible. Any invented
 * size is wrong at some zoom level — a sphere sized to read on the whole
 * building becomes a boulder once the user zooms into a room, and a sphere
 * sized for the room is invisible from outside it.
 *
 * These markers are drawn at a fixed size on screen instead — but how that is
 * achieved depends on the camera, because three.js offers no single setting
 * that covers both.
 *
 * `sizeAttenuation: false` divides the sprite's scale by the perspective `w`
 * so distance stops mattering. Under an orthographic camera `w` is constant,
 * that division is not the one the projection needs, and the sprite collapses
 * to a fraction of a pixel — present in the render, writing nothing. A plan
 * sheet is exactly that case, which is why an unattenuated marker was visible
 * in an asset context and invisible on a page.
 *
 * So orthographic markers keep attenuation on and are given a world size
 * instead: the frustum height is a fixed number of world units per screen
 * height, so pixels convert to world units exactly, with no per-frame work.
 * `markerWorldScale` is that conversion, and it is the only thing a caller
 * has to redo when the camera or the viewport changes.
 */

/** Diameter on screen, in CSS pixels, of an ordinary point marker. */
export const POINT_MARKER_PIXELS = 11;

/** The selection halo, large enough to read around the marker it covers. */
export const POINT_HIGHLIGHT_PIXELS = 19;

/**
 * Markers are drawn last, over everything they mark.
 *
 * A point sits inside the space that contains it and, on a plan sheet, in the
 * very plane of the drawing it was pinned to. Depth alone therefore cannot
 * decide the marker's favour: coplanar with the sheet it z-fights, and inside
 * a room it is simply behind the near face. A dot a few pixels across
 * disappears under either. Since a point has no depth to respect in the first
 * place, it is exempted from the contest and drawn on top.
 *
 * Above `10`, which `showProjectedSpaces` uses to lift plan outlines over the
 * page image.
 */
const MARKER_RENDER_ORDER = 20;

/**
 * The disc every marker is drawn from.
 *
 * One texture for the whole viewer: the sprites differ only in tint, which the
 * material applies, so redrawing the same circle per colour would only cost
 * uploads. Built lazily so nothing touches the DOM before a viewport exists.
 */
let discTexture: Texture | undefined;

function disc(): Texture {
  if (discTexture) return discTexture;
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (context) {
    const radius = size / 2;
    context.beginPath();
    context.arc(radius, radius, radius - 1, 0, Math.PI * 2);
    context.fillStyle = "#ffffff";
    context.fill();
  }
  const texture = new CanvasTexture(canvas);
  // The disc is only ever minified — a 64px circle drawn at ~11px — so a
  // linear filter is what keeps the edge from stair-stepping.
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  discTexture = texture;
  return texture;
}

/**
 * What a camera is, as far as a marker's size is concerned: an orthographic
 * one states the world height its frustum spans, a perspective one does not.
 */
export interface MarkerCamera {
  /**
   * Frustum height in world units, for an orthographic camera only.
   *
   * The *effective* height: zoom divided out. OrbitControls zooms an
   * orthographic camera through `camera.zoom` and never touches the frustum
   * bounds, so the raw bounds describe the view only at zoom 1.
   */
  orthographicHeight?: number;
}

/**
 * The scale a sprite needs to cover `pixels` of the viewport's height.
 *
 * Orthographic: `orthographicHeight` world units fill `viewportHeight`
 * pixels, so one pixel is that ratio and attenuation stays on. Perspective:
 * the scale is a clip-space fraction and attenuation is off, which is what
 * `sizeAttenuation: false` already accounts for.
 */
export function markerWorldScale(
  pixels: number,
  viewportHeight: number,
  camera: MarkerCamera,
): { scale: number; attenuate: boolean } {
  const height = Math.max(viewportHeight, 1);
  if (camera.orthographicHeight !== undefined) {
    return {
      scale: (pixels / height) * camera.orthographicHeight,
      attenuate: true,
    };
  }
  return { scale: pixels / height, attenuate: false };
}

export interface PointMarkerOptions {
  color: number;
  /** Diameter on screen in CSS pixels. Defaults to `POINT_MARKER_PIXELS`. */
  pixels?: number;
  opacity?: number;
  /** Draws over everything, for highlights and for markers on a plan sheet. */
  foreground?: boolean;
  /**
   * Shifts this marker within the marker layer. Markers write no depth, so
   * among themselves only the draw order decides; a halo passes `-1` to sit
   * behind the marker it surrounds.
   */
  renderOrderOffset?: number;
}

/**
 * A marker of constant screen size at the origin of its own frame.
 *
 * The caller positions it; the size is decided here. `viewportHeight` is the
 * drawing buffer's CSS height, because that is what a sprite's unattenuated
 * scale is measured against — a scale of 1 spans the full height of the view.
 */
export function pointMarker(
  viewportHeight: number,
  options: PointMarkerOptions,
  camera: MarkerCamera = {},
): Sprite {
  const pixels = options.pixels ?? POINT_MARKER_PIXELS;
  const { scale, attenuate } = markerWorldScale(pixels, viewportHeight, camera);
  const material = new SpriteMaterial({
    map: disc(),
    color: options.color,
    transparent: true,
    opacity: options.opacity ?? 1,
    sizeAttenuation: attenuate,
    depthTest: !options.foreground,
    depthWrite: false,
  });
  const sprite = new Sprite(material);
  sprite.renderOrder = MARKER_RENDER_ORDER + (options.renderOrderOffset ?? 0);
  // Kept on the sprite so a resize, or a switch between cameras, can restore
  // the pixel size without knowing which caller built this marker or why.
  sprite.userData.markerPixels = pixels;
  sprite.scale.set(scale, scale, 1);
  return sprite;
}

/**
 * The square an arrow sprite covers on screen, in CSS pixels.
 *
 * Three marker widths: the arrow starts at the centre of the dot it belongs to
 * and reaches one marker width beyond the dot, so it is long enough to show an
 * angle.
 */
export const DIRECTION_ARROW_PIXELS = POINT_MARKER_PIXELS * 3;

/**
 * Below this share of its length on screen, an arrow is not drawn.
 *
 * A picture taken straight down, seen on a plan, points into the screen. Its
 * arrow then has no length on screen, and the angle it gets is noise. The arrow
 * fades out between the two values instead of spinning.
 */
const ARROW_HIDDEN_BELOW = 0.15;
const ARROW_OPAQUE_ABOVE = 0.4;

let arrowTexture: Texture | undefined;

/**
 * The arrow every direction marker is drawn from: it points along +X of the
 * texture, from the centre, where the camera is, to the edge.
 *
 * A dark rim keeps the arrow readable on a white plan sheet, where a yellow
 * fill alone has almost no contrast. The material tint does not change the
 * rim, because black stays black when it is multiplied.
 */
function arrow(): Texture {
  if (arrowTexture) return arrowTexture;
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (context) {
    const centre = size / 2;
    const start = centre;
    const headStart = size - 26;
    const tip = size - 4;
    const shaft = 5;
    const head = 15;
    context.beginPath();
    context.moveTo(start, centre - shaft);
    context.lineTo(headStart, centre - shaft);
    context.lineTo(headStart, centre - head);
    context.lineTo(tip, centre);
    context.lineTo(headStart, centre + head);
    context.lineTo(headStart, centre + shaft);
    context.lineTo(start, centre + shaft);
    context.closePath();
    context.lineJoin = "round";
    context.lineWidth = 5;
    context.strokeStyle = "rgba(0, 0, 0, 0.7)";
    context.stroke();
    context.fillStyle = "#ffffff";
    context.fill();
  }
  const texture = new CanvasTexture(canvas);
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  arrowTexture = texture;
  return texture;
}

/**
 * The direction a camera pose looks in, or nothing when the pose has none.
 *
 * The convention is the one `cameraFromPose` decodes: the camera looks along
 * -Z of its frame. A pose matrix with a collapsed Z axis states no direction,
 * and an arrow drawn for it would claim one.
 */
export function poseViewDirection(
  matrix: ArrayLike<number>,
): [number, number, number] | undefined {
  const x = -matrix[8]!;
  const y = -matrix[9]!;
  const z = -matrix[10]!;
  const length = Math.hypot(x, y, z);
  if (!(length > 1e-9)) return undefined;
  return [x / length, y / length, z / length];
}

export interface DirectionArrowOptions {
  color: number;
  /** The world direction the arrow shows. It must have unit length. */
  direction: [number, number, number];
  opacity?: number;
}

/**
 * A screen-sized arrow around a point marker, for the way a picture looks.
 *
 * The arrow is a sprite, so it has the size of the marker at every zoom. A
 * sprite always faces the screen, so the arrow cannot tilt in 3D: it turns in
 * the screen plane instead, and `orientDirectionArrow` sets that turn for each
 * frame. Keep the direction in `userData` as a tuple, because `clone` copies
 * `userData` through JSON and a `Vector3` does not survive that.
 */
export function directionArrow(
  viewportHeight: number,
  options: DirectionArrowOptions,
  camera: MarkerCamera = {},
): Sprite {
  const pixels = DIRECTION_ARROW_PIXELS;
  const { scale, attenuate } = markerWorldScale(pixels, viewportHeight, camera);
  const opacity = options.opacity ?? 1;
  const material = new SpriteMaterial({
    map: arrow(),
    color: options.color,
    transparent: true,
    opacity,
    sizeAttenuation: attenuate,
    depthTest: false,
    depthWrite: false,
  });
  const sprite = new Sprite(material);
  // Over the dot, so the arrow can be seen to start at the camera position.
  sprite.renderOrder = MARKER_RENDER_ORDER + 1;
  sprite.userData.markerPixels = pixels;
  sprite.userData.viewDirection = [...options.direction];
  sprite.userData.arrowOpacity = opacity;
  sprite.scale.set(scale, scale, 1);
  return sprite;
}

/** Whether a scene object is an arrow that `directionArrow` made. */
export function isDirectionArrow(object: unknown): object is Sprite {
  return (
    object instanceof Sprite && Array.isArray(object.userData.viewDirection)
  );
}

/**
 * Where an arrow points on screen, and how much of it is visible.
 *
 * `angle` is counter-clockwise from the screen's +X axis in radians, which is
 * what `SpriteMaterial.rotation` takes. `visibility` is 0 when the direction
 * points along the line of sight and 1 when it is across it.
 *
 * The angle comes from projecting a short step along the direction, so a
 * perspective camera gets the angle of the point where the arrow is, not of
 * the screen centre. `width` and `height` are the viewport size: clip space
 * stretches X and Y differently, and the angle must be measured in pixels.
 */
export function arrowOnScreen(
  position: Vector3,
  direction: Vector3,
  camera: Camera,
  width: number,
  height: number,
): { angle: number; visibility: number } {
  const cameraPosition = camera.getWorldPosition(scratchCamera);
  const distance = Math.max(position.distanceTo(cameraPosition), 1e-6);
  const sight =
    "isOrthographicCamera" in camera && camera.isOrthographicCamera
      ? camera.getWorldDirection(scratchSight)
      : scratchSight.copy(position).sub(cameraPosition).divideScalar(distance);
  const along = Math.abs(direction.dot(sight));
  const across = Math.sqrt(Math.max(0, 1 - along * along));

  const from = scratchFrom.copy(position).project(camera);
  const to = scratchTo
    .copy(position)
    .addScaledVector(direction, distance * 1e-2)
    .project(camera);
  const angle = Math.atan2((to.y - from.y) * height, (to.x - from.x) * width);
  const visibility = Math.min(
    1,
    Math.max(
      0,
      (across - ARROW_HIDDEN_BELOW) / (ARROW_OPAQUE_ABOVE - ARROW_HIDDEN_BELOW),
    ),
  );
  return { angle, visibility };
}

const scratchCamera = new Vector3();
const scratchSight = new Vector3();
const scratchFrom = new Vector3();
const scratchTo = new Vector3();
const scratchDirection = new Vector3();

/**
 * Turns an arrow to where its direction points on screen.
 *
 * The camera's matrices must be current. Call `camera.updateMatrixWorld()`
 * before this when the controls have moved the camera in this frame.
 */
export function orientDirectionArrow(
  sprite: Sprite,
  camera: Camera,
  width: number,
  height: number,
): void {
  const tuple = sprite.userData.viewDirection as number[];
  scratchDirection.set(tuple[0]!, tuple[1]!, tuple[2]!);
  const { angle, visibility } = arrowOnScreen(
    sprite.position,
    scratchDirection,
    camera,
    width,
    height,
  );
  sprite.material.rotation = angle;
  const base =
    typeof sprite.userData.arrowOpacity === "number"
      ? sprite.userData.arrowOpacity
      : 1;
  sprite.material.opacity = base * visibility;
}
