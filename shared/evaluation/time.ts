/**
 * The time parameter of an E2 query.
 *
 * An E2 query has one parameter, `?t`, in a row of the form
 * `VALUES ?t { "…"^^xsd:dateTime }`. The runner and the viewer set the time
 * with `withTime`, so both send the same text for the same step.
 */

const TIME_ROW = /VALUES\s*\?t\s*\{\s*"([^"]*)"\^\^xsd:dateTime\s*\}/u;

export class TimeParameterError extends Error {
  override readonly name = "TimeParameterError";
}

/** The query with `?t` set to an `xsd:dateTime` value. */
export function withTime(query: string, time: string): string {
  if (
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/u.test(time)
  ) {
    throw new TimeParameterError(`"${time}" is not an xsd:dateTime value.`);
  }
  if (!TIME_ROW.test(query)) {
    throw new TimeParameterError(
      'The query has no row VALUES ?t { "…"^^xsd:dateTime }.',
    );
  }
  // A function, so that a "$" in the value is not read as a pattern.
  return query.replace(TIME_ROW, () => `VALUES ?t { "${time}"^^xsd:dateTime }`);
}

/** The value of `?t` in the query, or undefined if the query has no row. */
export function timeOf(query: string): string | undefined {
  return TIME_ROW.exec(query)?.[1];
}
