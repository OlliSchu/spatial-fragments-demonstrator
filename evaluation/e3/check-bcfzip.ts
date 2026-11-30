#!/usr/bin/env node
/**
 * `npm run eval:e3:bcfzip -- <file.bcfzip>`: checks a `.bcfzip` file, for
 * example the file that the E3 tab of the viewer downloads.
 *
 * The exit code is 0 when the file is valid, 1 when it is not, and 2 when the
 * check cannot run.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";

import { checkBcfZip, describeCheck } from "./bcfzip.js";

async function main(): Promise<void> {
  const file = process.argv[2];
  if (!file) {
    console.error("Usage: npm run eval:e3:bcfzip -- <file.bcfzip>");
    process.exitCode = 2;
    return;
  }
  // npm runs the script in the workspace folder. INIT_CWD is the folder in
  // which the user typed the command.
  const resolved = path.resolve(process.env.INIT_CWD ?? process.cwd(), file);
  const check = await checkBcfZip(new Uint8Array(await readFile(resolved)));
  console.log(resolved);
  for (const line of describeCheck(check)) console.log(line);
  if (!check.valid) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 2;
});
