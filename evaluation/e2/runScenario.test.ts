import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { runScenario } from "./runScenario.js";
import type { ScenarioDefinition } from "./scenarios.js";

/**
 * The runner on a small Domhof graph in a temporary repository folder, in
 * the form of data/domhof-6: the final scene, and the generation of each
 * resource in the default graph.
 */

const REPOSITORY = fileURLToPath(new URL("../../", import.meta.url));
const QUERIES = "semantic/queries/evaluation/e2";

const PREFIXES = `@prefix : <http://localhost:4000/scene/> .
@prefix gom: <https://w3id.org/gom#> .
@prefix prov: <http://www.w3.org/ns/prov#> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
@prefix spot: <https://w3id.org/spot#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
`;

const SCENE = `${PREFIXES}
:assetspace-domhof-6 a spot:AssetSpace .
:plan a spot:HorizontalAreaSpace .
:pointspace-damage-visit3-riss-treppenhaus a spot:PointSpace .
:pointspace-damage-visit3-riss-treppenhaus spot:hasAppearance :damage-on-plan .
:damage-on-plan a spot:EntityAppearance ; spot:appearsIn :plan ;
  gom:hasTransformationMatrix "M1" .
`;

const HISTORY = `${PREFIXES}
:register a prov:Activity ; prov:endedAtTime "2025-01-01T09:00:00Z"^^xsd:dateTime ;
  prov:wasAssociatedWith :exporter .
:place a prov:Activity ; prov:endedAtTime "2025-01-01T09:05:00Z"^^xsd:dateTime ;
  prov:wasAssociatedWith :exporter .
:plan a prov:Entity ; prov:wasGeneratedBy :register .
:pointspace-damage-visit3-riss-treppenhaus a prov:Entity ; prov:wasGeneratedBy :register .
:damage-on-plan a prov:Entity ; prov:wasGeneratedBy :place .
:link rdf:reifies <<( :pointspace-damage-visit3-riss-treppenhaus spot:hasAppearance :damage-on-plan )>> ;
  prov:wasGeneratedBy :place .
`;

async function repository(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "eval-e2-"));
  await mkdir(path.join(root, QUERIES), { recursive: true });
  await writeFile(
    path.join(root, QUERIES, "domhof-state-at.rq"),
    await readFile(
      path.join(REPOSITORY, QUERIES, "domhof-state-at.rq"),
      "utf8",
    ),
  );
  const project = path.join(root, "data", "domhof-6");
  await mkdir(project, { recursive: true });
  await writeFile(path.join(project, "scene.ttl"), SCENE);
  await writeFile(path.join(project, "spatial-history.trig"), HISTORY);
  await writeFile(
    path.join(project, "project.json"),
    JSON.stringify({ graph: ["scene.ttl", "spatial-history.trig"] }),
  );
  const folder = path.join(root, "scenario");
  await mkdir(folder);
  await writeFile(
    path.join(folder, "base.ru"),
    `PREFIX : <http://localhost:4000/scene/>
     PREFIX spot: <https://w3id.org/spot#>
     DELETE WHERE { :pointspace-damage-visit3-riss-treppenhaus spot:hasAppearance ?a . ?a ?p ?o }`,
  );
  await writeFile(
    path.join(folder, "step-1.ru"),
    `PREFIX : <http://localhost:4000/scene/>
     PREFIX gom: <https://w3id.org/gom#>
     PREFIX spot: <https://w3id.org/spot#>
     INSERT DATA {
       :pointspace-damage-visit3-riss-treppenhaus spot:hasAppearance :damage-on-plan .
       :damage-on-plan a spot:EntityAppearance ; spot:appearsIn :plan ;
         gom:hasTransformationMatrix "M1" .
     }`,
  );
  return root;
}

function definition(activity: string): ScenarioDefinition {
  return {
    id: "domhof",
    title: "Test",
    question: "Where was the crack?",
    project: "domhof-6",
    authored: ["scene.ttl"],
    base: "base.ru",
    query: `${QUERIES}/domhof-state-at.rq`,
    steps: [
      {
        id: 1,
        label: "The crack is placed",
        activity,
        agent: "http://localhost:4000/scene/exporter",
        update: "step-1.ru",
      },
    ],
  };
}

async function run(root: string, activity: string) {
  return runScenario({
    repositoryRoot: root,
    dataRoot: path.join(root, "data"),
    definition: definition(activity),
    folder: path.join(root, "scenario"),
    domainStateQuery: await readFile(
      path.join(REPOSITORY, QUERIES, "domain-state.rq"),
      "utf8",
    ),
    log: () => {},
  });
}

test("the runner reads the export and compares it with the oracle", async () => {
  const root = await repository();
  const result = await run(root, "http://localhost:4000/scene/place");

  assert.equal(result.record.export, "data/domhof-6");
  assert.doesNotMatch(result.snapshots.get("base.nq")!, /damage-on-plan/u);
  assert.match(result.snapshots.get("step-1.nq")!, /"M1"/u);
  assert.equal(result.record.steps[0]!.timestamp, "2025-01-01T09:05:00Z");

  const [step] = result.verification.steps;
  assert.equal(step!.t, "2025-01-01T09:05:00Z");
  assert.ok(result.verification.passed, JSON.stringify(step, null, 2));
  assert.equal(
    step!.actual[0]!.activity,
    "<http://localhost:4000/scene/place>",
  );

  // The gateway writes nothing to the project folder.
  const project = path.join(root, "data", "domhof-6");
  assert.deepEqual((await readdir(project)).sort(), [
    "project.json",
    "scene.ttl",
    "spatial-history.trig",
  ]);
});

test("a step whose activity the export lacks fails", async () => {
  const root = await repository();
  const result = await run(root, "http://localhost:4000/scene/missing");
  const [step] = result.verification.steps;
  assert.equal(result.verification.passed, false);
  assert.equal(step!.t, undefined);
  assert.equal(step!.actual.length, 0);
  assert.equal(step!.expected.length, 1);
});
