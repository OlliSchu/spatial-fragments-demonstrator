import assert from "node:assert/strict";
import test from "node:test";

import type { EndpointConfiguration } from "./endpoints.js";
import { BcfClient, BcfRequestError } from "./BcfClient.js";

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

test("reports BCF response errors with the service message", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ message: "Invalid Viewpoint." }), {
      status: 502,
      headers: { "content-type": "application/json" },
    });
  try {
    await assert.rejects(
      new BcfClient(configuration).viewpoints("project", "topic"),
      (error: unknown) =>
        error instanceof BcfRequestError &&
        error.status === 502 &&
        error.message === "Invalid Viewpoint.",
    );
  } finally {
    globalThis.fetch = original;
  }
});

test("reports an unavailable BCF service", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("connection refused");
  };
  try {
    await assert.rejects(
      new BcfClient(configuration).projects(),
      /service at \/bcf\/projects is unavailable.*connection refused/u,
    );
  } finally {
    globalThis.fetch = original;
  }
});

test("suspending BCF aborts reads and blocks new reads and writes", async () => {
  const original = globalThis.fetch;
  let requestCount = 0;
  globalThis.fetch = async (_input, init) => {
    requestCount += 1;
    return await new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () =>
        reject(new DOMException("aborted", "AbortError")),
      );
    });
  };
  try {
    const client = new BcfClient(configuration);
    const pending = client.projects();
    client.suspend();
    await assert.rejects(pending);
    await assert.rejects(
      client.projects(),
      /disabled in Provenance and Evaluation mode/u,
    );
    await assert.rejects(
      client.createTopic("project", { title: "Blocked" }),
      /disabled in Provenance and Evaluation mode/u,
    );
    await assert.rejects(
      client.graphHealth(),
      /disabled in Provenance and Evaluation mode/u,
    );
    assert.equal(requestCount, 1);
  } finally {
    globalThis.fetch = original;
  }
});

test("a project can refresh the BCF projection while BCF reads are suspended", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("The digest poll can retry later.");
  });
  const client = new BcfClient(configuration);
  client.suspend();
  await client.reloadProjection();
  assert.deepEqual(fetch.mock.calls[0]?.arguments, [
    configuration.bcfReload,
    { method: "POST" },
  ]);
});

test("reports an active BCF write until its response completes", async () => {
  const original = globalThis.fetch;
  let finish: ((response: Response) => void) | undefined;
  globalThis.fetch = async () =>
    await new Promise<Response>((resolve) => {
      finish = resolve;
    });
  try {
    const client = new BcfClient(configuration);
    const pending = client.createTopic("project", { title: "Writing" });
    assert.equal(client.writeInProgress, true);
    finish?.(
      new Response(JSON.stringify({ guid: "topic", title: "Writing" }), {
        headers: { "content-type": "application/json" },
      }),
    );
    await pending;
    assert.equal(client.writeInProgress, false);
  } finally {
    globalThis.fetch = original;
  }
});
