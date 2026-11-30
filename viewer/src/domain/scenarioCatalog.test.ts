import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  parseScenarioCatalog,
  ScenarioCatalogError,
} from "./scenarioCatalog.js";

const FOLDER = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../semantic/queries/scenarios",
);

function repositoryCatalog() {
  const files = new Map(
    readdirSync(FOLDER)
      .filter((name) => name.endsWith(".rq"))
      .map((name) => [name, readFileSync(path.join(FOLDER, name), "utf8")]),
  );
  return parseScenarioCatalog(
    readFileSync(path.join(FOLDER, "scenarios.ttl"), "utf8"),
    files,
  );
}

const HEAD = `@prefix mf: <http://www.w3.org/2001/sw/DataAccess/tests/test-manifest#> .
@prefix qt: <http://www.w3.org/2001/sw/DataAccess/tests/test-query#> .
@prefix dcterms: <http://purl.org/dc/terms/> .
@prefix sc: <vocabulary#> .
@prefix : <#> .
<> a mf:Manifest ; mf:entries ( :a ) .
`;

test("the catalog of the repository reads, in the order of its entries", () => {
  const scenarios = repositoryCatalog();
  assert.deepEqual(
    scenarios.map((scenario) => scenario.id.split("#").pop()),
    [
      "pictures-in-room",
      "pictures-near-damage",
      "damages-in-rooms",
      "plan-with-rooms",
      "latest-plans",
      "plans-in-february",
    ],
  );
  for (const scenario of scenarios) {
    assert.ok(scenario.question, `${scenario.id} has a question`);
    assert.ok(scenario.description, `${scenario.id} has a description`);
    assert.equal(scenario.project, "domhof-6");
  }
});

test("a query scenario names its variables", () => {
  const near = repositoryCatalog().find((scenario) =>
    scenario.id.endsWith("#pictures-near-damage"),
  );
  assert.equal(near?.query?.fileName, "pictures-near-damage.rq");
  assert.equal(near?.query?.originVariable, "damage");
  assert.equal(near?.query?.radiusVariable, "radius");
  assert.equal(near?.query?.resultVariable, "picture");
  assert.equal(near?.distanceVariable, "distance");
  assert.match(near?.query?.text ?? "", /spot-q:nearby/u);
});

test("a view scenario names its view, context, and activity", () => {
  const february = repositoryCatalog().find((scenario) =>
    scenario.id.endsWith("#plans-in-february"),
  );
  assert.equal(february?.view, "latest-plans");
  assert.equal(february?.query, undefined);
  assert.match(february?.activityId ?? "", /0007-place-gc-030-dachgeschoss$/u);
});

test("a scenario without an action, or with an unknown view, is an error", () => {
  assert.throws(
    () =>
      parseScenarioCatalog(
        `${HEAD}:a dcterms:title "A" ; sc:project "p" .`,
        new Map(),
      ),
    ScenarioCatalogError,
  );
  assert.throws(
    () =>
      parseScenarioCatalog(
        `${HEAD}:a dcterms:title "A" ; sc:project "p" ; sc:view "nowhere" .`,
        new Map(),
      ),
    /unknown view nowhere/u,
  );
  assert.throws(
    () =>
      parseScenarioCatalog(
        `${HEAD}:a dcterms:title "A" ; sc:project "p" ; qt:query <gone.rq> .`,
        new Map(),
      ),
    /gone\.rq of .* is missing/u,
  );
});
