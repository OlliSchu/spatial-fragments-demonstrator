import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createGraphGatewayApp } from "./index.js";
import { writeProjectJson } from "./projectFixture.test-support.js";

const turtle = `@prefix ex: <id/> .
@prefix bcfOWL: <https://w3id.org/bcfOWL#> .
@prefix dcterms: <http://purl.org/dc/terms/> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .

ex:project a bcfOWL:Project ;
  dcterms:identifier "project-one" ;
  dcterms:title "Example project" .

ex:status-statement rdf:reifies <<( ex:project ex:status "Open" )>> .
`;

const trig = `@prefix ex: <id/> .
ex:metadata { ex:project ex:revision 1 . }
`;

async function fixture(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "graph-gateway-dataset-"));
  await mkdir(path.join(root, "rdf"));
  await writeFile(path.join(root, "rdf", "project.ttl"), turtle);
  await writeFile(path.join(root, "rdf", "metadata.trig"), trig);
  await writeProjectJson(root, ["rdf/project.ttl", "rdf/metadata.trig"]);
  return root;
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

async function postQuery(baseUrl: string, query: string): Promise<Response> {
  return fetch(`${baseUrl}/sparql`, {
    method: "POST",
    headers: {
      accept: "application/sparql-results+json",
      "content-type": "application/sparql-query",
    },
    body: query,
  });
}

