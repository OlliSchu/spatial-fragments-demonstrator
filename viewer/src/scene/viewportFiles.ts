import type { ReferenceViewMesh } from "../domain/ifc/index.js";

import type { ImageTextureLoader } from "./textureCache.js";

/**
 * The files that the viewport draws: textures, PDF pages, and IFC models.
 * The viewport sends no request itself. The page gives it these loaders.
 */
export interface ViewportFiles {
  /** The URL of a file that the graph references, if the gateway serves it. */
  resolveUrl(reference: string): string | undefined;
  textureLoader: ImageTextureLoader;
  /** Draws page 1 of a PDF into a canvas. */
  rasterizePdf(url: string, longEdge: number): Promise<HTMLCanvasElement>;
  loadModel(url: string): Promise<ReferenceViewMesh>;
}
