import type { EndpointConfiguration } from "./endpoints.js";
import type {
  SpatialQueryIntent,
  SpatialQueryResult,
} from "../domain/spatialQueryIntent.js";
import { withServiceEndpoint } from "../lib/sparql/index.js";

import { iriTerm, withIri, withValues } from "../domain/queryParameters.js";
import { buildSpatialQuery } from "./spatialQueryAdapter.js";

export class SpatialQueryError extends Error {
  override readonly name = "SpatialQueryError";
}

interface SparqlJsonBinding {
  type: "uri" | "literal" | "bnode";
  value: string;
}

interface SparqlJsonResponse {
  results: { bindings: Array<Record<string, SparqlJsonBinding>> };
}

/**
 * The plan-scope queries, from `semantic/queries/spatial-viewer`. The client
 * fills in their VALUES rows, their placeholder IRIs, and the SPOT-Q
 * endpoint.
 */
export interface PlanScopeQueries {
  storeySpacesOfSheets: string;
  storeysOfSheets: string;
  sectionSpacesOfSheets: string;
  matricesOfPairs: string;
}

const ASSET_ROOT_PLACEHOLDER = "urn:spatial-viewer:asset-root";

/**
 * Sends the plan-scope queries to the gateway's federated `/sparql`, never
 * straight to the satellite. The class filters (`?ref a bot:Storey`) are
 * graph patterns that only the main store can answer, and the satellite
 * refuses anything but property functions — so the join has to happen at the
 * gateway.
 */
export class SpatialQueryClient {
  constructor(
    private readonly endpoints: EndpointConfiguration,
    private readonly queries: PlanScopeQueries,
  ) {}

