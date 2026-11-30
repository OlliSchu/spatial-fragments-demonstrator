import type { BcfEventRecord, SparqlRow } from "./types.js";

/**
 * Groups the rows of `semantic/queries/bcf-api/topic-events.sparql` into
 * the events of one Topic.
 *
 * The query gives one row per reifier. A creation gives one `topic_created`
 * row for each field that it set, and the event carries no value. This is
 * the rule that the BCF projection applies too. Evaluation E3 compares the
 * result with the event log of the BCF API.
 */
export function eventsFromRows(
  rows: readonly SparqlRow[],
  topicGuid: string,
): BcfEventRecord[] {
  const byActivity = new Map<string, BcfEventRecord>();
  for (const row of rows) {
    if (row.topicGuid?.value !== topicGuid) continue;
    const activity = row.activity?.value;
    const date = row.date?.value;
    const author = row.author?.value;
    const type = row.type?.value;
    if (!activity || !date || !author || !type) continue;
    const event = byActivity.get(activity) ?? { date, author, actions: [] };
    const value = type === "topic_created" ? null : (row.value?.value ?? null);
    if (
      !event.actions.some(
        (action) => action.type === type && action.value === value,
      )
    ) {
      event.actions.push({ type, value });
    }
    byActivity.set(activity, event);
  }
  return [...byActivity.values()];
}
