/** The paths that the gateway serves outside the identifiers of a dataset. */

/** The `format` value that asks for the bytes rather than the description. */
export const BLOB_FORMAT = "blob";

/** The mount serving authored files that datasets reference. */
export const ASSETS_PATH = "/assets";

/** The mount serving content-addressed files that the write path mints. */
export const BLOBS_PATH = "/blobs";

/**
 * The paths of the graph view. They sit outside the identifier space of the
 * dataset, which mints its identifiers below `scene/` and `id/`.
 */
export const GRAPH_VIEW_PATH = "/graph-view";
export const GRAPH_VIEW_DATA_PATH = "/graph-view/data";
export const GRAPH_VIEW_SCRIPT_PATH = "/graph-view/graph-view.js";
/** The force layout. The client script imports it by its relative path. */
export const GRAPH_VIEW_LAYOUT_PATH = "/graph-view/force-layout.js";
/** The drawing of the graph. The client script imports it by its relative path. */
export const GRAPH_VIEW_RENDER_PATH = "/graph-view/graph-render.js";

/**
 * The same two paths, relative to the page. A proxy that mounts the gateway
 * below a prefix keeps working, because the browser resolves them against the
 * address of the page.
 */
export const GRAPH_VIEW_DATA_HREF = "graph-view/data";
export const GRAPH_VIEW_SCRIPT_HREF = "graph-view/graph-view.js";

/**
 * The link that opens the graph view with one identifier selected and
 * highlighted. The view shows the whole graph and centers on it.
 */
export function graphViewHref(iri: string): string {
  return `${GRAPH_VIEW_PATH}?select=${encodeURIComponent(iri)}`;
}
