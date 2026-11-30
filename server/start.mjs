#!/usr/bin/env node
/**
 * Starts the three services: the graph gateway, the SPOT-Q satellite, and the
 * BCF service. The ports come from `services.json`.
 *
 * Usage: npm start [-- <project>]
 */

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const START_TIMEOUT_MS = 30_000;

/** The port of the graph gateway that the IRIs of the graphs use. */
export const IRI_PORT = 4000;

/** Reads `services.json`. */
export function readServices(file = path.join(ROOT, "services.json")) {
  return JSON.parse(readFileSync(file, "utf8"));
}

/** The URLs of the services, built from `services.json`. */
export function serviceUrls(services) {
  const gateway = `http://127.0.0.1:${services.gateway.port}`;
  const spotQ = `http://127.0.0.1:${services.spotQ.port}${services.spotQ.path}`;
  const bcf = `http://127.0.0.1:${services.bcf.port}`;
  return {
    gateway,
    sparql: `${gateway}/sparql`,
    spotQ,
    bcf,
    health: {
      gateway: `${gateway}/health`,
      spotQ: `${spotQ}/health`,
      bcf: `${bcf}/health`,
    },
  };
}

/** Reads the optional project name from the command line. */
export function parseArguments(argv) {
  if (argv.length === 0) return {};
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    return { help: true };
  }
  if (argv.length === 1 && /^[\w][\w.-]*$/.test(argv[0])) {
    return { project: argv[0] };
  }
  throw new Error(`Invalid arguments: ${argv.join(" ")}\n${usage()}`);
}

function usage() {
  return "Usage: npm start [-- <project>]\nThe projects are the folders of data/.";
}

function acceptsConnection(host, port) {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const finish = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(500, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

function canListen(host, port) {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(port, host, () => server.close(() => resolve(true)));
  });
}

/**
 * Whether another process uses the port.
 *
 * A test bind on 127.0.0.1 alone is not enough. On macOS it succeeds while
 * another process listens on all interfaces (`*:4001`). Every service of this
 * repository is reached through localhost, so a port is in use if anything
 * accepts a connection there.
 */
export async function isPortInUse(port) {
  for (const host of ["127.0.0.1", "::1"]) {
    if (await acceptsConnection(host, port)) return true;
  }
  return !(await canListen("127.0.0.1", port));
}

/** The message for a port that another process uses. */
export function portInUseMessage(name, port) {
  const lines = [
    `${name} cannot start: port ${port} is in use.`,
    "Stop the other process, or change the port in services.json.",
  ];
  if (port === IRI_PORT) {
    lines.push(
      `The IRIs of the graphs start with http://localhost:${IRI_PORT}/. If the gateway runs on another port, the viewer and the graph do not resolve these IRIs and files.`,
    );
  }
  return lines.join("\n");
}

/** Throws with a clear message if a port of `services.json` is in use. */
export async function assertPortsFree(services, inUse = isPortInUse) {
  const ports = [
    ["The graph gateway", services.gateway.port],
    ["The SPOT-Q satellite", services.spotQ.port],
    ["The BCF service", services.bcf.port],
  ];
  for (const [name, port] of ports) {
    if (await inUse(port)) throw new Error(portInUseMessage(name, port));
  }
}

function startProcess(name, args) {
  console.log(`Starting ${name}...`);
  return spawn(process.execPath, ["--import", "tsx", ...args], {
    cwd: ROOT,
    env: { ...process.env, SPOTQ_RELOAD_INTERVAL_MS: "1000" },
    stdio: "inherit",
  });
}

async function waitForHealth(name, url, child) {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`${name} stopped before it became ready.`);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1_000) });
      if (response.ok) {
        console.log(`${name} is ready: ${url}`);
        return;
      }
    } catch {
      // The service can refuse connections while it loads the dataset.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`${name} did not become ready within 30 seconds.`);
}

/** The processes of the three services, in start order. */
function serviceProcesses(services, project) {
  const urls = serviceUrls(services);
  return [
    {
      name: "Graph gateway",
      args: ["server/gateway/main.ts", ...(project ? [project] : [])],
      health: urls.health.gateway,
    },
    {
      name: "SPOT-Q satellite",
      args: [
        "vendor/spot-q/src/cli.ts",
        "observatory",
        "--endpoint",
        urls.sparql,
        "--port",
        String(services.spotQ.port),
      ],
      health: urls.health.spotQ,
    },
    {
      name: "BCF service",
      args: ["server/bcf/main.ts"],
      health: urls.health.bcf,
    },
  ];
}

function readyMessage(services) {
  const urls = serviceUrls(services);
  return [
    "The services are ready:",
    `  Graph gateway:    ${urls.sparql}`,
    `  SPOT-Q satellite: ${urls.spotQ}`,
    `  BCF service:      ${urls.bcf}/bcf/3.0`,
    "Start the viewer with `npm run viewer:dev`. Press Ctrl+C to stop the services.",
  ].join("\n");
}

export async function startServices(argv = process.argv.slice(2)) {
  const selection = parseArguments(argv);
  if (selection.help) {
    console.log(usage());
    return;
  }
  const services = readServices();
  await assertPortsFree(services);

  const children = [];
  let stopping = false;
  const stopChildren = (signal = "SIGTERM") => {
    if (stopping) return;
    stopping = true;
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill(signal);
      }
    }
  };
  process.once("SIGINT", () => stopChildren("SIGINT"));
  process.once("SIGTERM", () => stopChildren("SIGTERM"));

  try {
    for (const service of serviceProcesses(services, selection.project)) {
      const child = startProcess(service.name, service.args);
      children.push(child);
      await waitForHealth(service.name, service.health, child);
    }
    console.log(readyMessage(services));
    const result = await Promise.race(
      children.map(
        (child) =>
          new Promise((resolve) =>
            child.once("exit", (code, signal) => resolve({ code, signal })),
          ),
      ),
    );
    const stoppedByUser = stopping;
    stopChildren();
    if (!stoppedByUser) process.exitCode = result.code || 1;
  } catch (error) {
    stopChildren();
    throw error;
  }
}

const invokedPath = process.argv[1]
  ? pathToFileURL(process.argv[1]).href
  : null;
if (invokedPath === import.meta.url) {
  startServices().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
