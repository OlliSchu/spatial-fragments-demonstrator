import { pageStyle } from "./pageStyle.js";

export interface RenderGraphViewOptions {
  datasetId: string;
  /** The path of the JSON that the page loads. */
  dataPath: string;
  /** The path of the client script. */
  scriptPath: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const STYLE = pageStyle("graph-view");

/**
 * Renders the graph view.
 *
 * Every URL in the page is relative. The spatial viewer reaches the gateway
 * through a path prefix (`/graph/graph-view`), and a relative URL resolves
 * against that prefix, while an absolute path would leave it. The page is a shell: the client script loads the
 * node-link JSON and draws it, because a layout needs the size of the screen.
 */
export function renderGraphViewHtml(options: RenderGraphViewOptions): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Graph view</title>
<link rel="alternate" type="application/json" href="${escapeHtml(options.dataPath)}">
<style>${STYLE}</style>
</head>
<body>
<header class="site">
  <h1>Graph view</h1>
  <div class="facts">
    <span>Dataset <strong>${escapeHtml(options.datasetId)}</strong></span>
    <span>Nodes <strong data-count="nodes">…</strong></span>
    <span>Links <strong data-count="links">…</strong></span>
  </div>
  <nav class="formats">
    <a href="./">Gateway</a>
    <a href="profiles">Profiles</a>
    <a href="${escapeHtml(options.dataPath)}">This graph as JSON</a>
  </nav>
</header>
<div class="layout">
  <div class="stage">
    <div class="toolbar">
      <div class="search">
        <input type="search" placeholder="Find a resource…" aria-label="Find a resource" autocomplete="off" spellcheck="false">
        <ul role="listbox"></ul>
      </div>
      <div class="focus-bar" hidden>
        <span>Around <strong></strong></span>
        <select aria-label="Steps from the focus">
          <option value="1">1 step</option>
          <option value="2" selected>2 steps</option>
          <option value="3">3 steps</option>
        </select>
        <button type="button" data-action="unfocus">Whole graph</button>
      </div>
      <div class="group-bar" hidden></div>
      <button type="button" data-action="provenance" aria-pressed="false" title="Show the reifiers, their activities, and former versions of statements">Provenance</button>
      <button type="button" data-action="fit">Fit</button>
    </div>
    <canvas class="graph" tabindex="0" role="img" aria-label="Node-link diagram of the dataset. Use the arrow keys to step through the resources."></canvas>
    <div class="legend" aria-label="Groups"></div>
    <div class="status">Loading the graph…</div>
  </div>
  <aside class="details" aria-live="polite">
    <h3>Explore the dataset</h3>
    <p class="hint">Each circle is a resource. Each line is a statement that
    links two resources. The color shows the vocabulary of the type.</p>
    <ul class="hint">
      <li>Click a circle to read its statements.</li>
      <li>Double-click a circle to show only its neighborhood.</li>
      <li>Drag to move, scroll to zoom.</li>
      <li>Click a legend entry to show only that group. Click it again to
      show all. Shift-click to add or remove one group.</li>
      <li>A number on a circle counts the recorded changes. Click
      <strong>Provenance</strong> to show them on the canvas.</li>
      <li>Press <kbd>/</kbd> to search and <kbd>Esc</kbd> to clear.</li>
      <li>On the canvas, press the arrow keys to select the next resource.
      Press <kbd>Enter</kbd> to show its neighborhood.</li>
    </ul>
  </aside>
</div>
<script type="module" src="${escapeHtml(options.scriptPath)}"></script>
</body>
</html>`;
}
