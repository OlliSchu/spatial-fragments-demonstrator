import type { CommandTriple, MutationTriple } from "./types.js";

/**
 * Encodes a triple term so it survives as a single object position until the
 * writer serializes it.
 *
 * A triple term has no IRI form, so it cannot be carried as a normal term. The
 * writer recognises this marker and emits `<<( s p o )>>`.
 */
const TRIPLE_TERM_PREFIX = "urn:triple-term:";

export function tripleTermMarker(statement: MutationTriple): string {
  return `${TRIPLE_TERM_PREFIX}${encodeURIComponent(
    JSON.stringify([statement.subject, statement.predicate, statement.object]),
  )}`;
}

export function parseTripleTermMarker(
  value: string,
): CommandTriple | undefined {
  if (!value.startsWith(TRIPLE_TERM_PREFIX)) return undefined;
  const payload = decodeURIComponent(value.slice(TRIPLE_TERM_PREFIX.length));
  const [subject, predicate, object] = JSON.parse(payload) as [
    string,
    string,
    CommandTriple["object"],
  ];
  return { subject, predicate, object };
}
