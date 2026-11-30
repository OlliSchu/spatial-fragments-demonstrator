/**
 * The ablation of E3: the Domhof 6 project without its bcfOWL layer.
 *
 * `ablate` reads the graph files of `data/domhof-6` and applies
 * `semantic/queries/evaluation/e3/remove-bcf-layer.ru` in a store of its own.
 * The test serves the graph before and after the ablation with
 * `../services.ts`, so that the queries of E1 and E2 run on both. Nothing is
 * written to `data/`.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";

import { Store } from "oxigraph";

import {
  projectDir,
  PUBLIC_BASE_IRI,
  readRepositoryFile,
} from "../services.js";

export const DOMHOF_DIR = projectDir("domhof-6");

/** The graph files of the project, by short name. */
export const FILES = {
  "scene.ttl": "dataset/graph/scene.ttl",
  "spatial-history.trig": "spatial-history.trig",
  "bcf.trig": "bcf.trig",
} as const;
export type GraphFile = keyof typeof FILES;

export interface Ablation {
  /** The triples of each graph file. */
  files: Record<GraphFile, Store>;
  before: Store;
  after: Store;
}

async function loadFile(file: string): Promise<Store> {
  const store = new Store();
  store.load(await readFile(path.join(DOMHOF_DIR, file), "utf8"), {
    format: file.endsWith(".trig") ? "application/trig" : "text/turtle",
    base_iri: PUBLIC_BASE_IRI,
  });
  return store;
}

export async function ablate(): Promise<Ablation> {
  const files = {} as Record<GraphFile, Store>;
  const before = new Store();
  for (const [name, file] of Object.entries(FILES) as Array<
    [GraphFile, string]
  >) {
    files[name] = await loadFile(file);
    for (const quad of files[name].match()) before.add(quad);
  }
  const after = new Store(before.match());
  after.update(
    await readRepositoryFile(
      "semantic/queries/evaluation/e3/remove-bcf-layer.ru",
    ),
  );
  return { files, before, after };
}
