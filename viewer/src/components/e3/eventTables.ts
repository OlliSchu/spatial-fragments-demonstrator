/** The event log of a Topic from the BCF API next to the one from the graph. */
import { clockTime } from "../../domain/e3Exchange.js";
import { make } from "../../lib/dom.js";
import { table } from "./elements.js";

/** One event as the tables show it. */
export interface EventRow {
  date: string;
  author: string;
  changes: string;
}

const COLUMNS = ["time", "author", "changes"] as const;

/** The rows in time order, with the time of day as a column. */
function rowsOf(items: readonly EventRow[]) {
  return items
    .map((item) => ({ time: clockTime(item.date), ...item }))
    .sort((left, right) => left.date.localeCompare(right.date));
}

export function eventTables(
  fromApi: readonly EventRow[],
  fromGraph: readonly EventRow[],
): HTMLElement[] {
  return [
    make("h4", undefined, "BCF API: GET …/events"),
    table(COLUMNS, rowsOf(fromApi)),
    make("h4", undefined, "Graph: topic-events.sparql"),
    table(COLUMNS, rowsOf(fromGraph)),
  ];
}
