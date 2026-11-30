import { Store } from "oxigraph";

import { serializePrefixHeader } from "./mutationDocument.js";

/**
 * The mutation log of an authored dataset.
 *
 * A project can name a mutation log in its `project.json`: an ordered
 * log of the commits that were made to the dataset before it was exported.
 * The gateway replays this log when it loads the dataset. It never writes to
 * it. A commit at run time stays in memory (see `sessionLog.ts`), so a restart
 * gives the authored state again.
 *
 * ## Why one ordered log
 *
 * Additions and retractions cannot be replayed as two independent sets. A field
 * edited back to an earlier value — Open, then Closed, then Open again —
 * retracts `Open` once and asserts it again later. Subtracting the retractions
 * as a timeless set after loading every addition deletes the restored current
 * value as well, and the field comes back empty.
 *
 * The log therefore records both kinds of entry in sequence and is replayed in
 * that order: an addition loads, a retraction deletes, and the last entry
 * touching a value decides its fate.
 */

/**
 * Separates the entries of the log.
 *
 * Written as a TriG comment, so the file as a whole still parses as RDF and
 * stays readable. `kind` says whether the block that follows is asserted or
 * retracted.
 */
const ENTRY_PATTERN = /^#!lbcf-entry\s+(delta|retraction)\b.*$/mu;

/**
 * Matches one `@prefix` declaration.
 *
 * The log keeps every declaration in a single header above the first entry.
 * Because each entry is replayed as its own document, the header has to be
 * prepended to a block before it will parse.
 */
const PREFIX_PATTERN = /^@prefix\s+([^\s:]*):\s*<([^>]*)>\s*\.$/u;

/** The declarations above the first entry, as `[name, namespace]`. */
function parsePrefixHeader(source: string): Array<readonly [string, string]> {
  const header = source.split(ENTRY_PATTERN)[0] ?? "";
  const prefixes: Array<readonly [string, string]> = [];
  for (const line of header.split("\n")) {
    const match = PREFIX_PATTERN.exec(line.trim());
    if (match) prefixes.push([match[1] as string, match[2] as string] as const);
  }
  return prefixes;
}

/** The header as text, with a blank line after it. */
function prefixHeaderText(
  prefixes: ReadonlyArray<readonly [string, string]>,
): string {
  return prefixes.length === 0 ? "" : `${serializePrefixHeader(prefixes)}\n`;
}

interface LogEntry {
  kind: "delta" | "retraction";
  body: string;
}

/**
 * Splits the log into its entries, in the order they were committed.
 *
 * Anything before the first marker is content without a marker, for example
 * from a file a human edited. It is replayed first as an addition.
 */
function parseEntries(source: string): LogEntry[] {
  const entries: LogEntry[] = [];
  const lines = source.split("\n");
  let kind: "delta" | "retraction" = "delta";
  let buffer: string[] = [];

  const flush = (): void => {
    const body = buffer.join("\n");
    if (body.trim()) entries.push({ kind, body });
    buffer = [];
  };

  for (const line of lines) {
    const match = ENTRY_PATTERN.exec(line);
    if (match) {
      flush();
      kind = match[1] as "delta" | "retraction";
      continue;
    }
    buffer.push(line);
  }
  flush();
  return entries;
}

/**
 * Replays an authored log into a freshly loaded store.
 *
 * The loader does not assert the log as an ordinary graph file. Loading it
 * that way would assert every value the log ever held, including the ones a
 * later entry retracted.
 */
export function replayMutationLog(store: Store, recorded: string): void {
  if (!recorded.trim()) return;

  // Each entry is parsed on its own, so the file's shared declarations have to
  // travel with it. Re-declaring a prefix is legal in Turtle, so a block that
  // still carries its own header parses unchanged.
  const header = prefixHeaderText(parsePrefixHeader(recorded));
  const entrySource = (body: string): string => `${header}${body}`;

  for (const entry of parseEntries(recorded)) {
    if (entry.kind === "delta") {
      store.load(entrySource(entry.body), { format: "application/trig" });
      continue;
    }
    // A retraction removes exactly the triples its block names. Parsing it into
    // a scratch store keeps the term comparison Oxigraph's, so a literal that
    // round-tripped through the file still matches the one in the dataset.
    const retracted = new Store();
    retracted.load(entrySource(entry.body), { format: "application/trig" });
    for (const quad of retracted.match(null, null, null, null)) {
      for (const stored of store.match(
        quad.subject,
        quad.predicate,
        quad.object,
        null,
      )) {
        store.delete(stored);
      }
    }
  }
}
