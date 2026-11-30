/** A page that a panel can show in an `<img>`. */
export interface PageImage {
  url: string;
  mediaType?: string;
  /**
   * Draws the page as an image URL. An `<img>` does not show a PDF, so a PDF
   * page has a preview. A raster image has none: the browser decodes it.
   */
  preview?: () => Promise<string>;
}
