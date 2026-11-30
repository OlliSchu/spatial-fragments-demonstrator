import assert from "node:assert/strict";
import test from "node:test";

import type { EndpointConfiguration } from "./endpoints.js";
import { SpatialQueryClient, SpatialQueryError } from "./SpatialQueryClient.js";
import { planScopeQueries } from "./planScopeQueries.test-support.js";

const configuration: EndpointConfiguration = {
  snapshot: "/snapshot",
  graphHealth: "/graph-health",
  datasets: "/graph/datasets",
  datasetSelect: "/graph/datasets/select",
  bcfReload: "/bcf/admin/reload",
  bcfRoot: "/bcf",
  bcfHealth: "/bcf-health",
  graphFiles: "/graph",
  mutations: "/graph/mutations",
  sparql: "/graph/sparql",
  spotQService: "http://satellite.test/fs/spot-q",
};

function sparqlJson(
  bindings: Array<Record<string, { type: string; value: string }>>,
): Response {
  return new Response(
    JSON.stringify({ head: { vars: [] }, results: { bindings } }),
    { headers: { "content-type": "application/sparql-results+json" } },
  );
}

const spaceRows = (...ids: string[]) =>
  ids.map((id) => ({ space: { type: "uri", value: id } }));

test("every floor plan of a page is scoped in one round trip", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  let body: string | undefined;
  globalThis.fetch = async (_input, init) => {
    calls += 1;
    body = String(init?.body);
    return sparqlJson([
      {
        sheet: { type: "uri", value: "urn:sheet-a" },
        space: { type: "uri", value: "urn:room-a" },
        storey: { type: "uri", value: "urn:storey-a" },
      },
      {
        sheet: { type: "uri", value: "urn:sheet-b" },
        space: { type: "uri", value: "urn:room-b" },
        storey: { type: "uri", value: "urn:storey-b" },
      },
      // A storey is within itself, so it comes back as content of its own
      // sheet and has to be dropped rather than drawn.
      {
        sheet: { type: "uri", value: "urn:sheet-a" },
        space: { type: "uri", value: "urn:storey-a" },
        storey: { type: "uri", value: "urn:storey-a" },
      },
    ]);
  };
  try {
    const client = new SpatialQueryClient(configuration, planScopeQueries);
    const bySheet = await client.spacesOfStoreysCutBy([
      "urn:sheet-a",
      "urn:sheet-b",
    ]);
    assert.equal(calls, 1);
    assert.deepEqual([...(bySheet.get("urn:sheet-a") ?? [])], ["urn:room-a"]);
    assert.deepEqual([...(bySheet.get("urn:sheet-b") ?? [])], ["urn:room-b"]);
    assert.match(
      body ?? "",
      /VALUES \?sheet \{ <urn:sheet-a> <urn:sheet-b> \}/u,
    );
    assert.match(body ?? "", /bot:Storey/u);
    // The gateway calls the satellite that the configuration names, so a
    // satellite on another port is still reached.
    assert.match(body ?? "", /SERVICE <http:\/\/satellite\.test\/fs\/spot-q>/u);
  } finally {
    globalThis.fetch = original;
  }
});

test("the storeys of every floor plan come back in one round trip", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  let body: string | undefined;
  globalThis.fetch = async (_input, init) => {
    calls += 1;
    body = String(init?.body);
    return sparqlJson([
      {
        sheet: { type: "uri", value: "urn:sheet-a" },
        storey: { type: "uri", value: "urn:storey-eg" },
      },
      {
        sheet: { type: "uri", value: "urn:sheet-a" },
        storey: { type: "uri", value: "urn:storey-og" },
      },
      {
        sheet: { type: "uri", value: "urn:sheet-b" },
        storey: { type: "uri", value: "urn:storey-og" },
      },
    ]);
  };
  try {
    const client = new SpatialQueryClient(configuration, planScopeQueries);
    const bySheet = await client.storeysCutBy(["urn:sheet-a", "urn:sheet-b"]);
    assert.equal(calls, 1);
    assert.deepEqual(
      [...(bySheet.get("urn:sheet-a") ?? [])],
      ["urn:storey-eg", "urn:storey-og"],
    );
    assert.deepEqual(
      [...(bySheet.get("urn:sheet-b") ?? [])],
      ["urn:storey-og"],
    );
    assert.match(
      body ?? "",
      /VALUES \?sheet \{ <urn:sheet-a> <urn:sheet-b> \}/u,
    );
    // A sheet that represents a storey is not a storey volume.
    assert.match(body ?? "", /\?storey a spot:VolumeSpace/u);
    assert.equal((await client.storeysCutBy([])).size, 0);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = original;
  }
});

