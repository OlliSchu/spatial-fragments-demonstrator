import {
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  type Object3D,
} from "three";
import type {
  Aabb3,
  Matrix4 as SpatialMatrix4,
} from "@spot-demonstrator/spatial-core";

/**
 * How dark a projected room's border is drawn, as a lightness target.
 *
 * Scaling every channel towards black — the obvious way to darken — also scales
 * the difference between them, so saturation collapses along with lightness. A
 * mint `#69d2b0` taken to 82% that way lands on `#132620`, which is black with a
 * green tint rather than dark green. This darkens by lightness alone and leaves
 * the hue and the saturation where they were.
 */
export const PROJECTED_BORDER_LIGHTNESS = 0.22;

/**
 * How thick a room's border is, as a fraction of the *sheet* it is drawn on.
 *
 * Measured against the sheet rather than the room, because a drawing has one
 * pen width: scaling each outline to its own room gave a small WC a line a third
 * the weight of the living room's, which reads as a hierarchy the plan does not
 * have. Tied to the sheet, every room on a page gets the same stroke.
 *
 * Relative rather than absolute because a document context is drawn in page
 * units, where a whole floor plan can be a fraction of a metre across.
 *
 * This is the *total* width of a line straddling the room's edge, so half falls
 * inside the room and half outside. Two rooms sharing a wall therefore draw one
 * line on that wall rather than two side by side.
 *
 * Calibrated on the Domhof Obergeschoss sheet — 4148 page units wide on a 14382
 * unit page — where it gives roughly one and a half screen pixels with the whole
 * page in view, and grows on zoom like everything else on the sheet. Thin enough
 * to read as a drawn line rather than a band, heavy enough to survive the
 * translucent fills drawn over it.
 */
export const PROJECTED_BORDER_FRACTION = 0.004;

/**
 * The border width for one footprint.
 *
 * `sheet` is the extent of the page the room is drawn on; without it the room's
 * own shorter side is used, which is the best available guess.
 *
 * Still capped per room by `footprintBorder`, so a cupboard on a large sheet
 * cannot be filled solid by a stroke sized for the page.
 */
export function projectedBorderThickness(bounds: Aabb3, sheet?: Aabb3): number {
  const reference = sheet ?? bounds;
  const span = Math.max(
    reference.max[0] - reference.min[0],
    reference.max[1] - reference.min[1],
  );
  return Math.max(span * PROJECTED_BORDER_FRACTION, 1e-6);
}

/**
 * A dark, still-saturated version of a role colour.
 *
 * Converts to HSL, replaces the lightness, and converts back, so a mint space
 * yields dark green rather than near-black. Saturation is nudged up as well:
 * the same absolute saturation reads as weaker at low lightness.
 */
export function darken(color: number, lightness: number): number {
  const red = ((color >> 16) & 0xff) / 255;
  const green = ((color >> 8) & 0xff) / 255;
  const blue = (color & 0xff) / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const light = (max + min) / 2;
  let hue = 0;
  let saturation = 0;
  if (max !== min) {
    const span = max - min;
    saturation = span / (1 - Math.abs(2 * light - 1));
    if (max === red) hue = ((green - blue) / span) % 6;
    else if (max === green) hue = (blue - red) / span + 2;
    else hue = (red - green) / span + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
  }
  return hslToHex(hue, Math.min(saturation * 1.25, 1), lightness);
}

function hslToHex(hue: number, saturation: number, lightness: number): number {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const second = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const match = lightness - chroma / 2;
  const sector = Math.floor(hue / 60) % 6;
  const [red, green, blue] = (
    [
      [chroma, second, 0],
      [second, chroma, 0],
      [0, chroma, second],
      [0, second, chroma],
      [second, 0, chroma],
      [chroma, 0, second],
    ] as const
  )[sector];
  const channel = (value: number): number =>
    Math.round((value + match) * 255) & 0xff;
  return (channel(red) << 16) | (channel(green) << 8) | channel(blue);
}

