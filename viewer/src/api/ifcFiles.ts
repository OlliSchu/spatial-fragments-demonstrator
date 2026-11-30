/** Reads the IFC models that the graph gateway serves. */
import {
  readReferenceView,
  type ReferenceViewMesh,
} from "../domain/ifc/index.js";

/**
 * The parsed models, by URL. A model is read once per page: switching
 * contexts or moving through the history draws it again from these arrays.
 * The promise is cached, so two occurrences of one model share one request.
 */
const parsed = new Map<string, Promise<ReferenceViewMesh>>();

export function loadIfcModel(url: string): Promise<ReferenceViewMesh> {
  let model = parsed.get(url);
  if (!model) {
    model = fetch(url)
      .then((response) => {
        if (!response.ok) {
          throw new Error(`The IFC file answered ${response.status}: ${url}`);
        }
        return response.text();
      })
      .then((text) => {
        const model = readReferenceView(text);
        // A file that is not Reference View still shows what can be read.
        // The console says what is missing, so a gap is not mistaken for the
        // building.
        const skipped = Object.entries(model.skipped);
        if (skipped.length) {
          console.warn(
            `The IFC file ${url} has geometry that the Reference View reader does not draw:`,
            Object.fromEntries(skipped),
          );
        }
        return model;
      });
    // A failed request is not remembered, so a reload of the page can retry.
    model.catch(() => parsed.delete(url));
    parsed.set(url, model);
  }
  return model;
}
