/**
 * The aside of the evaluation mode: the scenario, its SPARQL query, and the
 * result table.
 *
 * The panel edits and shows. It never sends a query and never changes the
 * scene: the caller runs the query, and the panel reports hover and click on
 * a result row back to the caller. When the space of a row has an image, for
 * example a picture, a click also shows that image, so the user can examine
 * what the query found.
 */
import { timeOf, withTime } from "#shared/evaluation/index.js";

import type {
  EvaluationQuery,
  EvaluationScenario,
} from "../../domain/scenarioManifest.js";
import { make } from "../../lib/dom.js";
import { SparqlEditor } from "../sparql-editor/index.js";
import { createPicturePreview } from "./picturePreview.js";
import {
  excludedSection,
  resultSummary,
  resultTable,
  type ResultRowActions,
} from "./resultTable.js";
import type {
  EvaluationPanelHandle,
  EvaluationPanelOptions,
  EvaluationWorkflow,
  TimeStep,
} from "./types.js";

export type * from "./types.js";

const CUSTOM_ID = "custom";

function toolButton(
  text: string,
  className: string | undefined,
  title: string,
) {
  const button = make("button", className, text);
  button.type = "button";
  button.title = title;
  return button;
}

/** E2: the slider sets `?t` of the query to the time of a step. */
function createTimeBar() {
  const bar = make("div", "evaluation-time");
  const label = make("label", undefined, "Time ?t");
  const slider = make("input");
  slider.type = "range";
  slider.min = "0";
  slider.step = "1";
  label.append(slider);
  const output = make("output", "evaluation-time-step");
  bar.append(label, output);
  bar.hidden = true;
  return { bar, slider, output };
}

/** The position of the step that `?t` of a query names. */
function stepIndexAt(steps: readonly TimeStep[], query: string): number {
  const time = timeOf(query);
  const at = time ? Date.parse(time) : Number.NaN;
  if (Number.isNaN(at) || at < Date.parse(steps[0]!.timestamp)) return 0;
  let index = steps.length - 1;
  for (const [position, step] of steps.entries()) {
    if (Date.parse(step.timestamp) <= at) index = position;
  }
  return index;
}

function createParts() {
  const element = make("aside", "panel evaluation-panel");
  element.id = "evaluation-panel";
  element.setAttribute("aria-label", "Evaluation");
  const scenarioBar = make("div", "evaluation-scenarios");
  scenarioBar.setAttribute("role", "tablist");
  scenarioBar.setAttribute("aria-label", "Scenario");
  const heading = make("div", "evaluation-heading");
  const title = make("h2");
  const project = make("span", "evaluation-project");
  heading.append(title, project);
  const description = make("p", "evaluation-description");
  const variantBar = make("div", "evaluation-variants");
  variantBar.setAttribute("role", "group");
  variantBar.setAttribute("aria-label", "Query");
  const editorHost = make("div", "evaluation-editor");
  const toolbar = make("div", "evaluation-toolbar");
  const runButton = toolButton(
    "Run query",
    "evaluation-run",
    "Run the query (⌘ / Ctrl + Enter)",
  );
  const resetButton = toolButton(
    "Reset",
    undefined,
    "Restore the query from the repository",
  );
  const status = make("span", "evaluation-status");
  status.setAttribute("role", "status");
  toolbar.append(runButton, resetButton, status);
  const time = createTimeBar();
  const picture = createPicturePreview();
  const results = make("section", "evaluation-results");
  results.setAttribute("aria-label", "Results");
  const workflowHost = make("div", "evaluation-workflow");
  element.append(
    scenarioBar,
    heading,
    description,
    variantBar,
    time.bar,
    editorHost,
    toolbar,
    results,
    workflowHost,
    picture.lightbox,
  );
  return {
    element,
    scenarioBar,
    title,
    project,
    description,
    variantBar,
    editorHost,
    runButton,
    resetButton,
    status,
    time,
    picture,
    results,
    workflowHost,
  };
}

