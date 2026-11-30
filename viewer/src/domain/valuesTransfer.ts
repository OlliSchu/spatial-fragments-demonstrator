/**
 * Copies the parameters of one query into a related query.
 *
 * A scenario query keeps its parameters in one `VALUES` row, for example the
 * damage and the radius of E1. The queries that the viewer runs beside it —
 * the candidates and the query that must find the same results — must ask
 * about the same damage with the same radius. If the user changes the radius
 * in the editor, the related queries must follow, or the comparison is wrong.
 *
 * Only the first `VALUES` block of each query with the form
 * `VALUES (?a ?b) { (x y) }` takes part. A variable that the target names and
 * the source does not name keeps the value of the target.
 */

const VALUES_ROW =
  /VALUES\s*\(([^)]*)\)\s*\{\s*\(((?:[^()"']|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')*)\)\s*\}/i;

/** Splits a VALUES row into terms. A quoted string with spaces stays one term. */
export function valuesTerms(row: string): string[] {
  return (
    row.match(
      /"(?:[^"\\]|\\.)*"(?:@[\w-]+|\^\^\S+)?|'(?:[^'\\]|\\.)*'(?:@[\w-]+|\^\^\S+)?|<[^>]*>|\S+/g,
    ) ?? []
  );
}

/** `VALUES ?a { x }`: one variable, without parentheses. */
const VALUES_SINGLE =
  /VALUES\s*[?$](\w+)\s*\{\s*("(?:[^"\\]|\\.)*"\S*|'(?:[^'\\]|\\.)*'\S*|<[^>]*>|[^\s{}]+)\s*\}/i;

/** The variables and the terms of the first single-row VALUES block. */
export function valuesRow(query: string): Map<string, string> | undefined {
  const match = query.match(VALUES_ROW);
  if (!match) {
    const single = query.match(VALUES_SINGLE);
    return single ? new Map([[single[1]!, single[2]!]]) : undefined;
  }
  const variables = (match[1] ?? "")
    .trim()
    .split(/\s+/)
    .map((name) => name.replace(/^[?$]/, ""));
  const values = valuesTerms(match[2] ?? "");
  if (variables.length !== values.length) return undefined;
  return new Map(variables.map((name, index) => [name, values[index]!]));
}

/**
 * The target query with the values of the source for the variables that both
 * name. Returns the target unchanged when either query has no such block.
 */
export function withValuesOf(source: string, target: string): string {
  const from = valuesRow(source);
  const match = target.match(VALUES_ROW);
  const to = valuesRow(target);
  if (!from || !match || !to) return target;
  const variables = [...to.keys()];
  const row = variables.map((name) => from.get(name) ?? to.get(name)!);
  const block = `VALUES (${variables.map((name) => `?${name}`).join(" ")}) {\n    (${row.join(" ")})\n  }`;
  // A function, so that a "$" in a value is not read as a replacement pattern.
  return target.replace(VALUES_ROW, () => block);
}

/** The prefixes that the prologue of a query declares. */
function prefixesOf(query: string): Map<string, string> {
  const prefixes = new Map<string, string>();
  for (const match of query.matchAll(/PREFIX\s+([\w.-]*):\s*<([^>]*)>/gi)) {
    prefixes.set(match[1]!, match[2]!);
  }
  return prefixes;
}

/** One VALUES term as an RDF term, or undefined for UNDEF and blank nodes. */
function termOf(
  token: string,
  prefixes: ReadonlyMap<string, string>,
): { termType: string; value: string } | undefined {
  if (token.startsWith("<") && token.endsWith(">"))
    return { termType: "NamedNode", value: token.slice(1, -1) };
  const quoted = token.match(/^(["'])((?:\\.|(?!\1).)*)\1/);
  if (quoted) return { termType: "Literal", value: quoted[2]! };
  if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(token))
    return { termType: "Literal", value: token };
  if (/^(true|false)$/.test(token))
    return { termType: "Literal", value: token };
  const prefixed = token.match(/^([\w.-]*):(.*)$/);
  const namespace = prefixed ? prefixes.get(prefixed[1]!) : undefined;
  if (namespace !== undefined)
    return { termType: "NamedNode", value: namespace + prefixed![2]! };
  return undefined;
}

/**
 * The first single-row VALUES block of a query as RDF terms.
 *
 * The parameters of a scenario, for example the damage and the radius, are in
 * this row and need not be in the result rows. The viewer reads them here, so
 * that a query can return only the columns that a reader needs.
 */
export function valuesBindings(
  query: string,
): Map<string, { termType: string; value: string }> {
  const row = valuesRow(query);
  const prefixes = prefixesOf(query);
  const bindings = new Map<string, { termType: string; value: string }>();
  for (const [name, token] of row ?? []) {
    const term = termOf(token, prefixes);
    if (term) bindings.set(name, term);
  }
  return bindings;
}
