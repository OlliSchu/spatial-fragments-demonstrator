import { readFile } from "node:fs/promises";
import { Store } from "oxigraph";

import { createIndexedQuadStore } from "../domain/indexedQuadStore.js";
import { createOxigraphQuadStore } from "./oxigraphQuadStore.js";
import {
  IngestError,
  type GraphIngestor,
  type IngestResult,
  type IngestSource,
  type SourceDigest,
  type SourceSnapshot,
} from "../domain/ingest.js";

/**
 * The CONSTRUCT queries that define the BCF-relevant subgraph.
 *
 * One query per concern. A failure in one is attributable, and a source can be
 * extended without rewriting a single large query.
 *
 * Multi-valued properties get their own query. Two independent multi-valued
 * OPTIONAL blocks in one pattern produce their cross product, which is
 * unnoticeable on a small dataset and does not finish on a large one.
 */
const CONSTRUCT_QUERY_NAMES = [
  "projects",
  "extensions",
  "topics",
  "topic-history",
  "topic-lists",
  "comments",
  "viewpoints",
  "cameras",
  "viewpoint-geometry",
  "spaces",
  "space-attributes",
  "spatial",
] as const;

const QUERY_DIRECTORY = new URL(
  "../../../semantic/queries/bcf-ingest/",
  import.meta.url,
);

export interface CreateSparqlIngestorOptions {
  sources: readonly IngestSource[];
  fetch?: typeof globalThis.fetch;
  /** Overrides the CONSTRUCT queries. Tests use this to stay off the disk. */
  queries?: readonly string[];
}

async function loadQueries(): Promise<string[]> {
  return Promise.all(
    CONSTRUCT_QUERY_NAMES.map(async (name) =>
      readFile(new URL(`${name}.construct.sparql`, QUERY_DIRECTORY), "utf8"),
    ),
  );
}

function healthUrlOf(source: IngestSource): URL {
  if (source.healthUrl) return new URL(source.healthUrl);
  // The gateway serves /health at the origin, beside /sparql.
  return new URL("/health", source.endpointUrl);
}

function validateEndpoint(source: IngestSource): URL {
  let url: URL;
  try {
    url = new URL(source.endpointUrl);
  } catch (cause) {
    throw new IngestError(
      `Source ${JSON.stringify(source.id)} has an invalid endpoint URL.`,
      { cause },
    );
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new IngestError(
      `Source ${JSON.stringify(source.id)} requires an http or https endpoint.`,
    );
  }
  return url;
}

async function readDigest(
  source: IngestSource,
  fetchImplementation: typeof globalThis.fetch,
): Promise<SourceDigest> {
  const response = await fetchImplementation(healthUrlOf(source));
  if (!response.ok) {
    throw new IngestError(
      `The health request for source ${JSON.stringify(source.id)} failed with status ${response.status}.`,
    );
  }
  const health = (await response.json()) as Record<string, unknown>;
  if (
    typeof health.datasetId !== "string" ||
    typeof health.datasetDigest !== "string"
  ) {
    throw new IngestError(
      `Source ${JSON.stringify(source.id)} does not report a dataset id and digest.`,
    );
  }
  return {
    sourceId: source.id,
    datasetId: health.datasetId,
    datasetDigest: health.datasetDigest,
  };
}

/**
 * Runs every CONSTRUCT against one source and returns the concatenated
 * N-Quads.
 *
 * Access is over the SPARQL protocol only. Reading a store through an internal
 * API would tie the service to one triple store and give up federation.
 */
async function fetchSource(
  source: IngestSource,
  queries: readonly string[],
  fetchImplementation: typeof globalThis.fetch,
): Promise<string> {
  const endpointUrl = validateEndpoint(source);
  const payloads: string[] = [];

  for (const [index, query] of queries.entries()) {
    const response = await fetchImplementation(endpointUrl, {
      method: "POST",
      headers: {
        accept: "application/n-quads",
        "content-type": "application/sparql-query",
      },
      body: query,
    });
    if (!response.ok) {
      throw new IngestError(
        `CONSTRUCT query ${index} against source ${JSON.stringify(source.id)} failed with status ${response.status}.`,
      );
    }
    payloads.push(await response.text());
  }

  return payloads.join("\n");
}

