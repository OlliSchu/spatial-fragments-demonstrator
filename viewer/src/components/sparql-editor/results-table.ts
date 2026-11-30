import {
  createQueryTermFormatter,
  formatRdfTerm,
} from "../../lib/sparql/rdf-format.js";
import {
  resultVariables,
  type BindingRow,
} from "../../lib/sparql/sparql-results.js";

export type BindingsTableOptions = {
  /** The columns in their order. The default is `resultVariables(rows)`. */
  variables?: readonly string[];
  /** Called for each body row after the cells are added. */
  decorateRow?: (row: HTMLTableRowElement, binding: BindingRow) => void;
};

/**
 * Makes a table of SELECT result rows.
 *
 * The terms use the prefixes of the query. A cell with an IRI keeps the full
 * IRI in `data-iri`. A cell with another term keeps the full term in `title`
 * when the compact form is different. Each cell gets the class
 * `term-<term type>`, or `unbound`.
 */
export function renderBindingsTable(
  rows: BindingRow[],
  query: string,
  options: BindingsTableOptions = {},
): HTMLTableElement {
  const formatTerm = createQueryTermFormatter(query);
  const variables = options.variables ?? resultVariables(rows);
  const table = document.createElement("table");
  const head = table.createTHead().insertRow();
  for (const variable of variables) {
    const cell = document.createElement("th");
    cell.textContent = `?${variable}`;
    head.append(cell);
  }
  const body = table.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    for (const variable of variables) {
      const td = tr.insertCell();
      const term = row.get(variable);
      const compactValue = term ? formatTerm(term) : "—";
      td.textContent = compactValue;
      if (term?.termType === "NamedNode") {
        td.dataset.iri = term.value;
      } else if (term) {
        const fullValue = formatRdfTerm(term);
        if (fullValue !== compactValue) td.title = fullValue;
      }
      td.className = term ? `term-${term.termType.toLowerCase()}` : "unbound";
    }
    options.decorateRow?.(tr, row);
  }
  return table;
}