test("every section of a page is scoped in one round trip, with no storey step", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  let body: string | undefined;
  globalThis.fetch = async (_input, init) => {
    calls += 1;
    body = String(init?.body);
    return sparqlJson([
      {
        sheet: { type: "uri", value: "urn:section-a" },
        space: { type: "uri", value: "urn:room-c" },
      },
    ]);
  };
  try {
    const client = new SpatialQueryClient(configuration, planScopeQueries);
    const bySheet = await client.spacesCutBySections([
      "urn:section-a",
      "urn:section-b",
    ]);
    assert.equal(calls, 1);
    assert.deepEqual([...(bySheet.get("urn:section-a") ?? [])], ["urn:room-c"]);
    // A section that meets nothing is simply absent, not an error.
    assert.equal(bySheet.get("urn:section-b"), undefined);
    assert.doesNotMatch(body ?? "", /bot:Storey/u);
    assert.match(body ?? "", /spot:VolumeSpace/u);
  } finally {
    globalThis.fetch = original;
  }
});

test("a space on two sheets keeps a separate matrix for each", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  let body: string | undefined;
  globalThis.fetch = async (_input, init) => {
    calls += 1;
    body = String(init?.body);
    return sparqlJson([
      {
        space: { type: "uri", value: "urn:room-a" },
        sheet: { type: "uri", value: "urn:sheet-a" },
        matrix: { type: "literal", value: "[a]" },
      },
      {
        space: { type: "uri", value: "urn:room-a" },
        sheet: { type: "uri", value: "urn:sheet-b" },
        matrix: { type: "literal", value: "[b]" },
      },
    ]);
  };
  try {
    const client = new SpatialQueryClient(configuration, planScopeQueries);
    const bySheet = await client.matricesForPairs(
      [
        ["urn:room-a", "urn:sheet-a"],
        ["urn:room-a", "urn:sheet-b"],
      ],
      "urn:asset",
    );
    assert.equal(calls, 1);
    // The same space, a different frame on each sheet: pairing is what keeps
    // the two apart.
    assert.equal(bySheet.get("urn:sheet-a")?.get("urn:room-a"), "[a]");
    assert.equal(bySheet.get("urn:sheet-b")?.get("urn:room-a"), "[b]");
    assert.match(body ?? "", /VALUES \(\?space \?sheet\)/u);
    assert.match(body ?? "", /spot-q:root <urn:asset>/u);
  } finally {
    globalThis.fetch = original;
  }
});

test("the bundled queries skip the round trip when a page has no such sheet", async () => {
  const original = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    return sparqlJson([]);
  };
  try {
    const client = new SpatialQueryClient(configuration, planScopeQueries);
    assert.equal((await client.spacesOfStoreysCutBy([])).size, 0);
    assert.equal((await client.spacesCutBySections([])).size, 0);
    assert.equal((await client.matricesForPairs([], "urn:asset")).size, 0);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = original;
  }
});

test("reports a gateway error with its message", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error: "Spaces are disconnected" }), {
      status: 400,
      headers: { "content-type": "application/json" },
    });
  try {
    const client = new SpatialQueryClient(configuration, planScopeQueries);
    await assert.rejects(
      client.spacesOfStoreysCutBy(["urn:sheet"]),
      (error: unknown) =>
        error instanceof SpatialQueryError &&
        error.message === "Spaces are disconnected",
    );
  } finally {
    globalThis.fetch = original;
  }
});

test("reports an unavailable gateway", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("connection refused");
  };
  try {
    const client = new SpatialQueryClient(configuration, planScopeQueries);
    await assert.rejects(
      client.spacesCutBySections(["urn:section"]),
      /graph at \/graph\/sparql is unavailable.*connection refused/u,
    );
  } finally {
    globalThis.fetch = original;
  }
});
