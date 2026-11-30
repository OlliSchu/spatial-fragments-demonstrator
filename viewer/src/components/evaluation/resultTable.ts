/** The result tables of the evaluation panel and the summary above them. */
import { make } from "../../lib/dom.js";
import type { BindingRow } from "../../lib/sparql/index.js";
import type { PageImage } from "../pageImage.js";
import { renderBindingsTable } from "../sparql-editor/index.js";
import type { EvaluationResultView, ResultTableView } from "./types.js";

const NUMERIC_DATATYPES =
  /#(double|decimal|float|integer|int|long|short|nonNegativeInteger)$/;

/** What a result row does when the user points at it or selects it. */
export interface ResultRowActions {
  labelOf: (iri: string) => string | undefined;
  imageOf?: (entityId: string) => PageImage | undefined;
  onHover: (entityIds: string[]) => void;
  onSelect: (entityId: string) => void;
  showImage: (image: PageImage, label: string) => void;
  hideImage: () => void;
}

/**
 * Puts short words into the cells, so that the table fits the aside: the
 * label of a resource instead of its IRI, and a number with two decimals.
 * The full term stays in the tooltip of the cell.
 */
function shortenCells(
  row: HTMLTableRowElement,
  binding: BindingRow,
  variables: readonly string[],
  labelOf: ResultRowActions["labelOf"],
): void {
  variables.forEach((variable, index) => {
    const cell = row.cells[index];
    const term = binding.get(variable);
    if (!cell || !term?.value) return;
    if (term.termType === "NamedNode") {
      const label = labelOf(term.value);
      if (!label) return;
      cell.title = term.value;
      cell.textContent = label;
      return;
    }
    if (term.termType !== "Literal") return;
    cell.title ||= cell.textContent ?? "";
    const datatype = term.datatype?.value ?? "";
    const number = Number(term.value);
    cell.textContent =
      NUMERIC_DATATYPES.test(datatype) && Number.isFinite(number)
        ? number.toLocaleString("en", { maximumFractionDigits: 2 })
        : term.value;
  });
}

function bindRow(
  row: HTMLTableRowElement,
  binding: BindingRow,
  view: ResultTableView,
  actions: ResultRowActions,
): void {
  shortenCells(row, binding, view.variables, actions.labelOf);
  const entityIds = view.entitiesOfRow(binding);
  if (entityIds.length === 0) return;
  const nameOf = (iri: string): string => actions.labelOf(iri) ?? iri;
  row.classList.add("evaluation-row-linked");
  row.tabIndex = 0;
  const imageEntity = entityIds.find((id) => actions.imageOf?.(id));
  row.title = `Show ${entityIds.map(nameOf).join(", ")} in the viewer${imageEntity ? ", with the image" : ""}`;
  if (imageEntity) row.classList.add("evaluation-row-image");
  row.addEventListener("pointerenter", () => actions.onHover(entityIds));
  row.addEventListener("pointerleave", () => actions.onHover([]));
  const select = (): void => {
    for (const other of row.parentElement?.children ?? []) {
      other.classList.toggle("selected", other === row);
    }
    actions.onSelect(entityIds[0]!);
    const image = imageEntity ? actions.imageOf?.(imageEntity) : undefined;
    if (image) actions.showImage(image, nameOf(imageEntity!));
    else actions.hideImage();
  };
  row.addEventListener("click", select);
  row.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      select();
    }
  });
}

/** One table of result rows. A row with spaces links to the scene. */
export function resultTable(
  view: ResultTableView,
  className: string,
  actions: ResultRowActions,
): HTMLElement {
  const wrapper = make("div", `evaluation-table ${className}`);
  if (view.rows.length === 0) {
    wrapper.append(make("p", "evaluation-empty", "No rows."));
    return wrapper;
  }
  wrapper.append(
    renderBindingsTable(view.rows, view.query, {
      variables: view.variables,
      decorateRow: (row, binding) => bindRow(row, binding, view, actions),
    }),
  );
  return wrapper;
}

const count = (value: number, noun: string): string =>
  `${value} ${noun}${value === 1 ? "" : "s"}`;

function verdict(ok: boolean, text: string): HTMLElement {
  return make(
    "p",
    ok ? "evaluation-comparison equal" : "evaluation-comparison different",
    text,
  );
}

function comparisonLine(
  comparison: NonNullable<EvaluationResultView["comparison"]>,
  nameOf: (iri: string) => string,
): HTMLElement {
  if (comparison.equal) {
    return verdict(true, `✓ Same results as “${comparison.title}”.`);
  }
  const details = [
    comparison.onlyHere.length
      ? `Only here: ${comparison.onlyHere.map(nameOf).join(", ")}.`
      : "",
    comparison.onlyThere.length
      ? `Only there: ${comparison.onlyThere.map(nameOf).join(", ")}.`
      : "",
  ].filter(Boolean);
  return verdict(
    false,
    `✗ Results differ from “${comparison.title}”. ${details.join(" ")}`,
  );
}

/** The counts, the comparison, the checks, and the notes of a result. */
export function resultSummary(
  view: EvaluationResultView,
  nameOf: (iri: string) => string,
): HTMLElement {
  const summary = make("div", "evaluation-summary");
  const lines = [count(view.main.rows.length, "row")];
  if (view.excluded) {
    lines.push(`${count(view.excluded.rows.length, "candidate")} excluded`);
  }
  summary.append(make("strong", undefined, lines.join(" · ")));
  if (view.comparison) summary.append(comparisonLine(view.comparison, nameOf));
  for (const check of view.checks ?? []) {
    summary.append(verdict(check.ok, `${check.ok ? "✓" : "✗"} ${check.text}`));
  }
  for (const note of view.notes) {
    summary.append(make("p", "evaluation-note", note));
  }
  return summary;
}

/** The candidates that the main query excluded. */
export function excludedSection(
  excluded: NonNullable<EvaluationResultView["excluded"]>,
  actions: ResultRowActions,
): HTMLElement {
  const section = make("section", "evaluation-excluded");
  section.append(
    make("h3", undefined, excluded.title ?? "Excluded candidates"),
    make(
      "p",
      "evaluation-note",
      `Found by “${excluded.from}”, but not by this query.`,
    ),
    resultTable(excluded, "excluded", actions),
  );
  return section;
}
