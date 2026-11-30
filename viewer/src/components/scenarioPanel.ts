import { codeBlock } from "./codeView.js";
import type { DemoScenario } from "../domain/scenarioCatalog.js";
import { showPageImage, type PageImage } from "./pageImage.js";
import { make } from "../lib/dom.js";

/** A result as the panel draws it. The viewer resolves labels and images. */
export interface ScenarioResultView {
  entityId: string;
  label: string;
  image?: PageImage;
  /** For example `1.73 m`, or the title of a BCF topic. */
  detail?: string;
}

export interface ScenarioPanelState {
  scenarios: readonly DemoScenario[];
  /** The project that the gateway serves, for the empty text. */
  project?: string;
  activeId?: string;
  status?: "running" | "done" | "error";
  message?: string;
  results?: readonly ScenarioResultView[];
  notes?: readonly string[];
  selectedEntityId?: string;
}

export interface ScenarioPanelHandlers {
  run: (scenario: DemoScenario) => void;
  reset: () => void;
  select: (entityId: string) => void;
  hover: (entityId: string | undefined) => void;
}

/**
 * Draws the Scenarios tab: one card per scenario, grouped by capability.
 * The active card opens and shows the explanation, the results, and the
 * query. The panel only draws; the viewer runs the scenario.
 */
export function renderScenarioPanel(
  container: HTMLElement,
  state: ScenarioPanelState,
  handlers: ScenarioPanelHandlers,
): void {
  const children: HTMLElement[] = [];
  const intro = make(
    "p",
    "scenario-intro",
    "Each scenario shows one capability of the demonstrator in the scene.",
  );
  children.push(intro);

  if (state.scenarios.length === 0) {
    children.push(
      make(
        "p",
        "scenario-empty",
        state.project
          ? `There are no scenarios for the project ${state.project}.`
          : "There are no scenarios for this dataset.",
      ),
    );
    container.replaceChildren(...children);
    return;
  }

  const capabilities = [
    ...new Set(state.scenarios.map((scenario) => scenario.capability)),
  ];
  for (const capability of capabilities) {
    const section = make("section", "scenario-group");
    section.append(make("h3", "scenario-group-title", capability));
    for (const scenario of state.scenarios.filter(
      (candidate) => candidate.capability === capability,
    )) {
      section.append(scenarioCard(scenario, state, handlers));
    }
    children.push(section);
  }
  container.replaceChildren(...children);
}

function scenarioCard(
  scenario: DemoScenario,
  state: ScenarioPanelState,
  handlers: ScenarioPanelHandlers,
): HTMLElement {
  const active = state.activeId === scenario.id;
  const card = make("article", "scenario-card");
  card.classList.toggle("active", active);

  const button = make("button", "scenario-run");
  button.type = "button";
  button.setAttribute("aria-expanded", String(active));
  button.append(
    make("span", "scenario-title", scenario.title),
    make("span", "scenario-question", scenario.question),
  );
  button.addEventListener("click", () => handlers.run(scenario));
  card.append(button);
  if (!active) return card;

  const body = make("div", "scenario-body");
  if (state.status === "running") {
    body.append(make("p", "scenario-status", "Running…"));
  } else if (state.status === "error") {
    body.append(
      make("p", "scenario-status error", state.message ?? "The run failed."),
    );
  }
  body.append(make("p", "scenario-description", scenario.description));

  if (state.status === "done" && state.results) {
    body.append(resultList(state, handlers));
  }
  for (const note of state.notes ?? []) {
    body.append(make("p", "scenario-note", note));
  }

  const actions = make("div", "scenario-actions");
  if (scenario.query) {
    const details = make("details", "scenario-query");
    details.append(
      make("summary", undefined, `Query: ${scenario.query.fileName}`),
      codeBlock(scenario.query.text.trim(), "turtle", "scenario-code"),
    );
    body.append(details);
  }
  const reset = make("button", "scenario-reset", "Reset the scene");
  reset.type = "button";
  reset.addEventListener("click", () => handlers.reset());
  actions.append(reset);
  body.append(actions);
  card.append(body);
  return card;
}

function resultList(
  state: ScenarioPanelState,
  handlers: ScenarioPanelHandlers,
): HTMLElement {
  const results = state.results ?? [];
  const wrapper = make("div", "scenario-results");
  wrapper.append(
    make(
      "p",
      "scenario-count",
      results.length === 0
        ? "Nothing matched."
        : `${results.length} ${results.length === 1 ? "result" : "results"}`,
    ),
  );
  const list = make("ul", "scenario-result-list");
  for (const result of results) {
    const item = make("li");
    const button = make("button", "scenario-result");
    button.type = "button";
    button.classList.toggle(
      "selected",
      state.selectedEntityId === result.entityId,
    );
    if (result.image) {
      const image = make("img", "scenario-thumb");
      showPageImage(image, result.image);
      image.alt = "";
      image.loading = "lazy";
      image.decoding = "async";
      button.append(image);
    }
    const text = make("span", "scenario-result-text");
    text.append(make("span", "scenario-result-label", result.label));
    if (result.detail) {
      text.append(make("span", "scenario-result-detail", result.detail));
    }
    button.append(text);
    button.addEventListener("pointerenter", () =>
      handlers.hover(result.entityId),
    );
    button.addEventListener("pointerleave", () => handlers.hover(undefined));
    button.addEventListener("click", () => handlers.select(result.entityId));
    item.append(button);
    list.append(item);
  }
  wrapper.append(list);
  return wrapper;
}
