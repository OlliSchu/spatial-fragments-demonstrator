/**
 * One request of the E3 workflow and what it wrote to the graph, and the
 * pure functions that describe it for the screen.
 */

/** One commit of the gateway session, as `GET /mutations` gives it. */
export interface SessionCommitDto {
  sequence: number;
  committedAt: string;
  resourceIri: string;
  activityIri?: string;
  actorIri: string;
  label?: string;
  /** The asserted triples, as TriG. */
  delta: string;
  /** The retracted triples, as TriG. Empty for none. */
  retraction: string;
  addedQuadCount: number;
  removedQuadCount: number;
}

/** One request of the workflow and its result. */
export interface E3Exchange {
  id: number;
  method: "GET" | "POST" | "PUT";
  /** The path below the BCF API root, for example `/projects/…/topics`. */
  path: string;
  /** The user that the request names with `Authorization: Bearer`. */
  user?: string;
  requestBody?: unknown;
  status: number;
  responseBody?: unknown;
  startedAt: string;
  finishedAt: string;
  /** The commits of the gateway that the request caused. */
  commits: SessionCommitDto[];
}

/**
 * A request body for the screen: the base64 of a snapshot is replaced by its
 * length, because the text would fill the panel and tells a reader nothing.
 */
export function redactSnapshot(body: unknown): unknown {
  if (typeof body !== "object" || body === null) return body;
  const snapshot = (body as { snapshot?: { snapshot_data?: unknown } })
    .snapshot;
  if (typeof snapshot?.snapshot_data !== "string") return body;
  return {
    ...body,
    snapshot: {
      ...snapshot,
      snapshot_data: `<${snapshot.snapshot_data.length} characters of base64>`,
    },
  };
}

/** One line for the list of requests. */
export function exchangeSummary(exchange: E3Exchange): string {
  const added = exchange.commits.reduce(
    (sum, commit) => sum + commit.addedQuadCount,
    0,
  );
  const removed = exchange.commits.reduce(
    (sum, commit) => sum + commit.removedQuadCount,
    0,
  );
  const parts = [
    `${exchange.method} ${exchange.path}`,
    String(exchange.status),
  ];
  if (exchange.user) parts.push(`as ${exchange.user}`);
  parts.push(
    exchange.commits.length === 0
      ? "no change of the graph"
      : `+${added} −${removed} triples`,
  );
  return parts.join(" · ");
}

/** The time of an ISO date, as `HH:MM:SS` in the local zone. */
export function clockTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleTimeString("en-GB", { hour12: false });
}

/** A BCF event as one line, for example `Status: Closed`. */
export function eventChanges(
  events: ReadonlyArray<{ type: string; value?: string | null }>,
): string {
  return events
    .map((event) =>
      event.value ? `${event.type}: ${event.value}` : event.type,
    )
    .join(", ");
}
