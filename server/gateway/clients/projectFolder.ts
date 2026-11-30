/** Reads the projects below the data folder: `data/<project>/project.json`. */
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";

import type { ProjectFile, ProjectFiles } from "../domain/dataset.js";
import {
  isProjectName,
  parseProjectConfig,
  PROJECT_FILE,
  UnknownProject,
  type AssetMount,
} from "../domain/project.js";

export interface ProjectSummary {
  project: string;
  title: string;
}

async function readJson(file: string): Promise<unknown> {
  const text = await readFile(file, "utf8").catch(() => {
    throw new Error(`The project has no ${PROJECT_FILE}: ${file}`);
  });
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid JSON in ${file}: ${message}`);
  }
}

async function readProjectFile(
  projectDir: string,
  relative: string,
): Promise<ProjectFile> {
  const absolute = path.join(projectDir, relative);
  const text = await readFile(absolute, "utf8").catch(() => {
    throw new Error(`The project file does not exist: ${absolute}`);
  });
  return { path: relative, text };
}

/**
 * The asset folders of a project. A folder that does not exist is not an
 * error: the graph can refer to files that the repository does not have.
 */
function assetMounts(
  projectDir: string,
  assets: Record<string, string>,
): AssetMount[] {
  return Object.entries(assets).map(([mountPath, folder]) => ({
    mountPath,
    root: path.resolve(projectDir, folder),
  }));
}

/** Reads the configuration and the graph files of one project folder. */
export async function readProjectFolder(folder: string): Promise<ProjectFiles> {
  const projectDir = await realpath(path.resolve(folder)).catch(() => {
    throw new Error(`The project folder does not exist: ${folder}`);
  });
  const configFile = path.join(projectDir, PROJECT_FILE);
  const config = parseProjectConfig(await readJson(configFile), configFile);
  const graph: ProjectFile[] = [];
  for (const relative of config.graph) {
    graph.push(await readProjectFile(projectDir, relative));
  }
  return {
    projectDir,
    datasetId: path.basename(projectDir),
    config,
    graph,
    ...(config.mutations
      ? { mutations: await readProjectFile(projectDir, config.mutations) }
      : {}),
    assets: assetMounts(projectDir, config.assets),
  };
}

async function hasProjectFile(folder: string): Promise<boolean> {
  return stat(path.join(folder, PROJECT_FILE)).then(
    (info) => info.isFile(),
    () => false,
  );
}

async function readTitle(folder: string, project: string): Promise<string> {
  const value = await readJson(path.join(folder, PROJECT_FILE));
  const title = (value as { title?: unknown } | null)?.title;
  return typeof title === "string" && title ? title : project;
}

/** The projects of the data folder, in name order. */
export async function listProjectFolders(
  dataRoot: string,
): Promise<ProjectSummary[]> {
  const entries = await readdir(dataRoot, { withFileTypes: true }).catch(
    () => [],
  );
  const projects: ProjectSummary[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const folder = path.join(dataRoot, entry.name);
    if (!entry.isDirectory() || !(await hasProjectFile(folder))) continue;
    projects.push({
      project: entry.name,
      title: await readTitle(folder, entry.name),
    });
  }
  return projects;
}

/** The folder of a project of the data folder. Throws for an unknown name. */
export async function projectFolder(
  dataRoot: string,
  project: string,
): Promise<string> {
  const folder = path.join(dataRoot, project);
  if (!isProjectName(project) || !(await hasProjectFile(folder))) {
    throw new UnknownProject(project);
  }
  return folder;
}