/** Counts subjects that occur in more than one source. */
function countCollidingSubjects(subjectsBySource: Array<Set<string>>): number {
  const seen = new Set<string>();
  const colliding = new Set<string>();
  for (const subjects of subjectsBySource) {
    for (const subject of subjects) {
      if (seen.has(subject)) colliding.add(subject);
      seen.add(subject);
    }
  }
  return colliding.size;
}

export function createSparqlIngestor(
  options: CreateSparqlIngestorOptions,
): GraphIngestor {
  const fetchImplementation = options.fetch ?? globalThis.fetch;
  const sources = options.sources;
  if (sources.length === 0) {
    throw new IngestError(
      "The BCF service requires at least one ingest source.",
    );
  }
  const sourceIds = new Set(sources.map(({ id }) => id));
  if (sourceIds.size !== sources.length) {
    throw new IngestError("Ingest source ids must be unique.");
  }

  const queriesPromise = options.queries
    ? Promise.resolve([...options.queries])
    : loadQueries();

  return {
    async probeDigests(): Promise<SourceDigest[]> {
      return Promise.all(
        sources.map(async (source) => readDigest(source, fetchImplementation)),
      );
    },

    async ingest(reuse?: readonly SourceSnapshot[]): Promise<IngestResult> {
      const started = performance.now();
      const queries = await queriesPromise;
      const reusable = new Map(
        (reuse ?? []).map((snapshot) => [snapshot.sourceId, snapshot]),
      );

      const snapshots = await Promise.all(
        sources.map(async (source): Promise<SourceSnapshot> => {
          const fetchStarted = performance.now();
          const digest = await readDigest(source, fetchImplementation);
          const previous = reusable.get(source.id);

          // An unchanged digest means the payload is still valid. Refetching it
          // would move the same bytes for nothing.
          if (previous && previous.datasetDigest === digest.datasetDigest) {
            return {
              ...previous,
              fetchedAt: new Date().toISOString(),
              fetchTimeMs: performance.now() - fetchStarted,
            };
          }

          const payload = await fetchSource(
            source,
            queries,
            fetchImplementation,
          );
          return {
            sourceId: source.id,
            datasetId: digest.datasetId,
            datasetDigest: digest.datasetDigest,
            quadCount: 0,
            payload,
            fetchedAt: new Date().toISOString(),
            fetchTimeMs: performance.now() - fetchStarted,
          };
        }),
      );

      // Union in memory. Duplicate triples collapse on triple identity, which
      // is the whole conflict policy: a plain set union, no reconciliation.
      const store = new Store();
      const subjectsBySource: Array<Set<string>> = [];

      for (const snapshot of snapshots) {
        const before = store.size;
        try {
          store.load(snapshot.payload, {
            format: "application/n-quads",
          });
        } catch (cause) {
          throw new IngestError(
            `The payload of source ${JSON.stringify(snapshot.sourceId)} is not valid N-Quads.`,
            { cause },
          );
        }
        snapshot.quadCount = store.size - before;
        subjectsBySource.push(collectSubjects(snapshot.payload));
      }

      return {
        snapshots,
        // Materialized once. Building the projection issues on the order of
        // 100,000 bound lookups, and each call into the triple store costs far
        // more than a map read.
        store: createIndexedQuadStore(createOxigraphQuadStore(store)),
        totalQuadCount: store.size,
        collidingSubjectCount: countCollidingSubjects(subjectsBySource),
        ingestTimeMs: performance.now() - started,
      };
    },
  };
}

/**
 * Reads the leading IRI subjects out of an N-Quads payload.
 *
 * This only feeds the overlap counter, so a cheap line scan is enough. It never
 * decides what enters the store.
 */
function collectSubjects(payload: string): Set<string> {
  const subjects = new Set<string>();
  for (const line of payload.split("\n")) {
    const match = /^<([^>]+)>/u.exec(line.trim());
    if (match?.[1]) subjects.add(match[1]);
  }
  return subjects;
}
