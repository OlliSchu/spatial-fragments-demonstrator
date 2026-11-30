import type { QuadStore } from "@spot-demonstrator/spatial-core";

/** One SPARQL endpoint that contributes part of the BCF graph. */
export interface IngestSource {
  /** Stable id, used for reload decisions and diagnostics. */
  id: string;
  /** SPARQL protocol endpoint. Not a file path and not a store handle. */
  endpointUrl: string;
  /** Health endpoint. Derived from `endpointUrl` when absent. */
  healthUrl?: string;
}

export interface SourceSnapshot {
  sourceId: string;
  datasetId: string;
  datasetDigest: string;
  quadCount: number;
  fetchedAt: string;
  fetchTimeMs: number;
  /**
   * The raw N-Quads payload. Keeping it lets a reload skip a source whose
   * digest is unchanged instead of fetching it again.
   */
  payload: string;
}

export interface SourceDigest {
  sourceId: string;
  datasetId: string;
  datasetDigest: string;
}

export interface IngestResult {
  snapshots: SourceSnapshot[];
  store: QuadStore;
  totalQuadCount: number;
  /**
   * Subjects that appear in more than one source. Federation is a plain set
   * union here; this count only makes overlap visible.
   */
  collidingSubjectCount: number;
  ingestTimeMs: number;
}

export interface GraphIngestor {
  /**
   * Fetches each source with CONSTRUCT over the SPARQL protocol and unions the
   * results into one process-local store.
   *
   * `reuse` carries snapshots from a previous run. A source whose digest is
   * unchanged is not fetched again.
   */
  ingest(reuse?: readonly SourceSnapshot[]): Promise<IngestResult>;

  /** Fetches only the digests. This is the cheap part that polling repeats. */
  probeDigests(): Promise<SourceDigest[]>;
}

export class IngestError extends Error {
  override readonly name = "IngestError";
}
