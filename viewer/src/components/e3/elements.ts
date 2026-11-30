/** Small elements of the E3 tab: fields, code blocks, and tables. */
import { make } from "../../lib/dom.js";
import { codeBlock, externalLink } from "../codeView.js";

export function selectOf(
  values: ReadonlyArray<{ value: string; label: string }>,
  selected?: string,
): HTMLSelectElement {
  const select = make("select");
  for (const entry of values) {
    const option = make("option", undefined, entry.label);
    option.value = entry.value;
    option.selected = entry.value === selected;
    select.append(option);
  }
  return select;
}

/** Puts new options into a select, from `selectOf`. */
export function fillSelect(
  select: HTMLSelectElement,
  values: ReadonlyArray<{ value: string; label: string }>,
): void {
  select.replaceChildren(...selectOf(values).children);
}

export function field(label: string, control: HTMLElement): HTMLLabelElement {
  const wrapper = make("label", "e3-field");
  wrapper.append(make("span", undefined, label), control);
  return wrapper;
}

export function pre(text: string, className = "e3-code"): HTMLPreElement {
  return make("pre", className, text);
}

/** A request or response body as coloured JSON. */
export function jsonBlock(value: unknown): HTMLPreElement {
  return value === undefined
    ? pre("(no body)")
    : codeBlock(JSON.stringify(value, null, 2), "json");
}

const HTTP_IRI = /^https?:\/\//u;

/** Text and IRIs in one element. An HTTP IRI is a link to a new window. */
export function linked(
  tag: "h4" | "p" | "dd",
  className: string | undefined,
  ...parts: string[]
): HTMLElement {
  const element = make(tag, className);
  element.append(
    ...parts.map((part) => (HTTP_IRI.test(part) ? externalLink(part) : part)),
  );
  return element;
}

/** One result row as a list of names and values, which fits a narrow panel. */
export function terms(row: Record<string, string>): HTMLElement {
  const list = make("dl", "e3-terms");
  for (const [name, value] of Object.entries(row)) {
    list.append(make("dt", undefined, name), linked("dd", undefined, value));
  }
  return list;
}

/** A small table of rows with named columns. */
export function table(
  columns: readonly string[],
  rows: ReadonlyArray<Record<string, string>>,
): HTMLElement {
  const wrapper = make("div", "evaluation-table");
  if (rows.length === 0) {
    wrapper.append(make("p", "evaluation-empty", "No rows."));
    return wrapper;
  }
  const element = make("table");
  const head = make("tr");
  for (const column of columns) head.append(make("th", undefined, column));
  element.append(head);
  for (const row of rows) {
    const line = make("tr");
    for (const column of columns) {
      const cell = make("td", undefined, row[column] ?? "");
      cell.title = row[column] ?? "";
      line.append(cell);
    }
    element.append(line);
  }
  wrapper.append(element);
  return wrapper;
}