/**
 * A border of real thickness drawn along the edge of a flattened footprint.
 *
 * `LineBasicMaterial.linewidth` is ignored by every WebGL backend, so a room
 * outline is always one pixel wide however it is asked for. At the zoom a floor
 * plan is read at, one pale pixel between two fills of the same colour is not a
 * boundary anyone can see, which is why a page of rooms read as a single green
 * area. Thickness therefore has to be geometry: four thin quads, one per side.
 *
 * The line is centred on the edge, half inside the room and half outside. Drawn
 * wholly inside — the first attempt — each room lost a band of its own area and
 * two rooms sharing a wall drew two parallel bands with fill caught between
 * them, which made a plan look like a bar chart. Centred, a shared wall carries
 * one line and the fill reaches it the way it does on the drawing beneath.
 *
 * Lives in its own module so it can be tested without a WebGL context: every
 * mistake that kept this invisible — a shared material disposed four times, an
 * opaque material sorted into the wrong render pass — shows up in the object
 * graph, and none of them needs a canvas to catch.
 */
export function footprintBorder(
  bounds: Aabb3,
  worldMatrix: SpatialMatrix4,
  color: number,
  thickness: number,
): Object3D {
  const [minX, minY] = bounds.min;
  const [maxX, maxY] = bounds.max;
  const width = maxX - minX;
  const height = maxY - minY;
  // A border can never eat more than a third of the room, or a cupboard-sized
  // space would be filled solid by its own outline.
  const stroke = Math.min(thickness, width / 3, height / 3);
  // The line straddles the edge instead of sitting inside it.
  //
  // Drawn wholly inside, each room lost a band of its own area and two rooms
  // sharing a wall drew two parallel bands with the fill between them — which
  // is what made a plan look like a bar chart rather than a drawing. Centred on
  // the edge, a shared wall carries one line, and the fill reaches the wall the
  // way it does on the plan underneath.
  const half = stroke / 2;
  const z = (bounds.min[2] + bounds.max[2]) / 2;
  const group = new Group();
  const quad = (x: number, y: number, spanX: number, spanY: number): void => {
    if (spanX <= 0 || spanY <= 0) return;
    // One material per side, never one shared between the four.
    //
    // `clearHighlightGroup` disposes the material of every mesh it walks, so a
    // shared instance is disposed on the first side and the other three — and
    // every rebuild after the first, because the overlays are cleared whenever
    // the plan filter changes — draw with a dead material and show nothing.
    const mesh = new Mesh(
      new PlaneGeometry(spanX, spanY),
      new MeshBasicMaterial({
        color,
        // Marked transparent even at full opacity, and never depth-tested.
        //
        // three.js keeps two render lists and always draws the opaque one
        // first, then the transparent one; `renderOrder` only sorts *within* a
        // list. An opaque border was therefore drawn before every translucent
        // room fill on the page, and each fill that overlapped it — a storey
        // covers all its rooms — was then painted on top. That is what made the
        // line look washed out and nearly the colour of the fill.
        //
        // Setting `transparent` puts the border in the same list as the fills,
        // where its higher `renderOrder` finally means "after". Opacity stays
        // at 1, so nothing shows through it.
        //
        // A page is coplanar — sheet, drawing and every projected room share
        // one plane — so the depth test could only decide by rounding error.
        transparent: true,
        opacity: 1,
        depthTest: false,
        depthWrite: false,
        side: 2,
      }),
    );
    mesh.position.set(x + spanX / 2, y + spanY / 2, z);
    // Read by the caller that assigns page layers, so a border is lifted above
    // every fill rather than staying level with the one it encloses.
    mesh.userData.footprintBorder = true;
    group.add(mesh);
  };
  // The horizontal sides run the full width plus half a stroke at each end, so
  // the four meet in filled corners instead of leaving notches; the vertical
  // sides then only span what is left between them.
  quad(minX - half, maxY - half, width + stroke, stroke); // top
  quad(minX - half, minY - half, width + stroke, stroke); // bottom
  quad(minX - half, minY + half, stroke, height - stroke); // left
  quad(maxX - half, minY + half, stroke, height - stroke); // right
  group.applyMatrix4(new Matrix4().fromArray(worldMatrix));
  return group;
}