  /** A query file with the sheets of a page and the configured satellite. */
  #sheetQuery(text: string, sheetEntityIds: readonly string[]): string {
    return withServiceEndpoint(
      withValues(
        text,
        ["sheet"],
        sheetEntityIds.map((id) => [iriTerm(id)]),
      ),
      this.endpoints.spotQService,
    );
  }

  async #select(
    query: string,
    signal?: AbortSignal,
  ): Promise<SparqlJsonResponse> {
    let response: Response;
    try {
      response = await fetch(this.endpoints.sparql, {
        method: "POST",
        headers: {
          "content-type": "application/sparql-query",
          accept: "application/sparql-results+json",
        },
        body: query,
        ...(signal ? { signal } : {}),
      });
    } catch (cause) {
      // A superseded query is not a failure of the graph, and reporting it as
      // one would put an error on screen every time the user retyped a
      // distance. It travels as itself so the caller can ignore it.
      if (cause instanceof DOMException && cause.name === "AbortError")
        throw cause;
      throw new SpatialQueryError(
        `The graph at ${this.endpoints.sparql} is unavailable: ${
          cause instanceof Error ? cause.message : String(cause)
        }`,
      );
    }
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      throw new SpatialQueryError(
        body.error ??
          `Query against ${this.endpoints.sparql} failed with status ${response.status}.`,
      );
    }
    return (await response.json()) as SparqlJsonResponse;
  }

  /**
   * Runs a spatial-query intent and returns what it found.
   *
   * The intent is translated by the adapter, so this method never contains a
   * predicate name and a caller never contains a query (§15). An intent the
   * satellite cannot answer throws from `buildSpatialQuery` before anything is
   * sent, rather than coming back as an empty list.
   */
  async runSpatialQuery(
    intent: SpatialQueryIntent,
    signal?: AbortSignal,
  ): Promise<SpatialQueryResult[]> {
    const request = buildSpatialQuery(intent, this.endpoints.spotQService);
    const response = await this.#select(request.query, signal);
    const results: SpatialQueryResult[] = [];
    for (const binding of response.results.bindings) {
      if (binding.space?.type !== "uri") continue;
      // The origin, when the relation returns it: a space is inside itself,
      // contains itself, and intersects itself. Dropped here rather than by a
      // FILTER, for the reason `buildRelationQuery` states.
      if (binding.space.value === request.excludeEntityId) continue;
      const distance = binding.distance
        ? Number.parseFloat(binding.distance.value)
        : undefined;
      results.push({
        entityId: binding.space.value,
        ...(distance !== undefined && Number.isFinite(distance)
          ? { distance }
          : {}),
      });
    }
    return request.resultLimit === undefined
      ? results
      : results.slice(0, request.resultLimit);
  }

  /**
   * The spaces every floor plan of a page shows, in one round trip.
   *
   * Asking sheet by sheet cost a federated query each, and the gateway's
   * overhead per federated query is a flat ~500ms that does not shrink with
   * the amount of data asked for — so the sheet count, not the graph, decided
   * how long a page took. Binding `?sheet` to a VALUES list moves that cost
   * from once per sheet to once per page. Plain SPARQL throughout.
   */
  async spacesOfStoreysCutBy(
    sheetEntityIds: readonly string[],
  ): Promise<Map<string, Set<string>>> {
    if (sheetEntityIds.length === 0) return new Map();
    const result = await this.#select(
      this.#sheetQuery(this.queries.storeySpacesOfSheets, sheetEntityIds),
    );
    return this.#spacesBySheet(result);
  }

  /**
   * The storeys that each floor plan cuts, in one round trip. The bundling
   * rationale is the one on `spacesOfStoreysCutBy`.
   *
   * A plan sheet can itself `spot:represents` a storey, so `?storey` must be a
   * volume: else a sheet would count as a storey of the sheets it touches.
   */
  async storeysCutBy(
    sheetEntityIds: readonly string[],
    signal?: AbortSignal,
  ): Promise<Map<string, Set<string>>> {
    if (sheetEntityIds.length === 0) return new Map();
    const result = await this.#select(
      this.#sheetQuery(this.queries.storeysOfSheets, sheetEntityIds),
      signal,
    );
    const bySheet = new Map<string, Set<string>>();
    for (const { sheet, storey } of result.results.bindings) {
      if (sheet?.type !== "uri" || storey?.type !== "uri") continue;
      const storeys = bySheet.get(sheet.value) ?? new Set<string>();
      storeys.add(storey.value);
      bySheet.set(sheet.value, storeys);
    }
    return bySheet;
  }

  /**
   * The spaces every section of a page shows, in one round trip. The bundling
   * rationale is the one on `spacesOfStoreysCutBy`.
   */
  async spacesCutBySections(
    sheetEntityIds: readonly string[],
  ): Promise<Map<string, Set<string>>> {
    if (sheetEntityIds.length === 0) return new Map();
    const result = await this.#select(
      this.#sheetQuery(this.queries.sectionSpacesOfSheets, sheetEntityIds),
    );
    return this.#spacesBySheet(result);
  }

  /**
   * The matrices for every (space, sheet) pair of a page, in one round trip.
   *
   * The pairs have to travel together: the same space appears on several
   * sheets with a different matrix on each, so a flat list of spaces could not
   * say which matrix belonged where.
   */
  async matricesForPairs(
    pairs: ReadonlyArray<readonly [space: string, sheet: string]>,
    assetRootEntityId: string,
  ): Promise<Map<string, Map<string, string>>> {
    if (pairs.length === 0) return new Map();
    const query = withValues(
      withIri(
        this.queries.matricesOfPairs,
        ASSET_ROOT_PLACEHOLDER,
        assetRootEntityId,
      ),
      ["space", "sheet"],
      pairs.map(([space, sheet]) => [iriTerm(space), iriTerm(sheet)]),
    );
    const result = await this.#select(
      withServiceEndpoint(query, this.endpoints.spotQService),
    );
    const bySheet = new Map<string, Map<string, string>>();
    for (const binding of result.results.bindings) {
      const { space, sheet, matrix } = binding;
      if (space?.type !== "uri" || sheet?.type !== "uri" || !matrix) continue;
      let sheetMatrices = bySheet.get(sheet.value);
      if (!sheetMatrices) {
        sheetMatrices = new Map();
        bySheet.set(sheet.value, sheetMatrices);
      }
      sheetMatrices.set(space.value, matrix.value);
    }
    return bySheet;
  }

  /**
   * Groups `?space` by the `?sheet` it was found for, dropping the storeys a
   * sheet trivially contains itself.
   */
  #spacesBySheet(result: SparqlJsonResponse): Map<string, Set<string>> {
    const storeys = new Set(
      result.results.bindings.flatMap((binding) =>
        binding.storey?.type === "uri" ? [binding.storey.value] : [],
      ),
    );
    const bySheet = new Map<string, Set<string>>();
    for (const binding of result.results.bindings) {
      const { sheet, space } = binding;
      if (sheet?.type !== "uri" || space?.type !== "uri") continue;
      let spaces = bySheet.get(sheet.value);
      if (!spaces) {
        spaces = new Set();
        bySheet.set(sheet.value, spaces);
      }
      if (!storeys.has(space.value)) spaces.add(space.value);
    }
    return bySheet;
  }
}
