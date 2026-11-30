export type RdfTermLike = {
  termType: string;
  value?: string;
  language?: string;
  direction?: string;
  datatype?: RdfTermLike;
  subject?: RdfTermLike;
  predicate?: RdfTermLike;
  object?: RdfTermLike;
  graph?: RdfTermLike;
};

const XSD_STRING = "http://www.w3.org/2001/XMLSchema#string";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";

const COMMON_PREFIXES = new Map<string, string>([
  ["rdf", "http://www.w3.org/1999/02/22-rdf-syntax-ns#"],
  ["rdfs", "http://www.w3.org/2000/01/rdf-schema#"],
  ["owl", "http://www.w3.org/2002/07/owl#"],
  ["xsd", "http://www.w3.org/2001/XMLSchema#"],
  ["vann", "http://purl.org/vocab/vann/"],
  ["dcterms", "http://purl.org/dc/terms/"],
  ["dcat", "http://www.w3.org/ns/dcat#"],
  ["prov", "http://www.w3.org/ns/prov#"],
  ["sosa", "http://www.w3.org/ns/sosa/"],
  ["skos", "http://www.w3.org/2004/02/skos/core#"],
  ["bot", "https://w3id.org/bot#"],
  ["spot", "https://w3id.org/spot#"],
  ["spot-am", "https://w3id.org/spot/am#"],
  ["spot-sg", "https://w3id.org/spot/sg#"],
  [
    "spot-q",
    "https://design-computation-rwth.github.io/spot-demonstrator/spot-q#",
  ],
  ["reloc", "https://w3id.org/reloc#"],
  ["qudt", "http://qudt.org/schema/qudt/"],
  ["unit", "http://qudt.org/vocab/unit/"],
  ["gom", "https://w3id.org/gom#"],
  ["dot", "https://w3id.org/dot#"],
  ["schema", "http://schema.org/"],
  ["foaf", "http://xmlns.com/foaf/0.1/"],
  ["domhof", "https://example.org/domhof/"],
]);

function escapeLiteral(value: string) {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t");
}

function isTerm(term: unknown): term is RdfTermLike {
  return typeof term === "object" && term !== null && "termType" in term;
}

function prefixesForQuery(query: string) {
  const prefixes = new Map(COMMON_PREFIXES);
  const prefixPattern = /\bPREFIX\s+([A-Za-z][\w-]*|)\s*:\s*<([^>]*)>/giu;
  for (const match of query.matchAll(prefixPattern)) {
    prefixes.set(match[1]!, match[2]!);
  }
  return prefixes;
}

function compactIri(
  iri: string,
  prefixes: Map<string, string>,
  usedPrefixes: Set<string>,
) {
  const candidates = [...prefixes].sort(
    (left, right) => right[1].length - left[1].length,
  );
  for (const [prefix, namespace] of candidates) {
    if (!iri.startsWith(namespace)) continue;
    const localName = iri.slice(namespace.length);
    // A deliberately conservative PN_LOCAL subset. Unusual IRIs remain valid
    // because they fall back to the full <IRI> notation.
    if (!/^[A-Za-z_][A-Za-z0-9._~-]*$/u.test(localName)) continue;
    usedPrefixes.add(prefix);
    return `${prefix}:${localName}`;
  }
  return `<${iri}>`;
}

function formatRdfTermWithPrefixes(
  term: unknown,
  prefixes: Map<string, string>,
  usedPrefixes: Set<string>,
): string {
  if (!isTerm(term)) return String(term ?? "");

  switch (term.termType) {
    case "NamedNode":
      return compactIri(term.value ?? "", prefixes, usedPrefixes);
    case "BlankNode":
      return `_:${term.value ?? ""}`;
    case "Variable":
      return `?${term.value ?? ""}`;
    case "DefaultGraph":
      return "";
    case "Literal": {
      const lexical = `"${escapeLiteral(term.value ?? "")}"`;
      if (term.language) {
        return `${lexical}@${term.language}${term.direction ? `--${term.direction}` : ""}`;
      }
      const datatype = term.datatype?.value;
      return datatype && datatype !== XSD_STRING
        ? `${lexical}^^${compactIri(datatype, prefixes, usedPrefixes)}`
        : lexical;
    }
    case "Quad":
      return `<<( ${formatRdfTermWithPrefixes(term.subject, prefixes, usedPrefixes)} ${formatRdfTermWithPrefixes(term.predicate, prefixes, usedPrefixes)} ${formatRdfTermWithPrefixes(term.object, prefixes, usedPrefixes)} )>>`;
    default:
      return term.value ?? String(term);
  }
}

/** Creates a stable term formatter using the prefixes from an executed query. */
export function createQueryTermFormatter(query: string) {
  const prefixes = prefixesForQuery(query);
  return (term: unknown) =>
    formatRdfTermWithPrefixes(term, prefixes, new Set());
}

function containsRdf12Term(term: unknown): boolean {
  if (!isTerm(term)) return false;
  if (term.termType === "Literal" && term.direction) return true;
  if (term.termType !== "Quad") return false;
  return (
    term.subject?.termType === "Quad" ||
    term.object?.termType === "Quad" ||
    containsRdf12Term(term.subject) ||
    containsRdf12Term(term.object)
  );
}

function formatTurtlePredicate(
  term: unknown,
  prefixes: Map<string, string>,
  usedPrefixes: Set<string>,
) {
  if (
    isTerm(term) &&
    term.termType === "NamedNode" &&
    term.value === RDF_TYPE
  ) {
    return "a";
  }
  return formatRdfTermWithPrefixes(term, prefixes, usedPrefixes);
}

