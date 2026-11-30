const PN_LOCAL = /^[A-Za-z_][A-Za-z0-9._~-]*$/u;

export interface CompactIri {
  /** The prefix name, if the IRI compacts. */
  prefix?: string;
  /** The local name, if the IRI compacts. */
  localName?: string;
  /** The display text: `prefix:local` or the full IRI in angle brackets. */
  text: string;
}

/**
 * Compacts one IRI against the dataset prefixes. The longest matching
 * namespace wins, so a specific prefix beats a shorter parent namespace.
 * An IRI whose local name is not a safe Turtle name stays in full notation,
 * which keeps the rendered Turtle valid.
 */
export function compactIri(
  iri: string,
  prefixes: Map<string, string>,
): CompactIri {
  let best: { prefix: string; localName: string } | undefined;
  for (const [prefix, namespace] of prefixes) {
    if (!iri.startsWith(namespace)) {
      continue;
    }
    const localName = iri.slice(namespace.length);
    if (!PN_LOCAL.test(localName)) {
      continue;
    }
    if (!best || namespace.length > prefixes.get(best.prefix)!.length) {
      best = { prefix, localName };
    }
  }
  if (!best) {
    return { text: `<${iri}>` };
  }
  return {
    prefix: best.prefix,
    localName: best.localName,
    text: `${best.prefix}:${best.localName}`,
  };
}
