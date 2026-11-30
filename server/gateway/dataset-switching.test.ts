import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createGraphGatewayApp } from "./index.js";
import { writeProjectJson } from "./projectFixture.test-support.js";

const scene = (
  label: string,
) => `@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix spot: <https://w3id.org/spot#> .

<http://localhost:4000/scene/${label}> a spot:AssetSpace ;
  rdfs:label "${label}" .
`;

/** A data folder with the projects `bridge` and `domhof`, and one other folder. */
async function dataRoot(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "graph-gateway-switch-"));
  for (const project of ["bridge", "domhof"]) {
    const folder = path.join(root, project);
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, "scene.ttl"), scene(project));
    await writeProjectJson(folder, ["scene.ttl"]);
  }
  // A folder without project.json is not a project.
  await mkdir(path.join(root, "notes"));
  return root;
}

async function listen(
  app: unknown,
): Promise<{ server: http.Server; baseUrl: string }> {
  const server = http.createServer(app as never);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return { server, baseUrl: `http://127.0.0.1:${address.port}` };
}

async function close(server: http.Server): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

function select(baseUrl: string, project: string): Promise<Response> {
  return fetch(`${baseUrl}/datasets/select`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ project }),
  });
}

interface DigestBody {
  datasetDigest: string;
}

test("lists the projects and switches between them", async () => {
  const root = await dataRoot();
  const { app } = await createGraphGatewayApp({
    projectDir: path.join(root, "domhof"),
    dataRoot: root,
  });
  const { server, baseUrl } = await listen(app);
  try {
    const listing = (await (await fetch(`${baseUrl}/datasets`)).json()) as {
      current: { project: string };
      projects: Array<{ project: string; title: string }>;
    };
    assert.equal(listing.current.project, "domhof");
    assert.deepEqual(listing.projects, [
      { project: "bridge", title: "bridge" },
      { project: "domhof", title: "domhof" },
    ]);

    const before = (await (
      await fetch(`${baseUrl}/health`)
    ).json()) as DigestBody;
    const switched = await select(baseUrl, "bridge");
    assert.equal(switched.status, 200);
    const body = (await switched.json()) as { current: { project: string } };
    assert.equal(body.current.project, "bridge");
    const after = (await (
      await fetch(`${baseUrl}/health`)
    ).json()) as DigestBody;
    assert.notEqual(after.datasetDigest, before.datasetDigest);

    // Identifiers dereference against the dataset now loaded.
    const resource = await fetch(`${baseUrl}/scene/bridge`, {
      headers: { accept: "text/turtle" },
    });
    assert.equal(resource.status, 200);
  } finally {
    await close(server);
  }
});

test("refuses an unknown project and a path", async () => {
  const root = await dataRoot();
  const { app } = await createGraphGatewayApp({
    projectDir: path.join(root, "domhof"),
    dataRoot: root,
  });
  const { server, baseUrl } = await listen(app);
  try {
    for (const project of ["../outside", "notes", "missing"]) {
      const response = await select(baseUrl, project);
      assert.equal(response.status, 404, project);
    }
  } finally {
    await close(server);
  }
});

test("project switching is off without a data folder", async () => {
  const root = await dataRoot();
  const { app } = await createGraphGatewayApp({
    projectDir: path.join(root, "domhof"),
  });
  const { server, baseUrl } = await listen(app);
  try {
    const response = await select(baseUrl, "bridge");
    assert.notEqual(response.status, 200);
  } finally {
    await close(server);
  }
});

test("a switch replays the mutation log of the project", async () => {
  const root = await dataRoot();
  const folder = path.join(root, "bridge");
  const subject = "<http://localhost:4000/scene/bridge>";
  const label = "<http://www.w3.org/2000/01/rdf-schema#label>";
  await writeFile(
    path.join(folder, "mutations.trig"),
    [
      "#!lbcf-entry retraction 0",
      `${subject} ${label} "bridge" .`,
      "#!lbcf-entry delta 0",
      `${subject} ${label} "refined" .`,
      "",
    ].join("\n"),
  );
  await writeProjectJson(folder, ["scene.ttl"], {
    mutations: "mutations.trig",
  });
  const { app } = await createGraphGatewayApp({
    projectDir: path.join(root, "domhof"),
    dataRoot: root,
  });
  const { server, baseUrl } = await listen(app);
  try {
    assert.equal((await select(baseUrl, "bridge")).status, 200);
    const loaded = await (await fetch(`${baseUrl}/snapshot`)).text();
    assert.match(loaded, /"refined"/u);
    assert.doesNotMatch(loaded, /"bridge"/u);
  } finally {
    await close(server);
  }
});

test("a switch changes the asset folders", async () => {
  const root = await dataRoot();
  for (const project of ["bridge", "domhof"]) {
    const folder = path.join(root, project);
    await mkdir(path.join(folder, "plans"));
    await writeFile(path.join(folder, "plans", "plan.pdf"), `%PDF ${project}`);
    await writeProjectJson(folder, ["scene.ttl"], {
      assets: { "/assets/plans/": "plans/" },
    });
  }
  const { app } = await createGraphGatewayApp({
    projectDir: path.join(root, "domhof"),
    dataRoot: root,
  });
  const { server, baseUrl } = await listen(app);
  const plan = () =>
    fetch(`${baseUrl}/assets/plans/plan.pdf?format=blob`).then((response) =>
      response.text(),
    );
  try {
    assert.equal(await plan(), "%PDF domhof");
    assert.equal((await select(baseUrl, "bridge")).status, 200);
    assert.equal(await plan(), "%PDF bridge");
  } finally {
    await close(server);
  }
});

test("a switch drops the commits of the session", async () => {
  const root = await dataRoot();
  const { app } = await createGraphGatewayApp({
    projectDir: path.join(root, "domhof"),
    dataRoot: root,
  });
  const { server, baseUrl } = await listen(app);
  const subject = "<http://localhost:4000/scene/written-in-session>";
  try {
    const written = await fetch(`${baseUrl}/sparql`, {
      method: "POST",
      headers: {
        "content-type": "application/sparql-update",
        "x-actor-iri": "http://localhost:4000/scene/anna",
      },
      body: `INSERT DATA { ${subject} <http://www.w3.org/2000/01/rdf-schema#label> "x" }`,
    });
    assert.equal(written.status, 201, await written.clone().text());
    const before = (await (await fetch(`${baseUrl}/mutations`)).json()) as {
      commits: unknown[];
    };
    assert.equal(before.commits.length, 1);

    for (const project of ["bridge", "domhof"]) {
      assert.equal((await select(baseUrl, project)).status, 200);
    }

    // Back on the first project, the authored state has no session write.
    const after = (await (await fetch(`${baseUrl}/mutations`)).json()) as {
      commits: unknown[];
    };
    assert.deepEqual(after.commits, []);
    const snapshot = await (await fetch(`${baseUrl}/snapshot`)).text();
    assert.doesNotMatch(snapshot, /written-in-session/u);
  } finally {
    await close(server);
  }
});
