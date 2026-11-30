import assert from "node:assert/strict";
import { createServer } from "node:net";
import { test } from "node:test";

import {
  assertPortsFree,
  isPortInUse,
  parseArguments,
  portInUseMessage,
  readServices,
  serviceUrls,
} from "./start.mjs";

test("services.json has the fixed ports", () => {
  const services = readServices();
  assert.equal(services.gateway.port, 4000);
  assert.equal(services.spotQ.port, 4001);
  assert.equal(services.bcf.port, 4004);
});

test("builds the service URLs from services.json", () => {
  const urls = serviceUrls(readServices());
  assert.equal(urls.sparql, "http://127.0.0.1:4000/sparql");
  assert.equal(urls.spotQ, "http://127.0.0.1:4001/fs/spot-q");
  assert.equal(urls.health.bcf, "http://127.0.0.1:4004/health");
});

test("accepts no argument or one project name", () => {
  assert.deepEqual(parseArguments([]), {});
  assert.deepEqual(parseArguments(["nbw"]), { project: "nbw" });
  assert.deepEqual(parseArguments(["--help"]), { help: true });
  assert.throws(() => parseArguments(["canonical", "x"]), /Invalid arguments/);
  assert.throws(() => parseArguments(["--path"]), /Invalid arguments/);
  assert.throws(() => parseArguments(["../data"]), /Invalid arguments/);
});

test("a busy port 4000 names the IRIs", () => {
  assert.match(portInUseMessage("The graph gateway", 4000), /IRIs/);
  assert.doesNotMatch(portInUseMessage("The BCF service", 4004), /IRIs/);
});

test("stops before the start when a port is in use", async () => {
  const services = readServices();
  await assert.rejects(
    assertPortsFree(services, async (port) => port === 4001),
    /SPOT-Q satellite cannot start: port 4001 is in use/,
  );
  await assertPortsFree(services, async () => false);
});

test("finds a port that a server listens on", async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    assert.equal(await isPortInUse(port), true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