test("serves the selected RDF dataset through the graph gateway", async (t) => {
  const projectDir = await fixture();
  const { app, state } = await createGraphGatewayApp({ projectDir });
  const { server, baseUrl } = await listen(app);
  t.after(() => stop(server));

  await t.test("reports the loaded snapshot", async () => {
    const response = await fetch(`${baseUrl}/health`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    assert.deepEqual(await response.json(), {
      ok: true,
      service: "graph-gateway",
      datasetId: path.basename(projectDir),
      datasetDigest: state.dataset.datasetDigest,
      quadCount: 5,
      rdfFileCount: 2,
      loadedAt: state.dataset.loadedAt,
      loadTimeMs: state.dataset.loadTimeMs,
    });
    assert.match(state.dataset.datasetDigest, /^[0-9a-f]{64}$/u);
  });

  await t.test("exports the complete snapshot with named graphs", async () => {
    const response = await fetch(`${baseUrl}/snapshot`, {
      headers: { accept: "application/n-quads" },
    });
    assert.equal(response.status, 200);
    assert.match(
      response.headers.get("content-type") ?? "",
      /application\/n-quads/u,
    );
    const source = await response.text();
    assert.match(source, /http:\/\/localhost:4000\/id\/project/u);
    assert.match(source, /http:\/\/localhost:4000\/id\/metadata/u);
  });

  await t.test("returns SPARQL SELECT bindings", async () => {
    const response = await postQuery(
      baseUrl,
      `PREFIX dcterms: <http://purl.org/dc/terms/>
       SELECT ?name WHERE { <id/project> dcterms:title ?name }`,
    );
    assert.equal(response.status, 200, await response.clone().text());
    const result = (await response.json()) as {
      results: { bindings: Array<{ name: { value: string } }> };
    };
    assert.equal(result.results.bindings[0]?.name.value, "Example project");
  });

  await t.test(
    "answers a pattern with a literal subject with no match",
    async () => {
      // The triple term binds ?value to the literal "Open", and the OPTIONAL
      // then uses it as a subject. Oxigraph refuses such a pattern. The
      // gateway answered with an error, or stopped, for a valid query.
      const response = await postQuery(
        baseUrl,
        `PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
         PREFIX dcterms: <http://purl.org/dc/terms/>
         SELECT ?value ?label WHERE {
           ?statement rdf:reifies <<( ?resource ?predicate ?value )>> .
           OPTIONAL { ?value dcterms:title ?label }
         }`,
      );
      assert.equal(response.status, 200, await response.clone().text());
      const result = (await response.json()) as {
        results: { bindings: Array<Record<string, { value: string }>> };
      };
      assert.deepEqual(
        result.results.bindings.map((binding) => binding.value?.value),
        ["Open"],
      );
      assert.equal((await fetch(`${baseUrl}/health`)).status, 200);
    },
  );

  await t.test("preserves and queries named graphs", async () => {
    const response = await postQuery(
      baseUrl,
      `SELECT ?revision WHERE {
        GRAPH <id/metadata> { <id/project> <id/revision> ?revision }
      }`,
    );
    assert.equal(response.status, 200, await response.clone().text());
    const result = (await response.json()) as {
      results: { bindings: Array<{ revision: { value: string } }> };
    };
    assert.equal(result.results.bindings[0]?.revision.value, "1");
  });

  await t.test("queries RDF 1.2 triple terms", async () => {
    const response = await postQuery(
      baseUrl,
      `PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
       SELECT ?statement WHERE {
         ?statement rdf:reifies <<( <id/project> <id/status> "Open" )>>
       }`,
    );
    assert.equal(response.status, 200, await response.clone().text());
    const result = (await response.json()) as {
      results: { bindings: Array<{ statement: { value: string } }> };
    };
    assert.equal(
      result.results.bindings[0]?.statement.value,
      "http://localhost:4000/id/status-statement",
    );
  });

  await t.test("supports ASK and CONSTRUCT query forms", async () => {
    const ask = await postQuery(
      baseUrl,
      "ASK { <id/project> ?predicate ?object }",
    );
    assert.equal(ask.status, 200, await ask.clone().text());
    assert.equal(((await ask.json()) as { boolean: boolean }).boolean, true);

    const construct = await postQuery(
      baseUrl,
      "CONSTRUCT { <id/copy> ?predicate ?object } WHERE { <id/project> ?predicate ?object }",
    );
    assert.equal(construct.status, 200, await construct.clone().text());
    assert.match(
      construct.headers.get("content-type") ?? "",
      /application\/n-quads/u,
    );
    assert.match(await construct.text(), /http:\/\/localhost:4000\/id\/copy/u);
  });

  await t.test(
    "delegates the transformation-matrix magic predicate",
    async (t) => {
      const delegatedQueries: string[] = [];
      const sourceIris = Array.from(
        { length: 1_000 },
        (_, index) => `http://localhost:4000/id/source-${index}`,
      );
      const satellite = http.createServer((request, response) => {
        const url = new URL(request.url ?? "/", "http://localhost");
        if (request.method === "GET" && !url.searchParams.has("query")) {
          response.setHeader("content-type", "text/turtle");
          response.end(`@prefix sd: <http://www.w3.org/ns/sparql-service-description#> .
          <http://127.0.0.1:${(satellite.address() as { port: number }).port}/fs/spot-q>
            a sd:Service ;
            sd:endpoint <http://127.0.0.1:${(satellite.address() as { port: number }).port}/fs/spot-q> ;
            sd:supportedLanguage sd:SPARQL11Query .`);
          return;
        }
        const chunks: Buffer[] = [];
        request.on("data", (chunk: Buffer) => chunks.push(chunk));
        request.on("end", () => {
          const delegatedQuery =
            url.searchParams.get("query") ?? Buffer.concat(chunks).toString();
          delegatedQueries.push(delegatedQuery);
          response.setHeader("content-type", "application/sparql-results+json");
          response.end(
            JSON.stringify({
              head: { vars: ["source", "target", "matrix"] },
              results: {
                bindings: delegatedQuery.includes("emptyTransformation")
                  ? []
                  : sourceIris.map((source) => ({
                      source: {
                        type: "uri",
                        value: source,
                      },
                      target: {
                        type: "uri",
                        value: "http://localhost:4000/id/target",
                      },
                      matrix: {
                        type: "literal",
                        value: "[1,0,0,0,0,1,0,0,0,0,1,0,2,3,4,1]",
                        datatype: "https://w3id.org/gom#columnMajorArray",
                      },
                    })),
              },
            }),
          );
        });
      });
      await new Promise<void>((resolve) =>
        satellite.listen(0, "127.0.0.1", resolve),
      );
      t.after(() => stop(satellite));
      const address = satellite.address();
      assert.ok(address && typeof address !== "string");

      const response = await postQuery(
        baseUrl,
        `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       SELECT ?source ?target ?matrix WHERE {
         VALUES ?source { ${sourceIris.map((source) => `<${source}>`).join(" ")} }
         VALUES ?target { <id/target> }
         SERVICE <http://127.0.0.1:${address.port}/fs/spot-q> {
           ?source spot-q:transformationMatrix [
             spot-q:target ?target ;
             spot-q:value ?matrix
           ] .
         }
       }`,
      );
      assert.equal(response.status, 200, await response.clone().text());
      const result = (await response.json()) as {
        results: { bindings: Array<{ matrix: { value: string } }> };
      };
      assert.equal(result.results.bindings.length, sourceIris.length);
      assert.equal(
        result.results.bindings[0]?.matrix.value,
        "[1,0,0,0,0,1,0,0,0,0,1,0,2,3,4,1]",
      );
      assert.ok(
        delegatedQueries.some((query) => /transformationMatrix/u.test(query)),
      );
      assert.equal(delegatedQueries.length, 1);

      const joined = await postQuery(
        baseUrl,
        `PREFIX dcterms: <http://purl.org/dc/terms/>
         PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
         # @single-service-bind-join@
         # @service-bind: source@
         SELECT ?project ?source ?matrix WHERE {
           ?project dcterms:title "Example project" .
           VALUES ?source { <id/source-0> }
           SERVICE <http://127.0.0.1:${address.port}/fs/spot-q> {
             ?source spot-q:transformationMatrix [
               spot-q:target <id/target> ;
               spot-q:value ?matrix
             ] .
           }
         }`,
      );
      assert.equal(joined.status, 200, await joined.clone().text());
      const joinedResult = (await joined.json()) as {
        results: {
          bindings: Array<{
            project: { value: string };
            source: { value: string };
          }>;
        };
      };
      assert.equal(joinedResult.results.bindings.length, 1);
      assert.equal(
        joinedResult.results.bindings[0]?.project.value,
        "http://localhost:4000/id/project",
      );
      assert.equal(
        joinedResult.results.bindings[0]?.source.value,
        "http://localhost:4000/id/source-0",
      );
      assert.equal(delegatedQueries.length, 2);
      assert.doesNotMatch(delegatedQueries[1]!, /\bSERVICE\b/u);
      assert.match(
        delegatedQueries[1]!,
        /VALUES \?source \{ <http:\/\/localhost:4000\/id\/source-0> \}/u,
      );

      const optionalEmpty = await postQuery(
        baseUrl,
        `PREFIX dcterms: <http://purl.org/dc/terms/>
         PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
         # @single-service-bind-join@
         SELECT ?project ?matrix WHERE {
           ?project dcterms:title "Example project" .
           OPTIONAL {
             SERVICE <http://127.0.0.1:${address.port}/fs/spot-q> {
               ?source spot-q:emptyTransformation [ spot-q:value ?matrix ] .
             }
           }
         }`,
      );
      assert.equal(
        optionalEmpty.status,
        200,
        await optionalEmpty.clone().text(),
      );
      const optionalEmptyResult = (await optionalEmpty.json()) as {
        results: { bindings: Array<{ project: { value: string } }> };
      };
      assert.equal(optionalEmptyResult.results.bindings.length, 1);
      assert.equal(
        optionalEmptyResult.results.bindings[0]?.project.value,
        "http://localhost:4000/id/project",
      );
      assert.equal(delegatedQueries.length, 3);
    },
  );

  await t.test("accepts GET and form-encoded SPARQL queries", async () => {
    const getUrl = new URL(`${baseUrl}/sparql`);
    getUrl.searchParams.set("query", "ASK {}");
    assert.equal((await fetch(getUrl)).status, 200);

    const form = await fetch(`${baseUrl}/sparql`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ query: "ASK {}" }),
    });
    assert.equal(form.status, 200, await form.clone().text());
  });

  await t.test(
    "classifies and rejects an unattributed update without changing the store",
    async () => {
      const before = state.dataset.store.size;
      // A SPARQL Update is accepted at /sparql, but every write must
      // still name the actor it is attributed to. No X-Actor-Iri
      // header is a malformed request, not a governed write that happens to
      // fail policy.
      const update = await fetch(`${baseUrl}/sparql`, {
        method: "POST",
        headers: { "content-type": "application/sparql-update" },
        body: `PREFIX ex: <id/>
        INSERT DATA { ex:unsafe ex:value true }`,
      });
      assert.equal(update.status, 400);
      assert.match(JSON.stringify(await update.json()), /X-Actor-Iri/u);
      assert.equal(state.dataset.store.size, before);

      const disguised = await fetch(`${baseUrl}/sparql`, {
        method: "POST",
        headers: { "content-type": "application/sparql-query" },
        body: "INSERT DATA { <id/unsafe> <id/value> true }",
      });
      assert.equal(disguised.status, 400);
      assert.equal(state.dataset.store.size, before);
    },
  );

  await t.test("returns a client error for invalid SPARQL", async () => {
    const response = await postQuery(baseUrl, "SELECT WHERE {");
    assert.equal(response.status, 400);
    assert.match(JSON.stringify(await response.json()), /invalid/u);
  });
});

test("rejects a project without project.json", async () => {
  const projectDir = await mkdtemp(
    path.join(os.tmpdir(), "graph-gateway-empty-"),
  );
  await assert.rejects(
    createGraphGatewayApp({ projectDir }),
    /has no project\.json/u,
  );
});

test("rejects a project.json that names no graph file", async () => {
  const projectDir = await mkdtemp(
    path.join(os.tmpdir(), "graph-gateway-empty-"),
  );
  await writeProjectJson(projectDir, []);
  await assert.rejects(
    createGraphGatewayApp({ projectDir }),
    /must list at least one file/u,
  );
});

test("rejects a missing dataset directory", async () => {
  await assert.rejects(
    createGraphGatewayApp({ projectDir: "/path/that/does/not/exist" }),
    /project folder does not exist/u,
  );
});
