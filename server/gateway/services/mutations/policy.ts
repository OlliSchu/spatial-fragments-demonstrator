import { Parser } from "@traqula/parser-sparql-1-2";

import {
  MutationRejected,
  type MutationCommand,
} from "#shared/mutation-commands/types.js";

/**
 * Graph policy. Step 3 of the pipeline.
 *
 * Provenance is append-only for every running application, and network
 * isolation is necessary but not sufficient: every mutation entry point must
 * reject protected graph operations on its own. That is why this check lives
 * here rather than only at the HTTP edge — the gateway is the sole caller
 * today, but the guarantee must not depend on that staying true.
 */

/**
 * Graph name suffixes that hold generated provenance. A user-supplied update
 * can never target one.
 */
const PROTECTED_GRAPH_MARKERS = ["/provenance", "#provenance", "/prov"];

/**
 * `updateOperation.subType` values that destroy or relocate a whole graph.
 * None of them can express an append, so none can be part of a governed
 * mutation. Bare `DELETE` is not in this list: a `DELETE { ... }
 * INSERT { ... } WHERE { ... }` that replaces a single-valued field is the
 * ordinary SPARQL idiom that the write path permits, and `deletedata`/`modify`/
 * `deletewhere` remove only the current statements the update names, never a
 * whole graph.
 */
const DESTRUCTIVE_UPDATE_SUBTYPES = new Set([
  "drop",
  "clear",
  "move",
  "copy",
  "load",
]);

const parser = new Parser();

export function isProtectedGraph(graphIri: string): boolean {
  const lowered = graphIri.toLowerCase();
  return PROTECTED_GRAPH_MARKERS.some((marker) => lowered.includes(marker));
}

interface NamedNodeTerm {
  type: "term";
  subType: "namedNode";
  value: string;
}

function isNamedNodeTerm(value: unknown): value is NamedNodeTerm {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { type?: unknown }).type === "term" &&
    (value as { subType?: unknown }).subType === "namedNode"
  );
}

/**
 * The object keys that hold a graph reference somewhere in the SPARQL 1.2
 * grammar this parser produces: `GRAPH <iri> { ... }` and `WITH <iri>` under
 * `graph`, `DROP`/`CLEAR`'s target and `LOAD`'s source under `destination`/
 * `source`, `MOVE`/`COPY`'s two sides under `source`/`destination`, and
 * `USING`/`USING NAMED` under a dataset clause's `value`.
 *
 * Scoped to these keys rather than every `namedNode` term in the tree: a
 * `namedNode` also appears as an update's ordinary subject, predicate, or
 * object, and treating every one of those as a graph name would refuse a
 * write for merely mentioning an IRI that happens to look like the
 * provenance namespace — which the existing "does not trip on a resource
 * whose name contains a keyword" behaviour must not regress.
 */
const GRAPH_REFERENCE_KEYS = new Set([
  "graph",
  "source",
  "destination",
  "value",
]);

/**
 * Every graph IRI a parsed update names, from a `GRAPH <iri> { ... }` quad
 * block, a `WITH <iri>` clause, a `USING`/`USING NAMED` clause, or the
 * `graphRef`/`source`/`destination` of `DROP`, `CLEAR`, `MOVE`, `COPY`,
 * `LOAD`.
 */
function namedGraphIris(node: unknown, found: string[] = []): string[] {
  if (Array.isArray(node)) {
    for (const item of node) namedGraphIris(item, found);
    return found;
  }
  if (typeof node !== "object" || node === null) return found;

  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (GRAPH_REFERENCE_KEYS.has(key) && isNamedNodeTerm(value)) {
      found.push(value.value);
      continue;
    }
    if (typeof value === "object" && value !== null) {
      namedGraphIris(value, found);
    }
  }
  return found;
}

interface ParsedUpdateOperation {
  subType?: string;
}

interface ParsedUpdate {
  type?: string;
  updates?: Array<{ operation?: ParsedUpdateOperation }>;
}

/**
 * Rejects a raw SPARQL Update that would touch a protected graph or destroy
 * one.
 *
 * Classification reads the parsed operation, not the source text. It never
 * classifies SPARQL with regular expressions, because escapes and
 * IRIs that happen to contain a keyword can fool a text scan. Steps 1 and 6 of
 * the pipeline already need a real parse of the update to compute its delta,
 * so this reuses the same parser rather than trusting a second, looser reading
 * of the same text.
 */
export function assertUpdateAllowed(source: string): void {
  const parsed = parser.parse(source) as ParsedUpdate;

  for (const update of parsed.updates ?? []) {
    const subType = update.operation?.subType;
    if (subType && DESTRUCTIVE_UPDATE_SUBTYPES.has(subType)) {
      throw new MutationRejected(
        "unsupported-operation",
        `SPARQL ${subType.toUpperCase()} cannot be part of a governed mutation. Provenance is append-only.`,
      );
    }
  }

  for (const graphIri of namedGraphIris(parsed)) {
    if (isProtectedGraph(graphIri)) {
      throw new MutationRejected(
        "protected-graph",
        `A user-supplied update cannot target the provenance graph <${graphIri}>.`,
      );
    }
  }
}

/**
 * Rejects a command whose own triples would write into a protected graph.
 *
 * Commands cannot name a graph today, so this guards the subject IRIs instead:
 * a create must not claim an identity inside the provenance namespace, which
 * would let a caller forge history that the pipeline believes it generated.
 */
export function assertCommandAllowed(command: MutationCommand): void {
  const subjects = new Set<string>([
    command.resourceIri,
    ...command.triples.map((triple) => triple.subject),
  ]);

  for (const subject of subjects) {
    if (isProtectedGraph(subject)) {
      throw new MutationRejected(
        "protected-graph",
        `A command cannot assert into the provenance namespace: <${subject}>.`,
      );
    }
  }
}
