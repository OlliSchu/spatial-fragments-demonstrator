import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createGraphGatewayApp, prefersBlobBytes } from "./index.js";
import { writeProjectJson } from "./projectFixture.test-support.js";

// A one-pixel PNG. The bytes matter only in that they are a real file the
// route can stat, type, and stream.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

// The plan is a `dcat:Distribution`, so the same identifier has both a
// description and a file. That overlap is the case the route exists for.
const turtle = `@prefix dcat: <http://www.w3.org/ns/dcat#> .
@prefix dcterms: <http://purl.org/dc/terms/> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .

<http://localhost:4000/assets/plans/GC_030.png> a dcat:Distribution ;
  rdfs:label "GC_030" ;
  dcterms:format "image/png" .

<http://localhost:4000/assets/plans/GC_031.png> a dcat:Distribution ;
  rdfs:label "GC_031" ;
  dcterms:format "image/png" .

<http://localhost:4000/scene/plan_gc_030> a dcat:Dataset ;
  dcat:distribution <http://localhost:4000/assets/plans/GC_030.png> ,
    <http://localhost:4000/assets/plans/GC_031.png> .
`;

async function fixture(): Promise<{ projectDir: string }> {
  const root = await mkdtemp(path.join(os.tmpdir(), "graph-gateway-blob-"));
  const projectDir = path.join(root, "dataset");
  await mkdir(path.join(projectDir, "rdf"), { recursive: true });
  await writeFile(path.join(projectDir, "rdf", "scene.ttl"), turtle);
  await mkdir(path.join(projectDir, "plans"), { recursive: true });
  await writeFile(path.join(projectDir, "plans", "GC_030.png"), PNG);
  await writeProjectJson(projectDir, ["rdf/scene.ttl"], {
    assets: { "/assets/plans/": "plans/" },
  });
  return { projectDir };
}

async function listen(app: unknown): Promise<{
  server: http.Server;
  baseUrl: string;
}> {
  const server = http.createServer(app as never);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return { server, baseUrl: `http://127.0.0.1:${address.port}` };
}

