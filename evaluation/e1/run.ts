#!/usr/bin/env node
/**
 * `npm run eval:e1`: runs the three queries of E1 on the Domhof 6 project and
 * prints the pictures that they find.
 *
 * The command needs no running service. It starts its own graph gateway and
 * SPOT-Q satellite. The exit code is 1 when the AssetSpace and the
 * DocumentSpace give different pictures, or when they find none.
 */
import { projectDir, serve } from "../services.js";
import { describeE1, runE1 } from "./e1.js";

async function main(): Promise<void> {
  const graph = await serve(projectDir("domhof-6"));
  try {
    const result = await runE1(graph);
    for (const line of describeE1(result)) console.log(line);
    if (!result.sameResults || result.assetSpace.length === 0) {
      process.exitCode = 1;
    }
  } finally {
    await graph.close();
  }
}

main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? (error.stack ?? error.message) : error,
  );
  process.exitCode = 2;
});
