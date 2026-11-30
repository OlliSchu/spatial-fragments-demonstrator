/**
 * The services of the evaluations, started in this process: a graph gateway
 * and a SPOT-Q satellite on one project folder, as `npm start` does. They use
 * free ports, so a running stack does not disturb them. They write nothing to
 * the project folder.
 */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  resultRows,
  type ResultRow,
  type SparqlJsonTerm,
} from "#shared/evaluation/index.js";
import {
  createSpotQObservatoryApp,
  SPOT_Q_FS_ROUTE_PATH,
} from "@spot-demonstrator/spot-q-satellite";
import type { Store } from "oxigraph";

import { createGraphGatewayApp } from "../server/gateway/index.js";

export const ROOT = fileURLToPath(new URL("../", import.meta.url));
/** The base IRI of the graphs. It does not depend on the port. */
export const PUBLIC_BASE_IRI = "http://localhost:4000/";
/** The SERVICE IRI of the SPOT-Q satellite in the queries of this repository. */
const SPOT_Q_SERVICE = "http://localhost:4001/fs/spot-q";

/** The folder of a project in `data/`. */
export const projectDir = (project: string): string =>
  path.join(ROOT, "data", project);

/** A file of the repository, by its path relative to the repository root. */
export const readRepositoryFile = (file: string): Promise<string> =>
  readFile(path.join(ROOT, file), "utf8");

export function listen(app: {
  listen: (port: number, host: string, callback: () => void) => Server;
}): Promise<{ server: Server; origin: string }> {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (typeof address !== "object" || !address) {
        reject(new Error("The server has no address."));
        return;
      }
      resolve({ server, origin: `http://127.0.0.1:${address.port}` });
    });
    server.once("error", reject);
  });
}

export function close(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  });
}

/**
 * A temporary project folder with the graph of a store, and its removal.
 * The ablation of E3 serves the changed graph from it.
 */
export async function storeProject(
  store: Store,
): Promise<{ dir: string; remove: () => Promise<void> }> {
  const dir = await mkdtemp(path.join(tmpdir(), "evaluation-"));
  await writeFile(
    path.join(dir, "graph.trig"),
    store.dump({ format: "application/trig" }),
  );
  await writeFile(
    path.join(dir, "project.json"),
    JSON.stringify({ title: "Evaluation copy", graph: ["graph.trig"] }),
  );
  return { dir, remove: () => rm(dir, { recursive: true, force: true }) };
}

export interface ServedGraph {
  /** The SPARQL endpoint of the gateway. */
  sparql: string;
  /**
   * The rows of a SELECT query, with values in N-Triples syntax. The SERVICE
   * IRI of the SPOT-Q satellite goes to the satellite of this graph.
   */
  select: (query: string) => Promise<ResultRow[]>;
  close: () => Promise<void>;
}

async function postQuery(sparql: string, query: string): Promise<ResultRow[]> {
  const response = await fetch(sparql, {
    method: "POST",
    headers: {
      "content-type": "application/sparql-query",
      accept: "application/sparql-results+json",
    },
    body: query,
  });
  const text = await response.text();
  if (response.status !== 200) {
    throw new Error(
      `The gateway answered a query with status ${response.status}: ${text}`,
    );
  }
  const { results } = JSON.parse(text) as {
    results: { bindings: Array<Record<string, SparqlJsonTerm>> };
  };
  return resultRows(results.bindings);
}

/** A graph gateway and a SPOT-Q satellite on one project folder. */
export async function serve(folder: string): Promise<ServedGraph> {
  const { app } = await createGraphGatewayApp({
    projectDir: folder,
    publicBaseIri: PUBLIC_BASE_IRI,
  });
  const gateway = await listen(app);
  const sparql = `${gateway.origin}/sparql`;
  const observatory = await createSpotQObservatoryApp({
    datasetEndpoints: [sparql],
  });
  const satellite = await listen(observatory.app);
  const spotQ = `${satellite.origin}${SPOT_Q_FS_ROUTE_PATH}`;
  return {
    sparql,
    select: (query) =>
      postQuery(sparql, query.replaceAll(SPOT_Q_SERVICE, spotQ)),
    async close() {
      observatory.stopReloading();
      await close(satellite.server);
      await close(gateway.server);
    },
  };
}
