const root = document.querySelector<HTMLDivElement>("#app");

if (!root) throw new Error("The application root is missing.");

/**
 * The icons for the controls that sit over a sheet.
 *
 * Inline SVG rather than an icon font or image: they inherit `currentColor`,
 * so one rule for the enabled, hover and disabled states colours the glyph
 * with the button, and nothing has to load before the control is readable.
 * Every control that uses one states its meaning in `aria-label` and `title`,
 * because the glyph alone is not a name.
 */
export const ICON_LAYERS = `<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M8 1.6 14.6 5 8 8.4 1.4 5 8 1.6Z"/><path d="m2.6 7.6-1.2.6L8 11.6l6.6-3.4-1.2-.6L8 10.3 2.6 7.6Z"/><path d="m2.6 10.6-1.2.6L8 14.6l6.6-3.4-1.2-.6L8 13.3l-5.4-2.7Z"/></svg>`;

/**
 * An eye: the sheet's page, or an outliner row, is on screen, and clicking
 * hides it.
 */
export const ICON_PAGE_SHOWN = `<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M8 3C4.4 3 1.6 6.2 1 8c.6 1.8 3.4 5 7 5s6.4-3.2 7-5c-.6-1.8-3.4-5-7-5Zm0 8.2A3.2 3.2 0 1 1 8 4.8a3.2 3.2 0 0 1 0 6.4Z"/><circle cx="8" cy="8" r="1.7"/></svg>`;

/** The same eye, struck through: it is hidden, and clicking shows it. */
export const ICON_PAGE_HIDDEN = `<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M8 3c-.9 0-1.7.2-2.4.5l1.3 1.3A3.2 3.2 0 0 1 11 8.9l2.2 2.2c1-.9 1.6-2 1.8-2.6-.6-1.8-3.4-5-7-5Z"/><path d="M2.5 4.2 4 5.7C2.5 6.8 1.4 8.3 1 9c.6 1.8 3.4 5 7 5 1.3 0 2.4-.4 3.4-.9l1.9 1.9 1.1-1.1L3.6 3.1 2.5 4.2Zm3.1 3.1 3.4 3.4a3.2 3.2 0 0 1-3.4-3.4Z"/></svg>`;

/** An axis through a cube, for the menu of scene guides. */
const ICON_GUIDES = `<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M7 1h2v8.3l2.6 2.6 1.4-1.4.7 4.5-4.5-.7 1.4-1.4L8 11.1l-2.6 2.6 1.4 1.4-4.5.7.7-4.5 1.4 1.4L7 9.3V1Z"/></svg>`;

/** A chevron that points left. The button for the right panel mirrors it. */
const ICON_CHEVRON = `<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M10.6 2.6 5.2 8l5.4 5.4 1.2-1.2L7.6 8l4.2-4.2-1.2-1.2Z"/></svg>`;

