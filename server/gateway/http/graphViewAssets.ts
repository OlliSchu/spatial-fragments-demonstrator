import { readFile } from "node:fs/promises";

/** Reads the client script. It is plain JavaScript, so it ships unchanged. */
export function graphViewScript(): Promise<string> {
  return readFile(new URL("./assets/graphView.js", import.meta.url), "utf8");
}

/** Reads the force layout of the client. It ships unchanged as well. */
export function graphViewLayoutScript(): Promise<string> {
  return readFile(new URL("./assets/forceLayout.js", import.meta.url), "utf8");
}

/** Reads the drawing of the client. It ships unchanged as well. */
export function graphViewRenderScript(): Promise<string> {
  return readFile(new URL("./assets/graphRender.js", import.meta.url), "utf8");
}
