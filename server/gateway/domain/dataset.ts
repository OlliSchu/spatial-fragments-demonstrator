import { createHash } from "node:crypto";

import { Store } from "oxigraph";

import { replayMutationLog } from "./mutationLog.js";
import { collectPrefixes } from "./prefixes.js";
import type { AssetMount, ProjectConfig } from "./project.js";

/** The project that the gateway serves. */
export interface LoadedDataset {
  /** The absolute path of the project folder. */
  projectDir: string;
  /** The name of the project folder, for example `domhof-6`. */
  datasetId: string;
  title: string;
  /**
   * Identifies the current dataset content. Computed from the files at load
   * time and advanced by every committed mutation, because downstream readers
   * (the BCF service polls `/health`) decide whether to reload by comparing
   * this value.
   */
  datasetDigest: string;
  /** The graph files and the mutation log, relative to the project folder. */
  rdfFiles: string[];
  store: Store;
  /** The prefix declarations of the dataset files, plus the known defaults. */
  prefixes: Map<string, string>;
  /** The folders that serve the asset paths of the graph. */
  assets: AssetMount[];
  loadedAt: string;
  loadTimeMs: number;
}

/** One file of a project, with its path relative to the project folder. */
export interface ProjectFile {
  path: string;
  text: string;
}

/** The files of a project, as the project folder client reads them. */
export interface ProjectFiles {
  projectDir: string;
  datasetId: string;
  config: ProjectConfig;
  graph: ProjectFile[];
  mutations?: ProjectFile;
  assets: AssetMount[];
}

const RDF_MEDIA_TYPES: Readonly<Record<string, string>> = {
  ".trig": "application/trig",
  ".ttl": "text/turtle",
};

function mediaTypeOf(file: string): string {
  const extension = file.slice(file.lastIndexOf(".")).toLowerCase();
  return RDF_MEDIA_TYPES[extension] ?? "text/turtle";
}

/** A digest of every file. A downstream reader reloads when it changes. */
function digestOf(files: ProjectFile[]): string {
  const digest = createHash("sha256");
  for (const file of files) {
    digest.update(file.path);
    digest.update("\0");
    digest.update(file.text);
    digest.update("\0");
  }
  return digest.digest("hex");
}

function loadGraphFile(store: Store, file: ProjectFile, baseIri: string) {
  try {
    store.load(file.text, {
      format: mediaTypeOf(file.path),
      base_iri: baseIri,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid RDF in ${file.path}: ${message}`);
  }
}

/**
 * Loads the graph files in their order, then replays the mutation log.
 *
 * The log is applied in commit order, not loaded as ordinary data: additions
 * and retractions have to be replayed in sequence or a value that was removed
 * and later restored comes back missing.
 */
export function buildDataset(
  files: ProjectFiles,
  publicBaseIri: string,
  started = performance.now(),
): LoadedDataset {
  const baseIri = validatePublicBaseIri(publicBaseIri);
  const store = new Store();
  for (const file of files.graph) loadGraphFile(store, file, baseIri);
  if (files.mutations) replayMutationLog(store, files.mutations.text);
  const all = files.mutations ? [...files.graph, files.mutations] : files.graph;
  return {
    projectDir: files.projectDir,
    datasetId: files.datasetId,
    title: files.config.title || files.datasetId,
    datasetDigest: digestOf(all),
    rdfFiles: all.map((file) => file.path),
    store,
    prefixes: collectPrefixes(all.map((file) => file.text)),
    assets: files.assets,
    loadedAt: new Date().toISOString(),
    loadTimeMs: performance.now() - started,
  };
}

export function validatePublicBaseIri(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("PUBLIC_BASE_IRI must be an absolute URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("PUBLIC_BASE_IRI must use HTTP or HTTPS");
  }
  url.pathname = url.pathname.endsWith("/") ? url.pathname : `${url.pathname}/`;
  return url.href;
}
