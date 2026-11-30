import assert from "node:assert/strict";
import type { Server } from "node:http";
import test from "node:test";

import { unzipSync } from "fflate";

import { createBcfServiceApp } from "./http/createBcfServiceApp.js";
import { createSparqlIngestor } from "./clients/sparqlIngestor.js";
import { createProjectionStore } from "./services/projectionStore.js";
import type { ProjectionStore } from "./domain/projection.js";
import {
  createFakeGateway,
  sampleGraph,
  SAMPLE_IRIS,
  SAMPLE_SNAPSHOT_URL,
  type FakeGateway,
} from "./fakeGateway.test-support.js";
import {
  contractPathTemplates,
  readBcfContractResponse,
} from "./openapiResponse.test-support.js";

const QUERIES = ["CONSTRUCT { ?s ?p ?o } WHERE { ?s ?p ?o }"];

/** A four-byte stand-in for an image. No route reads the bytes. */
const SNAPSHOT_BYTES = new Uint8Array([137, 80, 78, 71]);

async function startTestService(
  payload = sampleGraph(),
  gatewayOptions: {
    blobs?: Record<string, Uint8Array>;
    blobStatus?: number;
  } = {},
): Promise<{
  origin: string;
  store: ProjectionStore;
  gateway: FakeGateway;
  close(): Promise<void>;
}> {
  const gateway = createFakeGateway({
    datasetDigest: "digest-1",
    payload,
    ...gatewayOptions,
  });
  const ingestor = createSparqlIngestor({
    sources: [{ id: "a", endpointUrl: "http://gateway.test/sparql" }],
    fetch: gateway.fetch,
    queries: QUERIES,
  });
  const store = await createProjectionStore({ ingestor });
  // The same injected fetch answers the blob mount, so the snapshot route and
  // the export reach their bytes without a network.
  const app = createBcfServiceApp({
    store,
    enableManualReload: true,
    fetch: gateway.fetch,
  });

  const server = await new Promise<Server>((resolve, reject) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
    listener.once("error", reject);
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;

  return {
    origin: `http://127.0.0.1:${port}`,
    store,
    gateway,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

test("serves every implemented endpoint against the pinned contract", async () => {
  const service = await startTestService();
  try {
    const projects = (await readBcfContractResponse(
      await fetch(`${service.origin}/bcf/3.0/projects`),
      "/bcf/{version}/projects",
    )) as Array<{ project_id: string }>;
    assert.equal(projects.length, 1);
    assert.equal(projects[0]?.project_id, "P1");

    await readBcfContractResponse(
      await fetch(`${service.origin}/bcf/3.0/projects/P1`),
      "/bcf/{version}/projects/{project_id}",
    );
    await readBcfContractResponse(
      await fetch(`${service.origin}/bcf/3.0/projects/P1/extensions`),
      "/bcf/{version}/projects/{project_id}/extensions",
    );
    await readBcfContractResponse(
      await fetch(`${service.origin}/bcf/3.0/projects/P1/topics`),
      "/bcf/{version}/projects/{project_id}/topics",
    );
    await readBcfContractResponse(
      await fetch(`${service.origin}/bcf/3.0/projects/P1/topics/T1`),
      "/bcf/{version}/projects/{project_id}/topics/{topic_id}",
    );
    await readBcfContractResponse(
      await fetch(`${service.origin}/bcf/3.0/projects/P1/topics/T1/comments`),
      "/bcf/{version}/projects/{project_id}/topics/{topic_id}/comments",
    );
    await readBcfContractResponse(
      await fetch(
        `${service.origin}/bcf/3.0/projects/P1/topics/T1/comments/C1`,
      ),
      "/bcf/{version}/projects/{project_id}/topics/{topic_id}/comments/{comment_id}",
    );
    await readBcfContractResponse(
      await fetch(`${service.origin}/bcf/3.0/projects/P1/topics/T1/viewpoints`),
      "/bcf/{version}/projects/{project_id}/topics/{topic_id}/viewpoints",
    );
    await readBcfContractResponse(
      await fetch(
        `${service.origin}/bcf/3.0/projects/P1/topics/T1/viewpoints/V1`,
      ),
      "/bcf/{version}/projects/{project_id}/topics/{topic_id}/viewpoints/{viewpoint_id}",
    );
    // The four Event Service routes. The sample graph carries no provenance,
    // so these are empty collections here; `events.test.ts` proves the
    // derivation itself. What matters at this level is that an empty
    // collection still validates against the contract schema.
    await readBcfContractResponse(
      await fetch(`${service.origin}/bcf/3.0/projects/P1/topics/events`),
      "/bcf/{version}/projects/{project_id}/topics/events",
    );
    await readBcfContractResponse(
      await fetch(
        `${service.origin}/bcf/3.0/projects/P1/topics/comments/events`,
      ),
      "/bcf/{version}/projects/{project_id}/topics/comments/events",
    );
    await readBcfContractResponse(
      await fetch(`${service.origin}/bcf/3.0/projects/P1/topics/T1/events`),
      "/bcf/{version}/projects/{project_id}/topics/{topic_id}/events",
    );
    await readBcfContractResponse(
      await fetch(
        `${service.origin}/bcf/3.0/projects/P1/topics/T1/comments/C1/events`,
      ),
      "/bcf/{version}/projects/{project_id}/topics/{topic_id}/comments/{comment_id}/events",
    );
  } finally {
    await service.close();
  }
});

test("serves absolute camera coordinates from the composed chain", async () => {
  const service = await startTestService();
  try {
    const response = await fetch(
      `${service.origin}/bcf/3.0/projects/P1/topics/T1/viewpoints/V1`,
    );
    const viewpoint = (await response.json()) as {
      perspective_camera?: { camera_view_point: unknown };
    };
    // The pose is at (1,2,3) inside a floor at (100,0,0).
    assert.deepEqual(viewpoint.perspective_camera?.camera_view_point, {
      x: 101,
      y: 2,
      z: 3,
    });
  } finally {
    await service.close();
  }
});

test("an unimplemented contract path answers 501, never 404", async () => {
  const service = await startTestService();
  try {
    // A path that exists in the contract but is not served must say so. A 404
    // would claim the resource is unknown, which is a different statement.
    for (const path of [
      "/bcf/3.0/projects/P1/topics/T1/viewpoints/V1/selection",
      "/bcf/3.0/projects/P1/topics/T1/viewpoints/V1/coloring",
      "/bcf/3.0/projects/P1/topics/T1/viewpoints/V1/visibility",
      // `/snapshot` is served now; `/bitmaps` is not, because bitmap bytes
      // are still unmodelled.
      "/bcf/3.0/projects/P1/topics/T1/viewpoints/V1/bitmaps/B1",
      "/bcf/3.0/projects/P1/topics/T1/documents",
      "/bcf/3.0/projects/P1/topics/T1/related_topics",
      "/bcf/3.0/projects/P1/files_information",
    ]) {
      const response = await fetch(`${service.origin}${path}`);
      assert.equal(response.status, 501, `${path} should answer 501`);
    }
  } finally {
    await service.close();
  }
});

test("every contract path template is wired to something other than 404", async () => {
  // The sample Viewpoint carries a snapshot here. `/snapshot` is served now,
  // and a Viewpoint without an image answers 404 about the image rather than
  // about the path, which this test cannot tell apart from an unwired route.
  const service = await startTestService(sampleGraph({ snapshot: true }), {
    blobs: { [SAMPLE_SNAPSHOT_URL]: SNAPSHOT_BYTES },
  });
  try {
    const unwired: string[] = [];
    for (const template of contractPathTemplates()) {
      const path = template
        .replace("{version}", "3.0")
        .replace("{project_id}", "P1")
        .replace("{topic_id}", "T1")
        .replace("{comment_id}", "C1")
        .replace("{viewpoint_id}", "V1")
        .replace("{bitmap_id}", "B1")
        .replace("{document_reference_id}", "D1")
        .replace("{document_id}", "D1");
      const response = await fetch(`${service.origin}${path}`);
      if (response.status === 404) unwired.push(template);
    }
    assert.deepEqual(
      unwired,
      [],
      `these contract paths fall through to 404:\n${unwired.join("\n")}`,
    );
  } finally {
    await service.close();
  }
});

test("writes answer 501 while the write path is disabled", async () => {
  // The creation endpoints are opt-in. Without them the service is read-only
  // and every write still answers 501, as it did before the write path existed.
  const service = await startTestService();
  try {
    for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
      const response = await fetch(
        `${service.origin}/bcf/3.0/projects/P1/topics`,
        { method },
      );
      assert.equal(response.status, 501, `${method} should answer 501`);
    }
  } finally {
    await service.close();
  }
});

test("an unknown project, topic, comment, or viewpoint answers 404", async () => {
  const service = await startTestService();
  try {
    for (const path of [
      "/bcf/3.0/projects/missing",
      "/bcf/3.0/projects/missing/topics",
      "/bcf/3.0/projects/P1/topics/missing",
      "/bcf/3.0/projects/P1/topics/T1/comments/missing",
      "/bcf/3.0/projects/P1/topics/T1/viewpoints/missing",
    ]) {
      const response = await fetch(`${service.origin}${path}`);
      assert.equal(response.status, 404, `${path} should answer 404`);
    }
  } finally {
    await service.close();
  }
});

test("an unsupported BCF version answers 404", async () => {
  const service = await startTestService();
  try {
    const response = await fetch(`${service.origin}/bcf/2.1/projects`);
    assert.equal(response.status, 404);
  } finally {
    await service.close();
  }
});

test("health reports source digests and projection counts", async () => {
  const service = await startTestService();
  try {
    const health = (await (await fetch(`${service.origin}/health`)).json()) as {
      ok: boolean;
      sources: Array<{ datasetDigest: string; ageMs: number }>;
      counts: Record<string, number>;
    };

    assert.equal(health.ok, true);
    // Staleness has to be visible from outside: a read-only service has no
    // read-your-writes correction.
    assert.equal(health.sources[0]?.datasetDigest, "digest-1");
    assert.ok(Number.isFinite(health.sources[0]?.ageMs));
    assert.equal(health.counts.projects, 1);
    assert.equal(health.counts.viewpoints, 1);
    assert.equal(health.counts.invalidViewpoints, 0);
  } finally {
    await service.close();
  }
});

test("a manual reload swaps in the new graph", async () => {
  const gateway = createFakeGateway({
    datasetDigest: "digest-1",
    payload: sampleGraph(),
  });
  const ingestor = createSparqlIngestor({
    sources: [{ id: "a", endpointUrl: "http://gateway.test/sparql" }],
    fetch: gateway.fetch,
    queries: QUERIES,
  });
  const store = await createProjectionStore({ ingestor });
  const app = createBcfServiceApp({ store, enableManualReload: true });
  const server = await new Promise<Server>((resolve, reject) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
    listener.once("error", reject);
  });
  const address = server.address();
  const origin = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;

  try {
    const before = (await (
      await fetch(`${origin}/bcf/3.0/projects/P1/topics`)
    ).json()) as unknown[];
    assert.equal(before.length, 1);

    gateway.update({
      datasetDigest: "digest-2",
      payload: sampleGraph({ extraTopic: true }),
    });
    const reload = await fetch(`${origin}/admin/reload`, { method: "POST" });
    assert.equal(reload.status, 200);

    const after = (await (
      await fetch(`${origin}/bcf/3.0/projects/P1/topics`)
    ).json()) as unknown[];
    assert.equal(after.length, 2);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

test("a viewpoint that cannot be projected answers 502, not 404", async () => {
  // The pose carries a placeholder matrix, which is how documentation graphs
  // mark an unspecified transform. The Viewpoint exists but is not servable.
  const broken = sampleGraph().replace(
    '"[1,0,0,0,0,1,0,0,0,0,1,0,1,2,3,1]"',
    '"[...]"',
  );
  const service = await startTestService(broken);
  try {
    const item = await fetch(
      `${service.origin}/bcf/3.0/projects/P1/topics/T1/viewpoints/V1`,
    );
    assert.equal(item.status, 502);

    // The collection fails too. Returning the healthy subset would hide it.
    const collection = await fetch(
      `${service.origin}/bcf/3.0/projects/P1/topics/T1/viewpoints`,
    );
    assert.equal(collection.status, 502);
  } finally {
    await service.close();
  }
});

test("serves a viewpoint snapshot as image bytes", async () => {
  const service = await startTestService(sampleGraph({ snapshot: true }), {
    blobs: { [SAMPLE_SNAPSHOT_URL]: SNAPSHOT_BYTES },
  });
  try {
    const response = await fetch(
      `${service.origin}/bcf/3.0/projects/P1/topics/T1/viewpoints/V1/snapshot`,
    );
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/png");
    assert.deepEqual(
      new Uint8Array(await response.arrayBuffer()),
      SNAPSHOT_BYTES,
    );
    // The bytes came from the gateway mount, not from this service.
    assert.equal(service.gateway.blobRequests, 1);
  } finally {
    await service.close();
  }
});

test("a viewpoint with no snapshot answers 404", async () => {
  const service = await startTestService();
  try {
    const response = await fetch(
      `${service.origin}/bcf/3.0/projects/P1/topics/T1/viewpoints/V1/snapshot`,
    );
    assert.equal(response.status, 404);
  } finally {
    await service.close();
  }
});

test("a snapshot request for an unknown viewpoint answers 404", async () => {
  const service = await startTestService(sampleGraph({ snapshot: true }), {
    blobs: { [SAMPLE_SNAPSHOT_URL]: SNAPSHOT_BYTES },
  });
  try {
    const response = await fetch(
      `${service.origin}/bcf/3.0/projects/P1/topics/T1/viewpoints/NOPE/snapshot`,
    );
    assert.equal(response.status, 404);
  } finally {
    await service.close();
  }
});

/** Reads the member names of a zip from its central directory. */
function zipEntryNames(archive: Uint8Array): string[] {
  const view = new DataView(
    archive.buffer,
    archive.byteOffset,
    archive.byteLength,
  );
  const decoder = new TextDecoder();
  const names: string[] = [];
  // Central directory headers carry the authoritative list, and each starts
  // with the same signature. Scanning for it avoids an unzip dependency in the
  // test.
  for (let offset = 0; offset + 46 <= archive.byteLength; offset += 1) {
    if (view.getUint32(offset, true) !== 0x02014b50) continue;
    const nameLength = view.getUint16(offset + 28, true);
    names.push(
      decoder.decode(archive.subarray(offset + 46, offset + 46 + nameLength)),
    );
  }
  return names;
}

test("exports the project as a BCF XML container", async () => {
  const service = await startTestService(sampleGraph({ snapshot: true }), {
    blobs: { [SAMPLE_SNAPSHOT_URL]: SNAPSHOT_BYTES },
  });
  try {
    const response = await fetch(
      `${service.origin}/bcf/3.0/projects/P1/bcfzip`,
    );
    assert.equal(response.status, 200);
    assert.equal(
      response.headers.get("content-type"),
      "application/octet-stream",
    );
    assert.equal(
      response.headers.get("content-disposition"),
      'attachment; filename="P1.bcfzip"',
    );

    const archive = new Uint8Array(await response.arrayBuffer());
    const names = zipEntryNames(archive);
    assert.ok(names.includes("bcf.version"));
    assert.ok(names.includes("project.bcfp"));
    assert.ok(names.includes("extensions.xml"));
    assert.ok(names.includes("T1/"));
    assert.ok(names.includes("T1/markup.bcf"));
    assert.ok(names.includes("T1/V1.bcfv"));
    assert.ok(names.includes("T1/V1.png"));
  } finally {
    await service.close();
  }
});

test("an unreadable snapshot leaves the export successful without it", async () => {
  const service = await startTestService(sampleGraph({ snapshot: true }), {
    blobStatus: 500,
  });
  try {
    const response = await fetch(
      `${service.origin}/bcf/3.0/projects/P1/bcfzip`,
    );
    assert.equal(response.status, 200);

    const names = zipEntryNames(new Uint8Array(await response.arrayBuffer()));
    assert.ok(names.includes("T1/markup.bcf"));
    assert.ok(names.includes("T1/V1.bcfv"));
    // The image is the only thing missing. The topics and cameras are the
    // data, and one unreachable picture must not deny the caller all of it.
    assert.ok(!names.includes("T1/V1.png"));
  } finally {
    await service.close();
  }
});

test("an export of an unknown project answers 404", async () => {
  const service = await startTestService();
  try {
    const response = await fetch(
      `${service.origin}/bcf/3.0/projects/NOPE/bcfzip`,
    );
    assert.equal(response.status, 404);
  } finally {
    await service.close();
  }
});

/** The `<CameraViewPoint>` coordinates out of one inflated `.bcfv` member. */
function cameraViewPointOf(
  archive: Uint8Array,
  entryName: string,
): {
  x: number;
  y: number;
  z: number;
} {
  const files = unzipSync(archive);
  const bytes = files[entryName];
  assert.ok(bytes, `expected ${entryName} in the archive`);
  const xml = new TextDecoder().decode(bytes);
  const match = xml.match(
    /<CameraViewPoint>\s*<X>([^<]+)<\/X>\s*<Y>([^<]+)<\/Y>\s*<Z>([^<]+)<\/Z>/u,
  );
  assert.ok(match, `expected a CameraViewPoint in ${entryName}:\n${xml}`);
  return { x: Number(match[1]), y: Number(match[2]), z: Number(match[3]) };
}

test("the export lands at the reference-space coordinates by default", async () => {
  const service = await startTestService();
  try {
    const response = await fetch(
      `${service.origin}/bcf/3.0/projects/P1/bcfzip`,
    );
    assert.equal(response.status, 200);
    const archive = new Uint8Array(await response.arrayBuffer());
    // The pose is at (1,2,3) inside a floor at (100,0,0).
    assert.deepEqual(cameraViewPointOf(archive, "T1/V1.bcfv"), {
      x: 101,
      y: 2,
      z: 3,
    });
  } finally {
    await service.close();
  }
});

test("?frame=<space> reframes the export into that space's own coordinates", async () => {
  const service = await startTestService();
  try {
    const response = await fetch(
      `${service.origin}/bcf/3.0/projects/P1/bcfzip?frame=${encodeURIComponent(
        `${SAMPLE_IRIS.EX}floor`,
      )}`,
    );
    assert.equal(response.status, 200);
    const archive = new Uint8Array(await response.arrayBuffer());
    // The pose's own coordinates inside the floor, without the floor's
    // (100,0,0) offset into the reference space.
    assert.deepEqual(cameraViewPointOf(archive, "T1/V1.bcfv"), {
      x: 1,
      y: 2,
      z: 3,
    });
  } finally {
    await service.close();
  }
});

test("?frame=self is byte-identical to no frame parameter", async () => {
  const service = await startTestService();
  try {
    const [withoutFrame, withSelf] = await Promise.all([
      fetch(`${service.origin}/bcf/3.0/projects/P1/bcfzip`),
      fetch(`${service.origin}/bcf/3.0/projects/P1/bcfzip?frame=self`),
    ]);
    assert.equal(withoutFrame.status, 200);
    assert.equal(withSelf.status, 200);
    assert.deepEqual(
      new Uint8Array(await withoutFrame.arrayBuffer()),
      new Uint8Array(await withSelf.arrayBuffer()),
    );
  } finally {
    await service.close();
  }
});

test("a malformed frame parameter answers 400", async () => {
  const service = await startTestService();
  try {
    const notAbsolute = await fetch(
      `${service.origin}/bcf/3.0/projects/P1/bcfzip?frame=not-an-iri`,
    );
    assert.equal(notAbsolute.status, 400);

    const repeated = await fetch(
      `${service.origin}/bcf/3.0/projects/P1/bcfzip?frame=${encodeURIComponent(
        `${SAMPLE_IRIS.EX}floor`,
      )}&frame=${encodeURIComponent(`${SAMPLE_IRIS.EX}assetspace`)}`,
    );
    assert.equal(repeated.status, 400);
  } finally {
    await service.close();
  }
});

test("a frame that is not a space in the project answers 404", async () => {
  const service = await startTestService();
  try {
    const response = await fetch(
      `${service.origin}/bcf/3.0/projects/P1/bcfzip?frame=${encodeURIComponent(
        "https://example.org/test#nowhere",
      )}`,
    );
    assert.equal(response.status, 404);
  } finally {
    await service.close();
  }
});

test("a frame disconnected from the reference space answers 409", async () => {
  const EX = SAMPLE_IRIS.EX;
  const graph = `${sampleGraph()}
<${EX}island> <http://www.w3.org/1999/02/22-rdf-syntax-ns#type> <https://w3id.org/spot#HorizontalAreaSpace> .`;
  const service = await startTestService(graph);
  try {
    const response = await fetch(
      `${service.origin}/bcf/3.0/projects/P1/bcfzip?frame=${encodeURIComponent(
        `${EX}island`,
      )}`,
    );
    assert.equal(response.status, 409);
  } finally {
    await service.close();
  }
});

test("GET .../frames lists frames that ?frame= then accepts", async () => {
  const service = await startTestService();
  try {
    const response = await fetch(
      `${service.origin}/bcf/3.0/projects/P1/frames`,
    );
    assert.equal(response.status, 200);
    const frames = (await response.json()) as Array<{
      space_iri: string;
      types: string[];
    }>;
    const floor = frames.find(
      (frame) => frame.space_iri === `${SAMPLE_IRIS.EX}floor`,
    );
    assert.ok(floor, `expected the floor among ${JSON.stringify(frames)}`);
    assert.ok(floor.types.length > 0);

    const exportResponse = await fetch(
      `${service.origin}/bcf/3.0/projects/P1/bcfzip?frame=${encodeURIComponent(
        floor.space_iri,
      )}`,
    );
    assert.equal(exportResponse.status, 200);
  } finally {
    await service.close();
  }
});

test("GET .../frames for an unknown project answers 404", async () => {
  const service = await startTestService();
  try {
    const response = await fetch(
      `${service.origin}/bcf/3.0/projects/NOPE/frames`,
    );
    assert.equal(response.status, 404);
  } finally {
    await service.close();
  }
});
