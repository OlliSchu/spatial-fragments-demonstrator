/** The pages of files from the graph, as panels show them. */
import { isPageMediaType } from "@spot-demonstrator/spatial-core";

import { isPdfMediaType } from "../domain/pageMedia.js";
import type { PageImage } from "../domain/pageImage.js";
import { pdfPagePreviewUrl } from "./pdfPage.js";

/** The longer edge of a PDF preview in a panel, in pixels. */
const PREVIEW_LONG_EDGE = 1024;

/** The page of a file from the graph, if a panel can show it. */
export function pageImage(
  url: string | undefined,
  mediaType: string | undefined,
): PageImage | undefined {
  if (!url || !isPageMediaType(mediaType)) return undefined;
  return {
    url,
    ...(mediaType ? { mediaType } : {}),
    ...(isPdfMediaType(mediaType)
      ? { preview: () => pdfPagePreviewUrl(url, PREVIEW_LONG_EDGE) }
      : {}),
  };
}
