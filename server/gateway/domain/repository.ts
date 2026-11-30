/** Paths in the repository, for the files that the gateway reads. */
import { fileURLToPath } from "node:url";

const REPOSITORY_ROOT = new URL("../../../", import.meta.url);

/** The absolute path of a file or folder below the repository root. */
export function repositoryPath(relative: string): string {
  return fileURLToPath(new URL(relative, REPOSITORY_ROOT));
}
