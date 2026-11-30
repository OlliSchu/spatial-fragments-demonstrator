#!/usr/bin/env node
/**
 * Starts the BCF service.
 *
 * Usage: tsx server/bcf/main.ts
 *
 * The ports come from `services.json`. The service reads the graph from the
 * SPARQL endpoint of the graph gateway and sends its writes to the same
 * endpoint.
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { startBcfService } from "./server.js";

interface ServicesFile {
  gateway: { port: number };
  bcf: { port: number };
}

async function readServices(): Promise<ServicesFile> {
  const file = fileURLToPath(new URL("../../services.json", import.meta.url));
  return JSON.parse(await readFile(file, "utf8")) as ServicesFile;
}

const services = await readServices();
const gatewayEndpoint = `http://127.0.0.1:${services.gateway.port}/sparql`;

const service = await startBcfService({
  sources: [{ id: "gateway", endpointUrl: gatewayEndpoint }],
  port: services.bcf.port,
  host: "127.0.0.1",
  pollIntervalMs: 30_000,
  // The viewer reloads the BCF projection right after it switches the gateway
  // to another project, rather than waiting for the next poll.
  enableManualReload: true,
  write: {
    mutationEndpoint: gatewayEndpoint,
    // Minted IRIs must resolve through the gateway that stores them.
    baseIri: `http://localhost:${services.gateway.port}/`,
  },
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void service.stop().then(() => process.exit(0));
  });
}
