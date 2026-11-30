import { parseTripleTermMarker } from "#shared/mutation-commands/tripleTerm.js";
import { serializeTerm } from "#shared/mutation-commands/serialize.js";
import type {
  CommandTerm,
  CommandTriple,
} from "#shared/mutation-commands/types.js";

/**
 * Human-readable TriG for the appended mutation files.
 *
 * `serializeDelta` writes the flat, fully-expanded N-Triples form the pipeline
 * needs internally: it is parsed back as a probe in `candidate.ts` and reloaded
 * into the store in one `store.load` call, where nothing reads it. The files on
 * disk are different: they are the reviewable record of every
 * write, and a reviewer reads them by hand.
 *
 * So this module keeps the same triples and only changes their presentation:
 *
 *   - a comment header saying which mutation the block came from and when;
 *   - `@prefix` declarations, so an IRI reads as `prov:Activity`;
 *   - predicate lists indented under one subject, `a` for `rdf:type`; and
 *   - a blank line between subjects.
 *
 * A block does not carry its own `@prefix` declarations. The log keeps one
 * header at the top of the file and the writer reconciles it across appends, so
 * a reviewer reads the declarations once instead of once per mutation. The
 * block is still parseable on its own only when that header is prepended to it,
 * which is what the replay does — see `appendMutation.ts`.
 *
 * `prefixes` therefore reports what a block used, so the writer can widen the
 * file header when a block introduces a namespace the header does not name yet.
 */

/**
 * Prefixes offered to a mutation block.
 *
 * Deliberately the same labels the gateway's `collectPrefixes` uses, so an IRI
 * compacts to the same name whether it is read from `mutations.trig` or from a
 * gateway response. Only the ones a block actually uses are written.
 */
const KNOWN_PREFIXES: ReadonlyArray<readonly [string, string]> = [
  ["rdf", "http://www.w3.org/1999/02/22-rdf-syntax-ns#"],
  ["rdfs", "http://www.w3.org/2000/01/rdf-schema#"],
  ["owl", "http://www.w3.org/2002/07/owl#"],
  ["xsd", "http://www.w3.org/2001/XMLSchema#"],
  ["skos", "http://www.w3.org/2004/02/skos/core#"],
  ["dcterms", "http://purl.org/dc/terms/"],
  ["dcat", "http://www.w3.org/ns/dcat#"],
  ["prov", "http://www.w3.org/ns/prov#"],
  ["foaf", "http://xmlns.com/foaf/0.1/"],
  ["schema", "http://schema.org/"],
  ["sosa", "http://www.w3.org/ns/sosa/"],
  ["bcfOWL", "https://w3id.org/bcfOWL#"],
  ["bot", "https://w3id.org/bot#"],
  ["spot", "https://w3id.org/spot#"],
  ["gom", "https://w3id.org/gom#"],
];

const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";

/**
 * The local part a prefixed name needs.
 *
 * Turtle's PN_LOCAL grammar is wider than this, but a generated IRI that fails
 * the test simply stays in full `<...>` form. Being conservative here is what
 * keeps the output parseable without a full grammar implementation.
 */
const SAFE_LOCAL_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.\-]*$/u;

interface PrefixTable {
  /** Prefixes actually used, in declaration order. */
  used: Array<readonly [string, string]>;
  /** Compacts an IRI, or returns undefined when it has to stay expanded. */
  compact: (value: string) => string | undefined;
}

/**
 * Namespaces the block invents, named `data`, `data1`, and so on.
 *
 * The dataset's own IRIs are the most repeated text in a mutation file and the
 * least predictable: they depend on the gateway's public base IRI, so they
 * cannot be listed in `KNOWN_PREFIXES`. Deriving them from the block itself is
 * what turns the long `<http://localhost:4000/scene/bcf/topic_5a52…>` lines
 * into something a reviewer can scan.
 *
 * A namespace only earns a prefix if the block mentions it more than once.
 * Declaring a prefix used a single time trades one long IRI for two.
 */
