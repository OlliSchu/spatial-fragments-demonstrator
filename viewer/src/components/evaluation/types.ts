/** The data that the evaluation panel shows and the events that it reports. */
import type { BindingRow } from "../../lib/sparql/index.js";
import type {
  EvaluationQuery,
  EvaluationScenario,
} from "../../domain/scenarioManifest.js";
import type { PageImage } from "../pageImage.js";

export interface EvaluationSelection {
  /** Undefined for a query that the user writes. */
  scenario?: EvaluationScenario;
  query?: EvaluationQuery;
}

export interface ResultTableView {
  title?: string;
  rows: BindingRow[];
  variables: string[];
  /** The query text, for the prefixes of the table. */
  query: string;
  /** The spaces that a row stands for in the scene. */
  entitiesOfRow: (row: BindingRow) => string[];
}

export interface EvaluationResultView {
  main: ResultTableView;
  elapsedMs: number;
  /** Candidates that the main query excluded. */
  excluded?: ResultTableView & { from: string };
  comparison?: {
    title: string;
    equal: boolean;
    onlyHere: string[];
    onlyThere: string[];
  };
  /** Short notes under the summary, for example about the scene. */
  notes: string[];
  /** Verdicts with a mark, for example the result of E2 at a step. */
  checks?: Array<{ ok: boolean; text: string }>;
}

/** One scripted step of an E2 query, for the time slider. */
export interface TimeStep {
  id: number;
  label: string;
  /** The value that the slider gives to `?t`. */
  timestamp: string;
}

/** Keeps the text of the custom query between visits. */
export interface CustomQueryStore {
  load(template: string): string;
  save(text: string): void;
}

export interface EvaluationPanelOptions {
  scenarios: EvaluationScenario[];
  /** The text of a custom query before the user writes one. */
  customTemplate: string;
  /** Without a store, the custom query stays for this visit only. */
  customQuery?: CustomQueryStore;
  /**
   * The name of a space or of a resource for the user, for example
   * `Picture-2`. Undefined when the dataset gives it no name.
   */
  labelOf: (iri: string) => string | undefined;
  onRun: (selection: EvaluationSelection, query: string) => void;
  onHover: (entityIds: string[]) => void;
  onSelect: (entityId: string) => void;
  /**
   * The image of a space in the results, for example the photograph of a
   * picture. Undefined when the space has no image that a panel can show.
   */
  imageOf?: (entityId: string) => PageImage | undefined;
  /** The steps of a query with `ev:steps`. The panel then shows a slider. */
  stepsOf?: (query: EvaluationQuery) => readonly TimeStep[] | undefined;
  /**
   * The steps of a scenario with `ev:workflow`. The panel shows them instead
   * of the query editor and the results, and activates them when the user
   * opens the scenario.
   */
  workflowOf?: (scenario: EvaluationScenario) => EvaluationWorkflow | undefined;
}

export interface EvaluationWorkflow {
  element: HTMLElement;
  activate(): void | Promise<void>;
  /** Removes what the workflow put over the scene. The user left its tab. */
  deactivate?(): void;
}

export interface EvaluationPanelHandle {
  element: HTMLElement;
  /**
   * The image of the selected result row. It is not in `element`: the caller
   * puts it where it has room, for example over the viewport.
   */
  preview: HTMLElement;
  /** Puts the editor into the DOM. Call it once the element is attached. */
  mount(): void;
  selection(): EvaluationSelection;
  query(): string;
  setBusy(message: string): void;
  showError(message: string): void;
  showBoolean(value: boolean, elapsedMs: number): void;
  showResult(view: EvaluationResultView): void;
}
