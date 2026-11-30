import type { PageImage } from "../domain/pageImage.js";
import { missingFileText, placeholderImageUrl } from "../lib/placeholder.js";

export type { PageImage } from "../domain/pageImage.js";

/**
 * Shows an image file in an `<img>`. If the file cannot be loaded, for example
 * because the repository does not have it, the image shows a placeholder with
 * the name of the file.
 */
export function showImageFile(image: HTMLImageElement, url: string): void {
  const placeholder = placeholderImageUrl(missingFileText(url));
  const onError = (): void => {
    image.removeEventListener("error", onError);
    image.src = placeholder;
  };
  image.addEventListener("error", onError);
  image.src = url;
}

/**
 * Shows a page in an `<img>`.
 *
 * The browser decodes a raster image itself. A PDF page shows its preview.
 * If the file or the preview fails, the image shows a placeholder.
 */
export function showPageImage(image: HTMLImageElement, page: PageImage): void {
  if (!page.preview) {
    showImageFile(image, page.url);
    return;
  }
  page.preview().then(
    (previewUrl) => {
      image.src = previewUrl;
    },
    (error: unknown) => {
      console.warn(`The PDF ${page.url} could not be shown:`, error);
      image.src = placeholderImageUrl(missingFileText(page.url));
    },
  );
}
