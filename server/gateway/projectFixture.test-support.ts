/** Writes the `project.json` of a test project. */
import { writeFile } from "node:fs/promises";
import path from "node:path";

export async function writeProjectJson(
  projectDir: string,
  graph: string[],
  extra: { mutations?: string; assets?: Record<string, string> } = {},
): Promise<void> {
  await writeFile(
    path.join(projectDir, "project.json"),
    `${JSON.stringify({ title: path.basename(projectDir), graph, ...extra }, null, 2)}\n`,
  );
}
