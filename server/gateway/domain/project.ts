/**
 * The configuration of one project: `data/<project>/project.json`.
 *
 * It names the graph files, an optional mutation log, and the folders that
 * serve the asset paths of the graph. All paths are relative to the project
 * folder.
 */

export const PROJECT_FILE = "project.json";

export interface ProjectConfig {
  title: string;
  /** The Turtle and TriG files, loaded in this order. */
  graph: string[];
  /** A journal of commits, replayed after the graph files. */
  mutations?: string;
  /** Maps a path prefix of the graph, such as `/assets/ifc/`, to a folder. */
  assets: Record<string, string>;
}

/** One asset path of the gateway and the folder that serves it. */
export interface AssetMount {
  mountPath: string;
  root: string;
}

/** The mount with the longest path prefix of a request path, if any. */
export function findAssetMount(
  mounts: readonly AssetMount[],
  requestPath: string,
): AssetMount | undefined {
  let best: AssetMount | undefined;
  for (const mount of mounts) {
    if (!requestPath.startsWith(mount.mountPath)) continue;
    if (!best || mount.mountPath.length > best.mountPath.length) best = mount;
  }
  return best;
}

function fail(source: string, message: string): never {
  throw new Error(`Invalid ${source}: ${message}`);
}

function isRelativePath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    !value.startsWith("/") &&
    !value.split("/").includes("..")
  );
}

function readGraph(value: unknown, source: string): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    fail(source, "`graph` must list at least one file");
  }
  for (const file of value) {
    if (!isRelativePath(file) || !/\.(ttl|trig)$/i.test(file)) {
      fail(source, `\`graph\` has an invalid file: ${JSON.stringify(file)}`);
    }
  }
  return value as string[];
}

function readAssets(value: unknown, source: string): Record<string, string> {
  if (value === undefined) return {};
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    fail(source, "`assets` must be an object");
  }
  const assets: Record<string, string> = {};
  for (const [mountPath, folder] of Object.entries(value)) {
    if (!/^\/assets\/([\w-]+\/)+$/.test(mountPath)) {
      fail(
        source,
        `the asset path ${mountPath} must look like /assets/<name>/`,
      );
    }
    if (!isRelativePath(folder)) {
      fail(source, `the folder of ${mountPath} is invalid`);
    }
    assets[mountPath] = folder;
  }
  return assets;
}

/** Reads and checks the parsed content of a `project.json`. */
export function parseProjectConfig(
  value: unknown,
  source = PROJECT_FILE,
): ProjectConfig {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    fail(source, "the file must contain a JSON object");
  }
  const record = value as Record<string, unknown>;
  if (record.mutations !== undefined && !isRelativePath(record.mutations)) {
    fail(source, "`mutations` must be a relative path");
  }
  return {
    title: typeof record.title === "string" ? record.title : "",
    graph: readGraph(record.graph, source),
    ...(record.mutations ? { mutations: record.mutations as string } : {}),
    assets: readAssets(record.assets, source),
  };
}

/** Whether a name can be a project folder below the data folder. */
export function isProjectName(name: string): boolean {
  return /^[\w][\w.-]*$/.test(name) && name !== "." && name !== "..";
}

/** A project name that has no project folder. */
export class UnknownProject extends Error {
  override readonly name = "UnknownProject";
  constructor(readonly project: string) {
    super(`Unknown project: ${project}`);
  }
}
