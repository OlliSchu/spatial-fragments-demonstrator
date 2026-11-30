/**
 * The styles of the HTML pages of the gateway. Each page has a CSS file in
 * `styles/`. The color tokens come first, so a page can use their variables.
 */
import { readFileSync } from "node:fs";

import { themeCss } from "#shared/tokens/index.js";

export type PageStyleName =
  "graph-view" | "landing" | "profile" | "profile-index" | "resource";

/** The color tokens and the CSS of one page, for a `<style>` element. */
export function pageStyle(name: PageStyleName): string {
  const css = readFileSync(
    new URL(`./styles/${name}.css`, import.meta.url),
    "utf8",
  );
  return `\n${themeCss()}\n${css}`;
}
