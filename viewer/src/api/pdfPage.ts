/**
 * Rasterizes the first page of a PDF into a canvas.
 *
 * A plan sheet in the graph can be a one-page PDF. The scene shows a page as a
 * texture, so the page is drawn into a canvas at a stated size. The bounding
 * box of the document space states the page in its own units, and a crop is a
 * fraction of that box. The size of the raster therefore changes only the
 * sharpness, never which part of the page a region shows.
 *
 * pdf.js is large. It is imported when the first PDF is requested, so a
 * dataset without PDFs does not download it.
 */

type PdfJs = typeof import("pdfjs-dist");

let pdfJs: Promise<PdfJs> | undefined;

function loadPdfJs(): Promise<PdfJs> {
  pdfJs ??= Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]).then(([library, worker]) => {
    library.GlobalWorkerOptions.workerSrc = worker.default;
    return library;
  });
  // A failed import must not stay cached, or every later page fails too.
  pdfJs.catch(() => {
    pdfJs = undefined;
  });
  return pdfJs;
}

/**
 * Draws page 1 of the PDF at `url` so that its longer edge is `longEdge`
 * pixels. The page keeps its own aspect ratio and rotation. The background is
 * white, as on paper, because a texture with transparent paper shows the
 * scene through the plan.
 */
export async function renderPdfPage(
  url: string,
  longEdge: number,
): Promise<HTMLCanvasElement> {
  const library = await loadPdfJs();
  const loading = library.getDocument({ url });
  try {
    const document = await loading.promise;
    const page = await document.getPage(1);
    const unscaled = page.getViewport({ scale: 1 });
    const scale = longEdge / Math.max(unscaled.width, unscaled.height);
    const viewport = page.getViewport({ scale });
    const canvas = globalThis.document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    await page.render({ canvas, viewport, background: "#ffffff" }).promise;
    return canvas;
  } finally {
    // Ends the worker task and frees the parsed document.
    await loading.destroy();
  }
}

const previews = new Map<string, Promise<string>>();

/**
 * Draws page 1 of the PDF at `url` as a PNG, for an `<img>` preview.
 *
 * The inspector is built again for each selection. The preview of a URL is
 * drawn once and kept for the page session, so a second selection of the same
 * sheet does not parse the PDF again.
 */
export function pdfPagePreviewUrl(
  url: string,
  longEdge: number,
): Promise<string> {
  const key = `${longEdge} ${url}`;
  let preview = previews.get(key);
  if (!preview) {
    preview = renderPdfPage(url, longEdge).then(async (canvas) => {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/png"),
      );
      if (!blob) {
        throw new Error(`The first page of ${url} could not be encoded.`);
      }
      return URL.createObjectURL(blob);
    });
    previews.set(key, preview);
    preview.catch(() => previews.delete(key));
  }
  return preview;
}
