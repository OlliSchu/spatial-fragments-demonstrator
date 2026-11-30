/** The colors, layers, and entity type sets that the viewport draws with. */
import { colors } from "#shared/tokens/index.js";
import { SPOT } from "../domain/vocabulary.js";

export const VOLUME_TYPES = new Set([
  `${SPOT}VolumeSpace`,
  `${SPOT}AssetSpace`,
]);

export const AREA_TYPES = new Set([
  `${SPOT}HorizontalAreaSpace`,
  `${SPOT}VerticalAreaSpace`,
]);

/**
 * What is drawn over what on a page.
 *
 * Everything a document context puts on screen is coplanar — the sheets, the
 * printed drawing, and every room projected onto it share the plane of the
 * page — and the projections disable the depth test outright. Draw order is
 * therefore the only thing separating them, so it is stated here once instead
 * of being spread over the three places that build the scene.
 *
 * The order is the reading order of a drawing: the page underneath, then the
 * sheet that frames it, then the spaces the sheet shows. Left implicit, the
 * sheets sorted against the page image by depth and landed on top of the rooms
 * they contain, covering them with the sheet fill.
 */
export const PAGE_LAYER = {
  /** The document space itself: the frame of the whole view. */
  documentSpace: 2,
  /** The scanned or rendered drawing. */
  planImage: 4,
  /** The immediate children of the document: the sheets carrying the plans. */
  sheet: 6,
  /** A storey or a building projected onto a sheet: it contains the rest. */
  projectedContainer: 9,
  /** A room or a component projected onto a sheet. */
  projectedSpace: 10,
  /**
   * The border around a projected footprint. Above every fill, so a storey
   * cannot paint over the edge that separates the rooms inside it.
   */
  projectedBorder: 11,
} as const;

/**
 * The colour of a selection, everywhere one is drawn.
 *
 * The palette's special-case yellow. Only the observation role uses it too,
 * and that role draws a faint fill, not an outline.
 */
export const SELECTION_COLOR = colors.accent.yellow.strong;

/**
 * The colour of query results when other resources of the same kind stay on
 * screen beside them, as in the evaluation mode.
 *
 * The selection yellow is also the colour of an observation marker, so a
 * yellow halo behind a yellow picture reads only as a slightly larger dot. Next
 * to pictures that the query did not find, the results need a colour that no
 * marker has.
 */
export const RESULT_HIGHLIGHT_COLOR = colors.accent.blue.strong;

/**
 * Drawn under a selection outline on a plan sheet.
 *
 * On a page the selected extent lands on a projected room, which is filled with
 * its role colour to compete with the printed drawing behind it. Yellow on that
 * lit green field is close enough in lightness to disappear. A dark casing
 * drawn just beneath the outline gives it an edge to read against whatever it
 * happens to cover — the drawing, the fill, or both.
 */
export const SELECTION_CASING_COLOR = colors.ink;

/**
 * The colour of the candidate the pointer is on, before it is selected.
 *
 * Paler and bluer than the selection, so a hover reads as "this is what a
 * click would take" rather than as a second selection. It is never the only
 * signal: the hover also fills the body and shows a tooltip naming what it is,
 * because colour alone cannot carry the difference (§2).
 */
export const HOVER_COLOR = colors.accent.blue.soft;

/**
 * The colour of query scenery: origins, buffers and generated regions.
 *
 * Deliberately outside the role palette and away from the selection yellow, so
 * preview geometry cannot be mistaken for something the graph asserts (§7).
 *
 * The palette's neutral, darkened to read as text. Query scenery is drawn over
 * the page background *and* over the white page of a document context, so it
 * must stay visible on both.
 */
export const PREVIEW_COLOR = colors.accent.neutral.text;
