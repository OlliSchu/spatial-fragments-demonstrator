import assert from "node:assert/strict";
import test from "node:test";

import {
  otherProjects,
  projectOfOption,
  projectOptionValue,
} from "./projects.js";

test("offers the projects other than the loaded one", () => {
  const listing = {
    current: { project: "nbw", title: "Nibelungenbrücke Worms" },
    projects: [
      { project: "domhof-6", title: "Domhof 6, Aachen" },
      { project: "nbw", title: "Nibelungenbrücke Worms" },
    ],
  };
  assert.deepEqual(otherProjects(listing), [
    { project: "domhof-6", title: "Domhof 6, Aachen" },
  ]);
  assert.deepEqual(otherProjects(undefined), []);
});

test("a project option is told apart from a group", () => {
  assert.equal(projectOfOption(projectOptionValue("domhof")), "domhof");
  assert.equal(
    projectOfOption("http://localhost:4000/scene/project"),
    undefined,
  );
});