root.innerHTML = `
  <header class="topbar">
    <div class="brand"><span class="brand-mark">S</span><strong>Demonstrator</strong></div>
    <label>Project or Asset <select id="group-select"></select></label>
    <label>Context <select id="context-select"></select></label>
    <div id="mode-switch" class="mode-switch" role="group" aria-label="Viewer mode"><button id="mode-bcf" type="button" aria-pressed="true">Asset View</button><button id="mode-provenance" type="button" aria-pressed="false">Provenance</button><button id="mode-evaluation" type="button" aria-pressed="false" title="Run the evaluation queries E1 to E3">Evaluation</button></div>
    <span id="unit" class="unit"></span><span id="status" class="status">Loading dataset…</span>
    <button id="reload" type="button" title="Reload the dataset from the Graph Gateway">Reload</button>
  </header>
  <dialog id="modal" class="modal"><div id="modal-body"></div></dialog>
  <main id="workspace" class="workspace">
    <aside id="outliner-panel" class="panel outliner-panel"><div class="panel-tabs" role="tablist" aria-label="Left panel"><button id="tab-scenarios" type="button" role="tab" aria-controls="scenarios" aria-selected="true">Scenarios</button><button id="tab-scene" type="button" role="tab" aria-controls="outliner" aria-selected="false">Scene</button></div><div id="scenarios" class="scenario-panel" role="tabpanel" aria-labelledby="tab-scenarios"></div><div id="outliner" role="tabpanel" aria-labelledby="tab-scene" hidden></div></aside>
    <section id="viewport" class="viewport"><button id="outliner-toggle" class="aside-tab aside-tab-left" type="button" aria-controls="outliner-panel" aria-expanded="true" title="Hide the scene panel" aria-label="Hide the scene panel">${ICON_CHEVRON}</button><button id="inspector-toggle" class="aside-tab aside-tab-right" type="button" aria-controls="right-column" aria-expanded="true" title="Hide the inspector panel" aria-label="Hide the inspector panel">${ICON_CHEVRON}</button><div id="warning" class="warning" hidden></div><section id="provenance-timeline" class="provenance-timeline" aria-label="Provenance timeline" hidden></section><div class="sheet-tools"><details id="view-options" class="plan-filter"><summary id="view-options-summary" class="sheet-tool" aria-label="Show in the scene" title="Show in the scene">${ICON_GUIDES}</summary><div id="view-options-list" class="plan-filter-options"></div></details><button id="context-plan" class="sheet-tool" type="button" hidden></button><details id="plan-filter" class="plan-filter" hidden><summary id="plan-filter-summary" class="sheet-tool" aria-label="Show on plan" title="Show on plan">${ICON_LAYERS}</summary><div id="plan-filter-options" class="plan-filter-options"></div></details></div><div id="fps-crosshair" class="fps-crosshair" hidden aria-hidden="true"></div><div id="fps-overlay" class="fps-overlay" hidden></div><button id="fps-enter" class="sheet-tool fps-enter" type="button" aria-label="Walk through the model" title="Walk through the model" hidden>FPS</button><div id="query-pill" class="query-pill" role="status" hidden></div><div id="hover-tip" class="hover-tip" hidden></div><div id="viewer-menu" class="viewer-menu" hidden></div></section>
    <aside id="right-column" class="right-column">
      <section class="panel inspector"><h2>Inspector</h2><div id="inspector" class="empty">Select an occurrence.</div></section>
      <section id="bcf-panel" class="panel bcf-panel"><div class="panel-heading"><h2 id="mode-panel-title">BCF</h2><button id="reset-view">Reset view</button></div><div id="bcf"></div></section>
    </aside>
  </main>`;

export const element = <T extends HTMLElement>(selector: string): T => {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`UI element ${selector} is missing.`);
  return found;
};

export const groupSelect = element<HTMLSelectElement>("#group-select");

export const contextSelect = element<HTMLSelectElement>("#context-select");

export const status = element<HTMLSpanElement>("#status");

export const unit = element<HTMLSpanElement>("#unit");

export const warning = element<HTMLDivElement>("#warning");

export const outliner = element<HTMLDivElement>("#outliner");

export const scenarioPanel = element<HTMLDivElement>("#scenarios");

export const scenarioTab = element<HTMLButtonElement>("#tab-scenarios");

export const sceneTab = element<HTMLButtonElement>("#tab-scene");

export const inspector = element<HTMLDivElement>("#inspector");

export const bcfPanel = element<HTMLDivElement>("#bcf");

export const workspace = element<HTMLElement>("#workspace");

export const viewOptionsList = element<HTMLDivElement>("#view-options-list");

export const outlinerToggle = element<HTMLButtonElement>("#outliner-toggle");

export const inspectorToggle = element<HTMLButtonElement>("#inspector-toggle");

export const bcfPanelSection = element<HTMLElement>("#bcf-panel");

export const provenanceTimeline = element<HTMLElement>("#provenance-timeline");

export const modal = element<HTMLDialogElement>("#modal");

export const modalBody = element<HTMLDivElement>("#modal-body");

export const reloadButton = element<HTMLButtonElement>("#reload");

export const modeBcfButton = element<HTMLButtonElement>("#mode-bcf");

export const modeProvenanceButton =
  element<HTMLButtonElement>("#mode-provenance");

export const modeEvaluationButton =
  element<HTMLButtonElement>("#mode-evaluation");

export const modePanelTitle = element<HTMLHeadingElement>("#mode-panel-title");

export const modeSwitch = element<HTMLDivElement>("#mode-switch");

export const resetViewButton = element<HTMLButtonElement>("#reset-view");

export const contextPlanButton = element<HTMLButtonElement>("#context-plan");

export const planFilter = element<HTMLDetailsElement>("#plan-filter");

export const planFilterSummary = element<HTMLElement>("#plan-filter-summary");

export const planFilterOptions = element<HTMLDivElement>(
  "#plan-filter-options",
);

export const queryPill = element<HTMLDivElement>("#query-pill");

export const fpsCrosshair = element<HTMLDivElement>("#fps-crosshair");

export const fpsOverlay = element<HTMLDivElement>("#fps-overlay");

export const fpsEnterButton = element<HTMLButtonElement>("#fps-enter");

export const hoverTip = element<HTMLDivElement>("#hover-tip");

export const viewerMenu = element<HTMLDivElement>("#viewer-menu");