function deriveDataPrefixes(
  iris: Iterable<string>,
  known: (value: string) => string | undefined,
  inherited: ReadonlyArray<readonly [string, string]> = [],
): Array<readonly [string, string]> {
  const counts = new Map<string, number>();
  for (const value of iris) {
    if (known(value)) continue;
    const cut = Math.max(value.lastIndexOf("#"), value.lastIndexOf("/"));
    if (cut < 0) continue;
    const namespace = value.slice(0, cut + 1);
    const local = value.slice(cut + 1);
    if (!SAFE_LOCAL_NAME.test(local)) continue;
    counts.set(namespace, (counts.get(namespace) ?? 0) + 1);
  }

  // A namespace the file header already names keeps that name, whatever this
  // block's own counts would have chosen. The header is shared by every block,
  // so `data:` has to mean one thing for the whole file. An inherited name is
  // also worth using on a single mention, because the header already paid for
  // the declaration.
  const taken = new Set(inherited.map(([name]) => name));
  const result = [...inherited];
  const claimed = new Set(result.map(([, namespace]) => namespace));

  // Longest namespace first, so the most specific one wins the shortest name
  // and nested namespaces stay distinguishable.
  const namespaces = [...counts]
    .filter(([namespace, count]) => count > 1 && !claimed.has(namespace))
    .map(([namespace]) => namespace)
    .sort((a, b) => b.length - a.length || a.localeCompare(b));

  let index = 0;
  for (const namespace of namespaces) {
    let name = index === 0 ? "data" : `data${index}`;
    while (taken.has(name)) name = `data${++index}`;
    taken.add(name);
    result.push([name, namespace] as const);
    index++;
  }
  return result;
}

function buildPrefixTable(
  iris: Iterable<string>,
  inherited: ReadonlyArray<readonly [string, string]> = [],
): PrefixTable {
  const all = [...iris];

  const lookupIn = (
    table: ReadonlyArray<readonly [string, string]>,
    value: string,
  ): string | undefined => {
    for (const [prefix, namespace] of table) {
      if (!value.startsWith(namespace)) continue;
      const local = value.slice(namespace.length);
      if (!SAFE_LOCAL_NAME.test(local)) continue;
      return `${prefix}:${local}`;
    }
    return undefined;
  };

  const known = (value: string) => lookupIn(KNOWN_PREFIXES, value);
  const dataPrefixes = deriveDataPrefixes(all, known, inherited);
  const lookup = (value: string) =>
    known(value) ?? lookupIn(dataPrefixes, value);

  const used = new Map<string, string>();
  for (const value of all) {
    const compacted = lookup(value);
    if (!compacted) continue;
    const prefix = compacted.slice(0, compacted.indexOf(":"));
    const namespace = [...KNOWN_PREFIXES, ...dataPrefixes].find(
      ([name]) => name === prefix,
    )![1];
    used.set(prefix, namespace);
  }

  return {
    // Vocabulary prefixes first, then the dataset's own, each alphabetical.
    used: [...used].sort(([a], [b]) => {
      const aData = a.startsWith("data");
      const bData = b.startsWith("data");
      if (aData !== bData) return aData ? 1 : -1;
      return a.localeCompare(b);
    }),
    compact: lookup,
  };
}

/** Every IRI a block mentions, including the ones inside its triple terms. */
function collectIris(triples: CommandTriple[]): string[] {
  const iris: string[] = [];
  const visitTerm = (term: CommandTerm): void => {
    if (term.kind === "literal") {
      if (term.datatype) iris.push(term.datatype);
      return;
    }
    const tripleTerm = parseTripleTermMarker(term.value);
    if (tripleTerm) {
      visitTriple(tripleTerm);
      return;
    }
    iris.push(term.value);
  };
  const visitTriple = (triple: CommandTriple): void => {
    iris.push(triple.subject, triple.predicate);
    visitTerm(triple.object);
  };
  for (const triple of triples) visitTriple(triple);
  return iris;
}

function writeIri(value: string, prefixes: PrefixTable): string {
  return prefixes.compact(value) ?? `<${value}>`;
}

function writeTerm(term: CommandTerm, prefixes: PrefixTable): string {
  if (term.kind === "iri") {
    const tripleTerm = parseTripleTermMarker(term.value);
    if (tripleTerm) {
      return `<<( ${writeIri(tripleTerm.subject, prefixes)} ${writeIri(
        tripleTerm.predicate,
        prefixes,
      )} ${writeTerm(tripleTerm.object, prefixes)} )>>`;
    }
    return writeIri(term.value, prefixes);
  }

  // Literals keep the escaping the flat serializer already got right; only the
  // datatype IRI is compacted.
  const lexical = serializeTerm({ ...term, datatype: undefined });
  if (term.language || !term.datatype) return lexical;
  return `${lexical}^^${writeIri(term.datatype, prefixes)}`;
}

