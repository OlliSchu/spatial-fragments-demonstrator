/**
 * Evaluation E1: implicit links in the Domhof 6 project.
 *
 * Which pictures are near a damage, although no statement links a picture to
 * the damage? Three queries in `semantic/queries/evaluation/` ask this:
 *
 * - `e1-asset-space.sparql`: from the AssetSpace, in the storey of the damage
 * - `e1-document-space.sparql`: from the plan of the storey (DocumentSpace)
 * - `e1-metric-only.sparql`: by distance only, without the storey
 *
 * The first two queries must find the same pictures. The pictures that only
 * the third query finds are the candidates that the storey excludes.
 */
import type { ResultRow } from "#shared/evaluation/index.js";

import { readRepositoryFile, type ServedGraph } from "../services.js";

const QUERIES = "semantic/queries/evaluation/";

export interface E1Result {
  assetSpace: string[];
  documentSpace: string[];
  metricOnly: string[];
  /** Found by distance only, but not in the storey of the damage. */
  excluded: string[];
  /** Whether the AssetSpace and the DocumentSpace give the same pictures. */
  sameResults: boolean;
}

/** The pictures of the rows, without duplicates, in IRI order. */
function pictures(rows: readonly ResultRow[]): string[] {
  return [...new Set(rows.map((row) => row.picture ?? ""))]
    .filter(Boolean)
    .sort();
}

async function picturesOf(graph: ServedGraph, file: string): Promise<string[]> {
  return pictures(await graph.select(await readRepositoryFile(QUERIES + file)));
}

export async function runE1(graph: ServedGraph): Promise<E1Result> {
  const assetSpace = await picturesOf(graph, "e1-asset-space.sparql");
  const documentSpace = await picturesOf(graph, "e1-document-space.sparql");
  const metricOnly = await picturesOf(graph, "e1-metric-only.sparql");
  const found = new Set(assetSpace);
  return {
    assetSpace,
    documentSpace,
    metricOnly,
    excluded: metricOnly.filter((picture) => !found.has(picture)),
    sameResults: assetSpace.join("\n") === documentSpace.join("\n"),
  };
}

/** The lines that `npm run eval:e1` prints. */
export function describeE1(result: E1Result): string[] {
  const short = (iri: string) => iri.replace(/^<.*\/scene\/(.*)>$/u, "$1");
  return [
    `From the AssetSpace: ${result.assetSpace.length} pictures`,
    ...result.assetSpace.map((picture) => `  ${short(picture)}`),
    `From the DocumentSpace: ${result.documentSpace.length} pictures (${result.sameResults ? "the same" : "DIFFERENT"})`,
    `By distance only: ${result.metricOnly.length} pictures`,
    `Excluded by the storey: ${result.excluded.length} pictures`,
    ...result.excluded.map((picture) => `  ${short(picture)}`),
  ];
}
