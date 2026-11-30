import { parseTripleTermMarker } from "./tripleTerm.js";
import type { CommandTerm, CommandTriple } from "./types.js";

/**
 * N-Triples style serialization with RDF 1.2 triple terms.
 *
 * Oxigraph parses and re-serializes `<<( s p o )>>` correctly, so the committed
 * delta can be appended to a TriG file and read back on the next start with no
 * loader change. Everything is written in full IRI form: a delta file is
 * appended to over time, so it cannot rely on prefixes declared by an earlier
 * write.
 */

function escapeLiteral(value: string): string {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t");
}

export function serializeTerm(term: CommandTerm): string {
  if (term.kind === "iri") {
    const tripleTerm = parseTripleTermMarker(term.value);
    if (tripleTerm) {
      return `<<( ${serializeTriple(tripleTerm, { bare: true })} )>>`;
    }
    return `<${term.value}>`;
  }

  const lexical = `"${escapeLiteral(term.value)}"`;
  if (term.language) return `${lexical}@${term.language}`;
  if (term.datatype) return `${lexical}^^<${term.datatype}>`;
  return lexical;
}

function serializeTriple(
  triple: CommandTriple,
  options: { bare?: boolean } = {},
): string {
  const body = `<${triple.subject}> <${triple.predicate}> ${serializeTerm(
    triple.object,
  )}`;
  return options.bare ? body : `${body} .`;
}

/**
 * Serializes a committed delta.
 *
 * The `VERSION "1.2"` directive is deliberately omitted: Oxigraph reads triple
 * terms back without it, and repeating a directive on every append would make
 * the file invalid.
 */
export function serializeDelta(triples: CommandTriple[]): string {
  return triples.map((triple) => serializeTriple(triple)).join("\n");
}
