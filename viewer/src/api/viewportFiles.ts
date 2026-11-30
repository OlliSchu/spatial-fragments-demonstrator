/** The loaders of the files that the viewport draws. */
import { TextureLoader } from "three";

import { resolveGraphFileUrl } from "./endpoints.js";
import { loadIfcModel } from "./ifcFiles.js";
import { renderPdfPage } from "./pdfPage.js";

export function createViewportFiles() {
  const textureLoader = new TextureLoader();
  textureLoader.setCrossOrigin("anonymous");
  return {
    resolveUrl: resolveGraphFileUrl,
    textureLoader,
    rasterizePdf: renderPdfPage,
    loadModel: loadIfcModel,
  };
}
