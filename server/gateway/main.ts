#!/usr/bin/env node
/**
 * Starts the graph gateway.
 *
 * Usage: tsx server/gateway/main.ts [<project>]
 *
 * The port comes from `services.json`. The projects are the folders of
 * `data/`. Without a project name, the gateway loads the first project in
 * name order.
 */
import { readFile } from "node:fs/promises";

import { listProjectFolders, projectFolder } from "./clients/projectFolder.js";
import { repositoryPath } from "./domain/repository.js";
import { startGraphGatewayServer } from "./server.js";

interface ServicesFile {
  gateway: { port: number };
}

async function readGatewayPort(): Promise<number> {
  const text = await readFile(repositoryPath("services.json"), "utf8");
  return (JSON.parse(text) as ServicesFile).gateway.port;
}

async function startProject(dataRoot: string, requested?: string) {
  if (requested) return requested;
  const [first] = await listProjectFolders(dataRoot);
  if (!first) throw new Error(`The data folder has no project: ${dataRoot}`);
  return first.project;
}

async function main(): Promise<void> {
  const dataRoot = repositoryPath("data");
  const project = await startProject(dataRoot, process.argv[2]);
  const port = await readGatewayPort();
  await startGraphGatewayServer({
    projectDir: await projectFolder(dataRoot, project),
    dataRoot,
    host: "127.0.0.1",
    port,
    // The IRIs of the graphs start with this base. See README.md.
    publicBaseIri: `http://localhost:${port}/`,
  });
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
