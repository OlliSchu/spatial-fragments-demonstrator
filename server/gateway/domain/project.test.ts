import assert from "node:assert/strict";
import test from "node:test";

import {
  findAssetMount,
  isProjectName,
  parseProjectConfig,
} from "./project.js";

test("reads a complete project.json", () => {
  assert.deepEqual(
    parseProjectConfig({
      title: "Domhof 6",
      graph: ["dataset/graph/scene.ttl", "bcf.trig"],
      mutations: "mutations.trig",
      assets: { "/assets/images/": "dataset/pictures/" },
    }),
    {
      title: "Domhof 6",
      graph: ["dataset/graph/scene.ttl", "bcf.trig"],
      mutations: "mutations.trig",
      assets: { "/assets/images/": "dataset/pictures/" },
    },
  );
});

test("refuses graph files and folders outside the project", () => {
  assert.throws(() => parseProjectConfig({ graph: [] }), /at least one file/);
  assert.throws(
    () => parseProjectConfig({ graph: ["../other/scene.ttl"] }),
    /invalid file/,
  );
  assert.throws(
    () => parseProjectConfig({ graph: ["scene.json"] }),
    /invalid file/,
  );
  assert.throws(
    () =>
      parseProjectConfig({
        graph: ["scene.ttl"],
        assets: { "/assets/images/": "/absolute/" },
      }),
    /folder of \/assets\/images\/ is invalid/,
  );
  assert.throws(
    () =>
      parseProjectConfig({ graph: ["scene.ttl"], assets: { "/other/": "x/" } }),
    /must look like \/assets\/<name>\//,
  );
});

test("finds the mount with the longest path prefix", () => {
  const mounts = [
    { mountPath: "/assets/plans/", root: "/a" },
    { mountPath: "/assets/plans/sheets/", root: "/b" },
  ];
  assert.equal(findAssetMount(mounts, "/assets/plans/x.pdf")?.root, "/a");
  assert.equal(
    findAssetMount(mounts, "/assets/plans/sheets/y.png")?.root,
    "/b",
  );
  assert.equal(findAssetMount(mounts, "/assets/images/z.jpg"), undefined);
});

test("a project name is one folder name", () => {
  assert.equal(isProjectName("domhof-6"), true);
  assert.equal(isProjectName("../data"), false);
  assert.equal(isProjectName(".."), false);
  assert.equal(isProjectName("a/b"), false);
});
