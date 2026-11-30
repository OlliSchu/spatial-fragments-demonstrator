import { sparqlTermText, type SparqlJsonTerm } from "./rdf.js";
import type { ResultRow } from "./types.js";

/** The rows of a SPARQL JSON result, with each term in N-Triples syntax. */
export function resultRows(
  bindings: ReadonlyArray<Record<string, SparqlJsonTerm | undefined>>,
): ResultRow[] {
  return bindings.map((binding) => {
    const row: ResultRow = {};
    for (const [variable, term] of Object.entries(binding)) {
      if (term) row[variable] = sparqlTermText(term);
    }
    return row;
  });
}

/** One row as a stable text: its variables in alphabetical order. */
export function rowKey(row: ResultRow): string {
  return JSON.stringify(
    Object.keys(row)
      .sort()
      .map((variable) => [variable, row[variable]]),
  );
}

function sortRows(rows: readonly ResultRow[]): ResultRow[] {
  return [...rows].sort((left, right) =>
    rowKey(left).localeCompare(rowKey(right)),
  );
}

export interface RowComparison {
  equal: boolean;
  /** Expected, but not in the result. */
  missing: ResultRow[];
  /** In the result, but not expected. */
  unexpected: ResultRow[];
}

/**
 * Compares two bags of rows. The order of the rows does not count. A row
 * that occurs twice must occur twice in the other bag too.
 */
export function compareRows(
  expected: readonly ResultRow[],
  actual: readonly ResultRow[],
): RowComparison {
  const remaining = new Map<string, number>();
  for (const row of actual) {
    const key = rowKey(row);
    remaining.set(key, (remaining.get(key) ?? 0) + 1);
  }
  const missing: ResultRow[] = [];
  for (const row of expected) {
    const key = rowKey(row);
    const count = remaining.get(key) ?? 0;
    if (count === 0) missing.push(row);
    else remaining.set(key, count - 1);
  }
  const unexpected: ResultRow[] = [];
  for (const row of actual) {
    const key = rowKey(row);
    const count = remaining.get(key) ?? 0;
    if (count === 0) continue;
    unexpected.push(row);
    remaining.set(key, count - 1);
  }
  return {
    equal: missing.length === 0 && unexpected.length === 0,
    missing: sortRows(missing),
    unexpected: sortRows(unexpected),
  };
}
