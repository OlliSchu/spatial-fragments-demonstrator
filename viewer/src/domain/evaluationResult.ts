import type { EvaluationQuery } from "./scenarioManifest.js";

/**
 * What the rows of an evaluation query mean for the scene.
 *
 * The manifest names the variables. A query that the user writes has no
 * manifest entry, so every IRI in its rows that is a space, or that a space
 * represents, becomes a result. The user then sees any query in the scene
 * without extra code.
 */

/** One row of a SELECT result: the variable name and its term. */
export type ResultRow = ReadonlyMap<
  string,
  { termType: string; value?: string }
>;

/** What the viewer knows about the spaces of the loaded dataset. */
export interface SceneLookup {
  isEntity(iri: string): boolean;
  /** The spaces that `spot:represents` the resource. */
  spacesOf(iri: string): readonly string[];
}

export interface EvaluationScene {
  originEntityIds: string[];
  scopeEntityIds: string[];
  /** The spaces that the query found, in the order of the rows. */
  resultEntityIds: string[];
  /** The root space of the context to open, if the query names one. */
  contextRootId?: string;
  radius?: number;
}

function iriValues(rows: readonly ResultRow[], variable: string): string[] {
  const values: string[] = [];
  for (const row of rows) {
    const term = row.get(variable);
    if (term?.termType === "NamedNode" && term.value) values.push(term.value);
  }
  return [...new Set(values)];
}

/** The spaces for an IRI: the IRI itself, or the spaces that represent it. */
function spacesFor(iri: string, lookup: SceneLookup): string[] {
  if (lookup.isEntity(iri)) return [iri];
  return [...lookup.spacesOf(iri)];
}

function spacesOfVariable(
  rows: readonly ResultRow[],
  variable: string | undefined,
  lookup: SceneLookup,
): string[] {
  if (!variable) return [];
  return [
    ...new Set(
      iriValues(rows, variable).flatMap((iri) => spacesFor(iri, lookup)),
    ),
  ];
}

function firstNumber(
  rows: readonly ResultRow[],
  variable: string | undefined,
): number | undefined {
  if (!variable) return undefined;
  for (const row of rows) {
    const term = row.get(variable);
    if (term?.termType !== "Literal" || term.value === undefined) continue;
    const value = Number.parseFloat(term.value);
    if (Number.isFinite(value) && value > 0) return value;
  }
  return undefined;
}

export function evaluationScene(
  rows: readonly ResultRow[],
  query: Partial<EvaluationQuery> | undefined,
  lookup: SceneLookup,
): EvaluationScene {
  const originEntityIds = spacesOfVariable(rows, query?.originVariable, lookup);
  const scopeEntityIds = spacesOfVariable(rows, query?.scopeVariable, lookup);
  const contextRootId = query?.contextVariable
    ? iriValues(rows, query.contextVariable).find((iri) => lookup.isEntity(iri))
    : undefined;
  const radius = firstNumber(rows, query?.radiusVariable);

  let resultEntityIds: string[];
  if (query?.resultVariable) {
    resultEntityIds = spacesOfVariable(rows, query.resultVariable, lookup);
  } else {
    // A query without a result variable: every space in the rows, less the
    // spaces that the manifest gives another role.
    const named = new Set([
      ...originEntityIds,
      ...scopeEntityIds,
      ...(contextRootId ? [contextRootId] : []),
    ]);
    const found: string[] = [];
    for (const row of rows) {
      for (const term of row.values()) {
        if (term.termType !== "NamedNode" || !term.value) continue;
        for (const space of spacesFor(term.value, lookup)) {
          if (!named.has(space)) found.push(space);
        }
      }
    }
    resultEntityIds = [...new Set(found)];
  }

  return {
    originEntityIds,
    scopeEntityIds,
    resultEntityIds,
    ...(contextRootId ? { contextRootId } : {}),
    ...(radius !== undefined ? { radius } : {}),
  };
}

/** The candidates that the main query does not find, in their order. */
export function excludedEntityIds(
  resultEntityIds: readonly string[],
  candidateEntityIds: readonly string[],
): string[] {
  const results = new Set(resultEntityIds);
  return candidateEntityIds.filter((id) => !results.has(id));
}

export interface ResultComparison {
  equal: boolean;
  /** Found only by the query on screen. */
  onlyHere: string[];
  /** Found only by the query it is compared with. */
  onlyThere: string[];
}

/** Compares two result sets. The order of the results does not matter. */
export function compareResults(
  here: readonly string[],
  there: readonly string[],
): ResultComparison {
  const hereSet = new Set(here);
  const thereSet = new Set(there);
  const onlyHere = [...hereSet].filter((id) => !thereSet.has(id));
  const onlyThere = [...thereSet].filter((id) => !hereSet.has(id));
  return {
    equal: onlyHere.length === 0 && onlyThere.length === 0,
    onlyHere,
    onlyThere,
  };
}