async function stop(server: http.Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

const PLAN = "/assets/plans/GC_030.png";

test("serves an asset as bytes or as its description", async (t) => {
  const { projectDir } = await fixture();
  const { app } = await createGraphGatewayApp({
    projectDir,
    publicBaseIri: "http://localhost:4000/",
  });
  const { server, baseUrl } = await listen(app);
  t.after(() => stop(server));

  await t.test("answers an image request with the file", async () => {
    // The Accept header of a Chrome `<img src>`, which is what three.js sends
    // through its ImageLoader. Before the blob route this returned the HTML
    // description page and every textured plane rendered white.
    const response = await fetch(`${baseUrl}${PLAN}`, {
      headers: { accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8" },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/png");
    assert.equal(response.headers.get("vary"), "Accept");
    assert.deepEqual(
      new Uint8Array(await response.arrayBuffer()),
      new Uint8Array(PNG),
    );
  });

  await t.test(
    "answers a browser navigation with the description",
    async () => {
      const response = await fetch(`${baseUrl}${PLAN}`, {
        headers: {
          accept:
            "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
        },
      });
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-type") ?? "", /text\/html/u);

      const body = await response.text();
      assert.match(body, /<title>GC_030<\/title>/u);
      // The page shows the file rather than only describing it.
      assert.match(body, /class="blob-preview"/u);
      assert.match(body, /\?format=blob/u);
      // And the bytes are advertised to a machine reader too.
      assert.match(
        response.headers.get("link") ?? "",
        /\?format=blob>; rel="alternate"; type="image\/png"/u,
      );
    },
  );

  await t.test("answers an RDF request with the description", async () => {
    const response = await fetch(`${baseUrl}${PLAN}`, {
      headers: { accept: "text/turtle" },
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /text\/turtle/u);
    assert.match(await response.text(), /dcat:Distribution|dcat#Distribution/u);
  });

  await t.test("forces the bytes with an explicit format", async () => {
    const response = await fetch(`${baseUrl}${PLAN}?format=blob`, {
      headers: { accept: "text/html" },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/png");
  });

  await t.test("falls through when no file is there", async () => {
    // The resource handler owns the answer. It has no statements about this
    // identifier either, so the client learns the identifier is unknown rather
    // than receiving an empty image.
    const missing = await fetch(`${baseUrl}/assets/plans/missing.png`, {
      headers: { accept: "text/turtle" },
    });
    assert.equal(missing.status, 404);

    // A client that asks for the bytes of a file that is not on disk gets a
    // 404. An image element then fails, and the viewer shows a placeholder.
    const asImage = await fetch(`${baseUrl}/assets/plans/missing.png`, {
      headers: { accept: "image/*" },
    });
    assert.equal(asImage.status, 404);

    // The same holds for an asset path that has no folder in project.json.
    const unmounted = await fetch(`${baseUrl}/assets/images/picture.jpg`, {
      headers: { accept: "image/*" },
    });
    assert.equal(unmounted.status, 404);
  });

  await t.test("describes an asset that has no file", async () => {
    // The RDF names a second distribution that was never delivered. Its
    // description still dereferences, so a missing file is visible as a
    // missing file rather than as a missing resource.
    const response = await fetch(`${baseUrl}/assets/plans/GC_031.png`, {
      headers: { accept: "text/html" },
    });
    assert.equal(response.status, 200);
    assert.doesNotMatch(await response.text(), /class="blob-preview"/u);
  });

  await t.test("refuses to escape the mount", async () => {
    const response = await fetch(
      `${baseUrl}/assets/..%2f..%2fdataset%2frdf%2fscene.ttl`,
      { headers: { accept: "*/*" } },
    );
    assert.notEqual(response.status, 200);
  });
});

test("POST /blobs uploads a file and returns its content-addressed IRI", async (t) => {
  const { projectDir } = await fixture();
  const { app } = await createGraphGatewayApp({
    projectDir,
    publicBaseIri: "http://localhost:4000/",
  });
  const { server, baseUrl } = await listen(app);
  t.after(() => stop(server));

  await t.test(
    "stores the bytes and answers with their identifier",
    async () => {
      const response = await fetch(`${baseUrl}/blobs`, {
        method: "POST",
        headers: { "content-type": "image/png" },
        body: PNG,
      });
      assert.equal(response.status, 201, await response.clone().text());
      const body = (await response.json()) as {
        iri: string;
        mediaType: string;
        byteSize: number;
      };
      assert.match(
        body.iri,
        /^http:\/\/localhost:4000\/blobs\/[a-f0-9]{64}\.png$/u,
      );
      assert.equal(body.mediaType, "image/png");
      assert.equal(body.byteSize, PNG.byteLength);

      // The uploaded content is fetchable at the returned IRI ahead of any
      // statement referencing it — the order of the write path. The IRI carries the
      // fixed public base IRI, not this test server's random port, so the path
      // is replayed against `baseUrl` directly.
      const fetched = await fetch(`${baseUrl}${new URL(body.iri).pathname}`, {
        headers: { accept: "image/png" },
      });
      assert.equal(fetched.status, 200);
      assert.deepEqual(
        new Uint8Array(await fetched.arrayBuffer()),
        new Uint8Array(PNG),
      );
    },
  );

  await t.test(
    "the same content twice yields the same identifier",
    async () => {
      const first = await fetch(`${baseUrl}/blobs`, {
        method: "POST",
        headers: { "content-type": "image/png" },
        body: PNG,
      });
      const second = await fetch(`${baseUrl}/blobs`, {
        method: "POST",
        headers: { "content-type": "image/png" },
        body: PNG,
      });
      const firstBody = (await first.json()) as { iri: string };
      const secondBody = (await second.json()) as { iri: string };
      assert.equal(firstBody.iri, secondBody.iri);
    },
  );

  await t.test("refuses an unsupported media type", async () => {
    const response = await fetch(`${baseUrl}/blobs`, {
      method: "POST",
      headers: { "content-type": "application/x-not-a-real-type" },
      body: PNG,
    });
    assert.equal(response.status, 422);
    const body = (await response.json()) as { kind: string };
    assert.equal(body.kind, "blob-rejected");
  });

  await t.test("refuses an empty body", async () => {
    const response = await fetch(`${baseUrl}/blobs`, {
      method: "POST",
      headers: { "content-type": "image/png" },
      body: new Uint8Array(0),
    });
    assert.equal(response.status, 422);
  });
});

test("prefers the bytes only when the client does", () => {
  // An image request ranks `image/*` above the `*/*` that also matches HTML.
  assert.equal(
    prefersBlobBytes("image/avif,image/webp,image/*,*/*;q=0.8", "image/png"),
    true,
  );
  // A navigation ranks `text/html` first and gets the description.
  assert.equal(
    prefersBlobBytes("text/html,application/xhtml+xml,*/*;q=0.8", "image/png"),
    false,
  );
  // A wildcard expresses no preference, and these identifiers name a file.
  assert.equal(prefersBlobBytes("*/*", "image/png"), true);
  assert.equal(prefersBlobBytes(undefined, "image/png"), true);
  // An explicit RDF request never gets bytes.
  assert.equal(prefersBlobBytes("text/turtle", "image/png"), false);
  // A format this gateway cannot produce at all is a 406 for the handler, not
  // a reason to send an image.
  assert.equal(prefersBlobBytes("application/zip", "image/png"), false);
});
