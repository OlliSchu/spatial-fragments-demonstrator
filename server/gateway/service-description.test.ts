import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createGraphGatewayApp } from "./index.js";
import { writeProjectJson } from "./projectFixture.test-support.js";

const turtle = `@prefix ex: <id/> .
@prefix dcterms: <http://purl.org/dc/terms/> .

ex:project dcterms:title "Example project" .
`;

/**
 * Two profiles, so the tests can check that a dereferenced profile returns
 * only its own statements and that the dependency link is read.
 */
const baseProfile = `@prefix dcterms: <http://purl.org/dc/terms/> .
@prefix prof: <http://www.w3.org/ns/dx/prof/> .
@prefix role: <http://www.w3.org/ns/dx/prof/role/> .
@prefix : <profiles/> .

:base a prof:Profile ;
  dcterms:title "Base profile"@en ;
  dcterms:description "The base conventions."@en ;
  prof:hasToken "base" ;
  prof:hasResource :base-rule .

:base-rule a prof:ResourceDescriptor ;
  prof:hasRole role:Guidance ;
  dcterms:title "A base rule"@en ;
  dcterms:description "Named graphs carry meaning."@en .
`;

const derivedProfile = `@prefix dcterms: <http://purl.org/dc/terms/> .
@prefix prof: <http://www.w3.org/ns/dx/prof/> .
@prefix role: <http://www.w3.org/ns/dx/prof/role/> .
@prefix : <profiles/> .

:derived a prof:Profile ;
  dcterms:title "Derived profile"@en ;
  prof:hasToken "derived" ;
  prof:isProfileOf :base ;
  prof:hasResource :derived-rule .

:derived-rule a prof:ResourceDescriptor ;
  prof:hasRole role:Validation ;
  dcterms:title "A derived rule"@en .
`;

async function fixture(): Promise<{ projectDir: string; profilesDir: string }> {
  const root = await mkdtemp(path.join(os.tmpdir(), "graph-gateway-service-"));
  const projectDir = path.join(root, "rdf");
  const profilesDir = path.join(root, "profiles");
  await mkdir(projectDir);
  await mkdir(profilesDir);
  await writeFile(path.join(projectDir, "project.ttl"), turtle);
  await writeProjectJson(projectDir, ["project.ttl"]);
  await writeFile(path.join(profilesDir, "base.ttl"), baseProfile);
  await writeFile(path.join(profilesDir, "derived.ttl"), derivedProfile);
  return { projectDir, profilesDir };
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

test("describes the service and its profiles", async (t) => {
  const { projectDir, profilesDir } = await fixture();
  const { app } = await createGraphGatewayApp({ projectDir, profilesDir });
  const { server, baseUrl } = await listen(app);
  t.after(() => stop(server));

  await t.test(
    "serves a service description from the endpoint IRI",
    async () => {
      const response = await fetch(`${baseUrl}/sparql`, {
        headers: { accept: "text/turtle" },
      });
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-type") ?? "", /text\/turtle/u);
      const body = await response.text();

      assert.match(body, /sd:Service/u);
      assert.match(body, /sd:endpoint/u);
      assert.match(body, /sd:SPARQL11Query/u);
      assert.match(body, /sd:defaultDataset/u);
      assert.match(body, /Functional Satellites/u);
      // The description declares the dataset conventions by reference.
      assert.match(body, /dcterms:conformsTo/u);
      assert.match(body, /profiles\/base/u);
    },
  );

  await t.test("advertises SPARQL Update", async () => {
    const response = await fetch(`${baseUrl}/sparql`, {
      headers: { accept: "text/turtle" },
    });
    const body = await response.text();
    // The description states what this deployment tests, and it changes when
    // the tested capability changes: the endpoint accepts update operations
    // now.
    assert.match(body, /sd:supportedLanguage\s+sd:SPARQL11Update/u);
  });

  await t.test("keeps the query endpoint working", async () => {
    const url = new URL(`${baseUrl}/sparql`);
    url.searchParams.set("query", "ASK {}");
    const response = await fetch(url);
    assert.equal(response.status, 200);
    assert.equal(
      ((await response.json()) as { boolean: boolean }).boolean,
      true,
    );
  });

  await t.test("serves the landing page with the profiles", async () => {
    const response = await fetch(`${baseUrl}/`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /text\/html/u);
    const body = await response.text();
    assert.match(body, /Spatial Fragments Demonstrator graph gateway/u);
    assert.match(body, /Base profile/u);
    assert.match(body, /Derived profile/u);
    // The rules a consumer must know are stated on the entry page itself.
    assert.match(body, /Named graphs carry meaning/u);
    assert.match(body, /rdf:reifies/u);
  });

  await t.test("negotiates RDF for the landing page", async () => {
    const response = await fetch(`${baseUrl}/`, {
      headers: { accept: "text/turtle" },
    });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /sd:Service/u);
  });

  await t.test("lists the profiles without their detail", async () => {
    const response = await fetch(`${baseUrl}/profiles`, {
      headers: { accept: "text/turtle" },
    });
    assert.equal(response.status, 200);
    const body = await response.text();
    assert.match(body, /profiles\/base/u);
    assert.match(body, /profiles\/derived/u);
    // The index links to the profiles; the descriptors live on each profile.
    assert.doesNotMatch(body, /base-rule/u);
  });

  await t.test("dereferences one profile with its descriptors", async () => {
    const response = await fetch(`${baseUrl}/profiles/base`, {
      headers: { accept: "text/turtle" },
    });
    assert.equal(response.status, 200);
    const body = await response.text();
    assert.match(body, /Base profile/u);
    assert.match(body, /base-rule/u);
    assert.match(body, /Named graphs carry meaning/u);
    // A profile IRI must return that profile, not the whole collection.
    assert.doesNotMatch(body, /derived-rule/u);
  });

  await t.test("reads the profile dependency", async () => {
    const response = await fetch(`${baseUrl}/profiles/derived`);
    assert.equal(response.status, 200);
    const body = await response.text();
    assert.match(body, /Derived profile/u);
    assert.match(body, /Builds on/u);
    assert.match(body, /Base profile/u);
  });

  await t.test("falls through when a token is not a profile", async () => {
    const response = await fetch(`${baseUrl}/profiles/unknown`, {
      headers: { accept: "text/turtle" },
    });
    // The resource handler answers, because the path may be an identifier.
    assert.equal(response.status, 404);
  });

  await t.test("refuses a media type it cannot produce", async () => {
    const response = await fetch(`${baseUrl}/`, {
      headers: { accept: "application/pdf" },
    });
    assert.equal(response.status, 406);
  });
});

test("serves the repository profiles against the default directory", async (t) => {
  const { projectDir } = await fixture();
  const { app, state } = await createGraphGatewayApp({ projectDir });
  const { server, baseUrl } = await listen(app);
  t.after(() => stop(server));

  // The five composable profiles the deployment publishes.
  assert.deepEqual(
    state.profiles.profiles.map((profile) => profile.token).sort(),
    [
      "base-linked-data",
      "bcf-interchange",
      "provenance",
      "spatial",
      "spatial-history",
    ],
  );

  for (const token of [
    "base-linked-data",
    "provenance",
    "spatial",
    "bcf-interchange",
  ]) {
    const response = await fetch(`${baseUrl}/profiles/${token}`, {
      headers: { accept: "text/turtle" },
    });
    assert.equal(response.status, 200, token);
    assert.match(await response.text(), /prof:Profile/u);
  }
});