type PredicateObjects = Map<string, string[]>;
type SubjectGroups = Map<string, PredicateObjects>;

function addGroupedTriple(
  groups: SubjectGroups,
  subject: string,
  predicate: string,
  object: string,
) {
  let predicates = groups.get(subject);
  if (!predicates) {
    predicates = new Map();
    groups.set(subject, predicates);
  }
  let objects = predicates.get(predicate);
  if (!objects) {
    objects = [];
    predicates.set(predicate, objects);
  }
  if (!objects.includes(object)) objects.push(object);
}

function renderSubjectGroups(groups: SubjectGroups, indent = "") {
  const blocks: string[] = [];
  for (const [subject, predicates] of groups) {
    const lines = [`${indent}${subject}`];
    const predicateEntries = [...predicates];
    predicateEntries.forEach(([predicate, objects], predicateIndex) => {
      const predicateEnd =
        predicateIndex === predicateEntries.length - 1 ? " ." : " ;";
      lines.push(
        `${indent}    ${predicate} ${objects[0]}${objects.length > 1 ? " ," : predicateEnd}`,
      );
      objects.slice(1).forEach((object, objectIndex) => {
        const isLastObject = objectIndex === objects.length - 2;
        lines.push(
          `${indent}        ${object}${isLastObject ? predicateEnd : " ,"}`,
        );
      });
    });
    blocks.push(lines.join("\n"));
  }
  return blocks.join("\n\n");
}

/** Serializes an RDF/JS term returned by Oxigraph or Comunica. */
export function formatRdfTerm(term: unknown): string {
  if (!isTerm(term)) return String(term ?? "");

  switch (term.termType) {
    case "NamedNode":
      return `<${term.value ?? ""}>`;
    case "BlankNode":
      return `_:${term.value ?? ""}`;
    case "Variable":
      return `?${term.value ?? ""}`;
    case "DefaultGraph":
      return "";
    case "Literal": {
      const lexical = `"${escapeLiteral(term.value ?? "")}"`;
      if (term.language) {
        return `${lexical}@${term.language}${term.direction ? `--${term.direction}` : ""}`;
      }
      const datatype = term.datatype?.value;
      return datatype && datatype !== XSD_STRING
        ? `${lexical}^^<${datatype}>`
        : lexical;
    }
    case "Quad":
      return `<<( ${formatRdfTerm(term.subject)} ${formatRdfTerm(term.predicate)} ${formatRdfTerm(term.object)} )>>`;
    default:
      return term.value ?? String(term);
  }
}

export function formatRdfQuad(quad: unknown): string {
  if (!isTerm(quad) || quad.termType !== "Quad") return formatRdfTerm(quad);
  const graph =
    quad.graph && quad.graph.termType !== "DefaultGraph"
      ? ` ${formatRdfTerm(quad.graph)}`
      : "";
  return `${formatRdfTerm(quad.subject)} ${formatRdfTerm(quad.predicate)} ${formatRdfTerm(quad.object)}${graph} .`;
}

/**
 * Serializes a CONSTRUCT/DESCRIBE result as compact, readable Turtle (or TriG
 * if a result unexpectedly contains named-graph quads). Subjects are emitted
 * once, repeated predicates use comma lists, predicates use semicolons, and
 * individuals are separated by blank lines. Prefixes declared by the query
 * take precedence over the app's common prefixes.
 */
export function formatRdfGraph(quads: unknown[], query: string): string {
  const prefixes = prefixesForQuery(query);
  const usedPrefixes = new Set<string>();
  const defaultGraphGroups: SubjectGroups = new Map();
  const namedGraphGroups = new Map<string, SubjectGroups>();
  const looseTerms: string[] = [];
  let requiresRdf12 = false;

  for (const quad of quads) {
    if (!isTerm(quad) || quad.termType !== "Quad") {
      looseTerms.push(formatRdfTermWithPrefixes(quad, prefixes, usedPrefixes));
      continue;
    }

    requiresRdf12 ||= containsRdf12Term(quad);
    const subject = formatRdfTermWithPrefixes(
      quad.subject,
      prefixes,
      usedPrefixes,
    );
    const predicate = formatTurtlePredicate(
      quad.predicate,
      prefixes,
      usedPrefixes,
    );
    const object = formatRdfTermWithPrefixes(
      quad.object,
      prefixes,
      usedPrefixes,
    );
    if (quad.graph && quad.graph.termType !== "DefaultGraph") {
      const graph = formatRdfTermWithPrefixes(
        quad.graph,
        prefixes,
        usedPrefixes,
      );
      let groups = namedGraphGroups.get(graph);
      if (!groups) {
        groups = new Map();
        namedGraphGroups.set(graph, groups);
      }
      addGroupedTriple(groups, subject, predicate, object);
    } else {
      addGroupedTriple(defaultGraphGroups, subject, predicate, object);
    }
  }

  const sections: string[] = [];
  const defaultGraph = renderSubjectGroups(defaultGraphGroups);
  if (defaultGraph) sections.push(defaultGraph);
  for (const [graph, groups] of namedGraphGroups) {
    sections.push(`${graph} {\n${renderSubjectGroups(groups, "    ")}\n}`);
  }
  if (looseTerms.length) sections.push(looseTerms.join("\n"));
  if (sections.length === 0) return "";

  const declarations = [...usedPrefixes]
    .sort((left, right) => left.localeCompare(right))
    .map((prefix) => `PREFIX ${prefix}: <${prefixes.get(prefix)}>`);
  const header = requiresRdf12
    ? ['VERSION "1.2"', ...declarations]
    : declarations;
  const body = sections.join("\n\n");
  return header.length > 0 ? `${header.join("\n")}\n\n${body}` : body;
}
