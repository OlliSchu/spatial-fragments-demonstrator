/**
 * Prefixes that the gateway always knows. Dataset declarations overwrite these
 * entries, so an author keeps control over the labels in their own data.
 */
const BASE_PREFIXES: ReadonlyArray<readonly [string, string]> = [
  ["rdf", "http://www.w3.org/1999/02/22-rdf-syntax-ns#"],
  ["rdfs", "http://www.w3.org/2000/01/rdf-schema#"],
  ["owl", "http://www.w3.org/2002/07/owl#"],
  ["xsd", "http://www.w3.org/2001/XMLSchema#"],
  ["sh", "http://www.w3.org/ns/shacl#"],
  ["skos", "http://www.w3.org/2004/02/skos/core#"],
  ["dcterms", "http://purl.org/dc/terms/"],
  ["dcat", "http://www.w3.org/ns/dcat#"],
  ["prov", "http://www.w3.org/ns/prov#"],
  ["foaf", "http://xmlns.com/foaf/0.1/"],
  ["schema", "http://schema.org/"],
  ["sosa", "http://www.w3.org/ns/sosa/"],
  ["qudt", "http://qudt.org/schema/qudt/"],
  ["unit", "http://qudt.org/vocab/unit/"],
  ["bcfOWL", "https://w3id.org/bcfOWL#"],
  ["bot", "https://w3id.org/bot#"],
  ["spot", "https://w3id.org/spot#"],
  ["gom", "https://w3id.org/gom#"],
  ["dot", "https://w3id.org/dot#"],
  // Used by the service description and the profiles the gateway serves.
  ["sd", "http://www.w3.org/ns/sparql-service-description#"],
  ["void", "http://rdfs.org/ns/void#"],
  ["prof", "http://www.w3.org/ns/dx/prof/"],
  ["role", "http://www.w3.org/ns/dx/prof/role/"],
  ["formats", "http://www.w3.org/ns/formats/"],
];

/**
 * Reads `@prefix` and `PREFIX` declarations from one Turtle or TriG source.
 * A full parse is unnecessary here, because Oxigraph already validated the
 * document and the declaration syntax is unambiguous.
 */
export function readPrefixDeclarations(source: string): Map<string, string> {
  const prefixes = new Map<string, string>();
  const pattern =
    /(?:^|\s)(?:@prefix|PREFIX)\s+([A-Za-z][\w.-]*|)\s*:\s*<([^>]*)>/giu;
  for (const match of source.matchAll(pattern)) {
    const [, prefix, namespace] = match;
    if (prefix !== undefined && namespace) {
      prefixes.set(prefix, namespace);
    }
  }
  return prefixes;
}

/**
 * Merges the built-in prefixes with the declarations of the dataset files.
 * A later declaration replaces an earlier one for the same prefix. A
 * namespace that already has a prefix keeps the first prefix, so the result
 * stays a bijection and each IRI compacts to one stable label.
 */
export function collectPrefixes(
  sources: Iterable<string>,
): Map<string, string> {
  const merged = new Map<string, string>(BASE_PREFIXES);
  for (const source of sources) {
    for (const [prefix, namespace] of readPrefixDeclarations(source)) {
      merged.set(prefix, namespace);
    }
  }

  const byNamespace = new Map<string, string>();
  for (const [prefix, namespace] of merged) {
    const existing = byNamespace.get(namespace);
    if (existing === undefined || prefix.length < existing.length) {
      byNamespace.set(namespace, prefix);
    }
  }

  return new Map(
    [...byNamespace].map(([namespace, prefix]) => [prefix, namespace]),
  );
}