export function renderEvaluationPanel(
  options: EvaluationPanelOptions,
): EvaluationPanelHandle {
  const parts = createParts();
  const { element, results, status, runButton, picture, time } = parts;
  const customQuery = options.customQuery ?? {
    load: (template: string) => template,
    save: () => undefined,
  };

  let editor: SparqlEditor | undefined;
  let scenarioId = options.scenarios[0]?.id ?? CUSTOM_ID;
  let variantIndex = 0;
  /** The text of each query while the user edits it, by query id. */
  const drafts = new Map<string, string>();
  const workflows = new Map<string, EvaluationWorkflow | undefined>();

  const currentScenario = (): EvaluationScenario | undefined =>
    options.scenarios.find((scenario) => scenario.id === scenarioId);
  const currentQuery = (): EvaluationQuery | undefined =>
    currentScenario()?.variants[variantIndex];
  const draftKey = (): string => currentQuery()?.id ?? CUSTOM_ID;
  const currentWorkflow = (): EvaluationWorkflow | undefined => {
    const scenario = currentScenario();
    if (!scenario?.workflow || !options.workflowOf) return undefined;
    if (!workflows.has(scenario.id)) {
      workflows.set(scenario.id, options.workflowOf(scenario));
    }
    return workflows.get(scenario.id);
  };
  const originalText = (): string =>
    currentQuery()?.text ?? options.customTemplate;
  const currentSteps = (): readonly TimeStep[] => {
    const query = currentQuery();
    return (query && options.stepsOf?.(query)) ?? [];
  };

  /** The slider position of the step that `?t` of the editor names. */
  const syncTimeSlider = (): void => {
    const steps = currentSteps();
    time.bar.hidden = steps.length === 0;
    if (steps.length === 0 || !editor) return;
    time.slider.max = String(steps.length - 1);
    const index = stepIndexAt(steps, editor.value);
    time.slider.value = String(index);
    const step = steps[index]!;
    time.output.textContent = `Step ${step.id} of ${steps.length} · ${step.timestamp} · ${step.label}`;
    time.slider.setAttribute("aria-valuetext", time.output.textContent);
  };

  const saveDraft = (): void => {
    if (!editor) return;
    drafts.set(draftKey(), editor.value);
    if (!currentQuery()) customQuery.save(editor.value);
  };

  const loadEditor = (): void => {
    if (!editor) return;
    editor.value =
      drafts.get(draftKey()) ??
      (currentQuery()
        ? originalText()
        : customQuery.load(options.customTemplate));
    syncTimeSlider();
  };

  /** Shows another scenario or query, without the results of the last one. */
  const switchTo = (nextScenario: string, nextVariant: number): void => {
    saveDraft();
    const scenarioChanged = nextScenario !== scenarioId;
    if (scenarioChanged) currentWorkflow()?.deactivate?.();
    scenarioId = nextScenario;
    variantIndex = nextVariant;
    renderHeader();
    loadEditor();
    results.replaceChildren();
    picture.hide();
    status.textContent = "";
    if (scenarioChanged) void currentWorkflow()?.activate();
  };

  function scenarioTabs(): HTMLButtonElement[] {
    return [
      ...options.scenarios.map((item) => ({
        id: item.id,
        label: item.identifier,
        title: item.title,
      })),
      { id: CUSTOM_ID, label: "Custom", title: "Your own query" },
    ].map((item) => {
      const button = toolButton(item.label, undefined, item.title);
      button.setAttribute("role", "tab");
      button.setAttribute("aria-selected", String(item.id === scenarioId));
      button.addEventListener("click", () => {
        if (item.id !== scenarioId) switchTo(item.id, 0);
      });
      return button;
    });
  }

  function variantButtons(scenario: EvaluationScenario | undefined) {
    return (scenario?.variants ?? []).map((variant, index) => {
      const button = make("button", undefined, variant.title);
      button.type = "button";
      button.setAttribute("aria-pressed", String(index === variantIndex));
      button.addEventListener("click", () => {
        if (index !== variantIndex) switchTo(scenarioId, index);
      });
      return button;
    });
  }

  function renderHeader(): void {
    const scenario = currentScenario();
    parts.scenarioBar.replaceChildren(...scenarioTabs());
    const workflow = currentWorkflow();
    element.classList.toggle("workflow", Boolean(workflow));
    parts.workflowHost.replaceChildren(...(workflow ? [workflow.element] : []));
    parts.title.textContent = scenario
      ? `${scenario.identifier} · ${scenario.title}`
      : "Custom query";
    parts.project.textContent = scenario
      ? `Project: ${currentQuery()?.project ?? scenario.project}`
      : "";
    parts.project.hidden = !scenario;
    parts.description.textContent =
      scenario?.description ??
      "Write a query against the loaded project. The viewer shows the spaces in the results.";
    parts.variantBar.replaceChildren(...variantButtons(scenario));
    parts.variantBar.hidden = (scenario?.variants.length ?? 0) < 2;
    syncTimeSlider();
  }

  const run = (): void => {
    if (!editor || runButton.disabled) return;
    saveDraft();
    syncTimeSlider();
    options.onRun(
      { scenario: currentScenario(), query: currentQuery() },
      editor.value,
    );
  };

  const showStepOfSlider = (): void => {
    const step = currentSteps()[Number(time.slider.value)];
    if (!editor || !step) return;
    try {
      editor.value = withTime(editor.value, step.timestamp);
    } catch (error) {
      status.classList.add("error");
      status.textContent =
        error instanceof Error ? error.message : String(error);
      return;
    }
    syncTimeSlider();
    run();
  };

  runButton.addEventListener("click", run);
  time.slider.addEventListener("change", showStepOfSlider);
  parts.resetButton.addEventListener("click", () => {
    if (!editor) return;
    drafts.delete(draftKey());
    editor.value = originalText();
    saveDraft();
  });
  element.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      run();
    }
  });

  const nameOf = (iri: string): string => options.labelOf(iri) ?? iri;
  const rowActions: ResultRowActions = {
    labelOf: options.labelOf,
    imageOf: options.imageOf,
    onHover: options.onHover,
    onSelect: options.onSelect,
    showImage: picture.show,
    hideImage: picture.hide,
  };

  const finish = (message: string, error = false): void => {
    runButton.disabled = false;
    status.classList.toggle("error", error);
    status.textContent = message;
    picture.hide();
  };

  return {
    element,
    preview: picture.preview,
    mount() {
      if (!editor) {
        editor = new SparqlEditor(parts.editorHost, { lineWrapping: true });
        renderHeader();
        loadEditor();
      }
      void currentWorkflow()?.activate();
    },
    selection: () => ({ scenario: currentScenario(), query: currentQuery() }),
    query: () => editor?.value ?? "",
    setBusy(message) {
      runButton.disabled = true;
      status.classList.remove("error");
      status.textContent = message;
    },
    showError(message) {
      finish("Query failed", true);
      results.replaceChildren(make("p", "evaluation-error", message));
    },
    showBoolean(value, elapsedMs) {
      finish(`${Math.round(elapsedMs)} ms`);
      results.replaceChildren(
        make("p", "evaluation-summary", `Answer: ${value ? "yes" : "no"}`),
      );
    },
    showResult(view) {
      finish(`${Math.round(view.elapsedMs)} ms`);
      results.replaceChildren(
        resultSummary(view, nameOf),
        resultTable(view.main, "main", rowActions),
        ...(view.excluded ? [excludedSection(view.excluded, rowActions)] : []),
      );
    },
  };
}