function writePredicate(value: string, prefixes: PrefixTable): string {
  // `a` is the idiom every hand-authored file in `data/` uses.
  return value === RDF_TYPE ? "a" : writeIri(value, prefixes);
}

/**
 * Groups triples by subject, keeping first-seen order.
 *
 * Order is not cosmetic here. The pipeline emits a block in a meaningful
 * sequence — domain triples, then the activity, then one reifier per asserted
 * statement — and re-sorting would hide that structure from a reviewer.
 */
function groupBySubject(
  triples: CommandTriple[],
): Array<[string, CommandTriple[]]> {
  const groups = new Map<string, CommandTriple[]>();
  for (const triple of triples) {
    const group = groups.get(triple.subject);
    if (group) group.push(triple);
    else groups.set(triple.subject, [triple]);
  }
  return [...groups];
}

export interface MutationDocumentHeader {
  /** What the mutation did, e.g. `Topic updated`. */
  label?: string;
  /** The resource the command targeted. */
  resourceIri?: string;
  /** The actor the mutation is attributed to. */
  actorIri?: string;
  /** Commit time, as an ISO 8601 string. */
  committedAt?: string;
  /** Set on the retraction block, which records removals rather than additions. */
  kind?: "delta" | "retraction";
  /**
   * Prefixes that another block of the same commit already uses, as
   * `[name, namespace]`.
   *
   * Passing them keeps a name meaning the same thing in the asserted and the
   * retracted block of one commit.
   */
  inheritedPrefixes?: ReadonlyArray<readonly [string, string]>;
}

/** A rendered block and the prefixes it needs to parse. */
export interface MutationDocument {
  /** The block, without `@prefix` lines. */
  body: string;
  /** Every prefix the body uses, as `[name, namespace]`. */
  prefixes: Array<readonly [string, string]>;
}

function writeHeader(
  header: MutationDocumentHeader,
  prefixes: PrefixTable,
): string[] {
  const lines = ["#".repeat(79)];
  const title = header.kind === "retraction" ? "Retracted" : "Mutation";
  lines.push(`# ${title}${header.label ? `: ${header.label}` : ""}`);
  if (header.resourceIri) {
    lines.push(`#   resource:  ${writeIri(header.resourceIri, prefixes)}`);
  }
  if (header.actorIri) {
    lines.push(`#   actor:     ${writeIri(header.actorIri, prefixes)}`);
  }
  if (header.committedAt) {
    lines.push(`#   committed: ${header.committedAt}`);
  }
  lines.push("#".repeat(79));
  return lines;
}

/** Renders `@prefix` lines, aligned so the namespaces line up. */
export function serializePrefixHeader(
  prefixes: ReadonlyArray<readonly [string, string]>,
): string {
  if (prefixes.length === 0) return "";
  const width = Math.max(...prefixes.map(([name]) => name.length));
  return `${prefixes
    .map(
      ([name, namespace]) =>
        `@prefix ${`${name}:`.padEnd(width + 2)} <${namespace}> .`,
    )
    .join("\n")}\n`;
}

/**
 * Renders one committed block as readable TriG, without `@prefix` lines.
 *
 * The body parses to exactly the triples `serializeDelta` would produce for the
 * same input, but only once the returned `prefixes` are declared ahead of it.
 * The log keeps them in a single file header; see `appendMutation.ts`.
 */
export function serializeMutationBlock(
  triples: CommandTriple[],
  header: MutationDocumentHeader = {},
): MutationDocument {
  if (triples.length === 0) return { body: "", prefixes: [] };

  const prefixes = buildPrefixTable(
    [
      ...collectIris(triples),
      ...(header.resourceIri ? [header.resourceIri] : []),
      ...(header.actorIri ? [header.actorIri] : []),
    ],
    header.inheritedPrefixes ?? [],
  );

  const lines = writeHeader(header, prefixes);

  for (const [subject, group] of groupBySubject(triples)) {
    lines.push("");
    lines.push(writeIri(subject, prefixes));
    group.forEach((triple, index) => {
      const terminator = index === group.length - 1 ? " ." : " ;";
      lines.push(
        `    ${writePredicate(triple.predicate, prefixes)} ${writeTerm(
          triple.object,
          prefixes,
        )}${terminator}`,
      );
    });
  }

  return { body: `${lines.join("\n")}\n`, prefixes: prefixes.used };
}
