import {
  CanvasTexture,
  ClampToEdgeWrapping,
  SRGBColorSpace,
  Texture,
} from "three";

import { isPdfMediaType } from "../domain/pageMedia.js";

/** Loads a raster image as a texture; `TextureLoader` in the browser. */
export interface ImageTextureLoader {
  loadAsync(url: string): Promise<Texture>;
}

/** Draws page 1 of a PDF into a canvas; `renderPdfPage` in the browser. */
export type PdfPageRasterizer = (
  url: string,
  longEdge: number,
) => Promise<HTMLCanvasElement>;

export interface TextureCacheOptions {
  rasterizePdf: PdfPageRasterizer;
  /**
   * The longer edge of a rasterized PDF page, in pixels. The caller limits it
   * to the largest texture that the GPU accepts.
   */
  pdfLongEdge: number;
}

/**
 * Loads each page once and hands out clones.
 *
 * A page is a raster image or a one-page PDF. The media type from the graph
 * selects the decoder, because a URL from the gateway does not need to carry a
 * file extension.
 */
export class TextureCache {
  private readonly loaded = new Map<string, Texture>();
  private readonly pending = new Map<string, Promise<Texture>>();

  constructor(
    private readonly loader: ImageTextureLoader,
    private readonly options: TextureCacheOptions,
  ) {}

  async acquire(url: string, mediaType?: string): Promise<Texture> {
    const pdf = isPdfMediaType(mediaType);
    // The same URL decoded two ways gives two different textures.
    const key = `${pdf ? "pdf" : "image"} ${url}`;
    const cached = this.loaded.get(key);
    if (cached) return cached.clone();

    const pending = this.pending.get(key);
    if (pending) return (await pending).clone();

    const loadPromise = (
      pdf ? this.loadPdf(url) : this.loader.loadAsync(url)
    ).then(
      (texture) => {
        texture.colorSpace = SRGBColorSpace;
        texture.wrapS = ClampToEdgeWrapping;
        texture.wrapT = ClampToEdgeWrapping;
        this.loaded.set(key, texture);
        this.pending.delete(key);
        return texture;
      },
      (error) => {
        this.pending.delete(key);
        throw error;
      },
    );
    this.pending.set(key, loadPromise);
    return (await loadPromise).clone();
  }

  private async loadPdf(url: string): Promise<Texture> {
    const canvas = await this.options.rasterizePdf(
      url,
      this.options.pdfLongEdge,
    );
    // A canvas texture has the same orientation as a loaded image, so the
    // crop of a region is the same for both.
    return new CanvasTexture(canvas);
  }

  dispose(): void {
    this.pending.clear();
    for (const texture of this.loaded.values()) texture.dispose();
    this.loaded.clear();
  }
}
