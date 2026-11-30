import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  compareResults,
  evaluationScene,
  excludedEntityIds,
  type ResultRow,
  type SceneLookup,
} from "./evaluationResult.js";
import {
  parseScenarioManifest,
  ScenarioManifestError,
} from "./scenarioManifest.js";
import { valuesBindings, valuesRow, withValuesOf } from "./valuesTransfer.js";
import { queryForm } from "../api/EvaluationQueryClient.js";

const EVALUATION_DIRECTORY = path.resolve(
  import.meta.dirname,
  "../../../semantic/queries/evaluation",
);

function repositoryFiles(): { manifest: string; files: Map<string, string> } {
  const files = new Map<string, string>();
  for (const name of readdirSync(EVALUATION_DIRECTORY)) {
    if (name.endsWith(".sparql"))
      files.set(
        name,
        readFileSync(path.join(EVALUATION_DIRECTORY, name), "utf8"),
      );
  }
  for (const folder of ["e2", "e3"]) {
    for (const name of readdirSync(path.join(EVALUATION_DIRECTORY, folder))) {
      if (name.endsWith(".rq"))
        files.set(
          name,
          readFileSync(path.join(EVALUATION_DIRECTORY, folder, name), "utf8"),
        );
    }
  }
  return {
    manifest: readFileSync(
      path.join(EVALUATION_DIRECTORY, "scenarios.ttl"),
      "utf8",
    ),
    files,
  };
}

const iri = (value: string) => ({ termType: "NamedNode", value });
const literal = (value: string) => ({ termType: "Literal", value });
const row = (entries: Record<string, { termType: string; value: string }>) =>
  new Map(Object.entries(entries)) as ResultRow;

const lookup: SceneLookup = {
  isEntity: (value) => value.startsWith("space:"),
  spacesOf: (value) =>
    value === "picture:2"
      ? ["space:picture-2"]
      : value === "picture:x"
        ? []
        : [],
};

test("the repository manifest lists E1 to E3 with their projects", () => {
  const { manifest, files } = repositoryFiles();
  const scenarios = parseScenarioManifest(manifest, files);
  assert.deepEqual(
    scenarios.map((scenario) => [scenario.identifier, scenario.project]),
    [
      ["E1", "domhof-6"],
      ["E2", "domhof-6"],
      ["E3", "domhof-6"],
    ],
  );
  const [assetSpace, documentSpace] = scenarios[0]!.variants;
  assert.equal(assetSpace?.fileName, "e1-asset-space.sparql");
  assert.equal(assetSpace?.originVariable, "damage");
  assert.equal(assetSpace?.radiusVariable, "radius");
  assert.equal(assetSpace?.scopeVariable, "storey");
  assert.equal(assetSpace?.resultVariable, "picture");
  assert.equal(assetSpace?.candidates?.fileName, "e1-metric-only.sparql");
  assert.equal(documentSpace?.contextVariable, "plan");
  assert.equal(documentSpace?.sameResultsAs, assetSpace);
});

test("E2 has one query for each dataset, each with its project and steps", () => {
  const { manifest, files } = repositoryFiles();
  const e2 = parseScenarioManifest(manifest, files)[1]!;
  assert.deepEqual(
    e2.variants.map((query) => [
      query.fileName,
      query.project,
      query.steps,
      query.resultVariable,
    ]),
    [
      ["domhof-state-at.rq", "domhof-6", "domhof", "space"],
      ["nbw-state-at.rq", "nbw", "nbw", "span"],
    ],
  );
  const nbw = e2.variants[1]!;
  assert.equal(nbw.markVariable, "method");
  assert.equal(nbw.markValue, "SPOT-SG");
  assert.equal(nbw.showModel, true);
  for (const query of e2.variants) {
    assert.match(query.text, /VALUES \?t \{ "[^"]+"\^\^xsd:dateTime \}/u);
  }
});

test("every variable that the manifest names is selected or in VALUES", () => {
  const { manifest, files } = repositoryFiles();
  for (const scenario of parseScenarioManifest(manifest, files)) {
    for (const query of scenario.variants) {
      for (const variable of [
        query.contextVariable,
        query.originVariable,
        query.radiusVariable,
        query.scopeVariable,
        query.resultVariable,
      ]) {
        if (!variable) continue;
        const select = query.text.match(/SELECT[^{]*/i)?.[0] ?? "";
        assert.ok(
          new RegExp(`\\?${variable}\\b`).test(select) ||
            valuesRow(query.text)?.has(variable),
          `${query.fileName} must select ?${variable} or bind it in VALUES`,
        );
      }
    }
  }
});

test("the E1 queries share the damage and the radius", () => {
  const { files } = repositoryFiles();
  const values = ["e1-asset-space", "e1-document-space", "e1-metric-only"].map(
    (name) => valuesRow(files.get(`${name}.sparql`)!),
  );
  for (const row of values) {
    assert.equal(
      row?.get("damage"),
      "domhof:ref_damage_pointspace-damage-visit3-riss-hinten-links",
    );
    assert.equal(row?.get("radius"), "3.0");
  }
});

test("the VALUES row gives the parameters as RDF terms", () => {
  const { files } = repositoryFiles();
  const parameters = valuesBindings(files.get("e1-document-space.sparql")!);
  assert.deepEqual(Object.fromEntries(parameters), {
    plan: {
      termType: "NamedNode",
      value: "http://localhost:4000/scene/documentspace-gc-030",
    },
    damage: {
      termType: "NamedNode",
      value:
        "http://localhost:4000/scene/ref_damage_pointspace-damage-visit3-riss-hinten-links",
    },
    radius: { termType: "Literal", value: "3.0" },
  });
});

test("E3 is a BCF workflow with a default export frame and picture", () => {
  const { manifest, files } = repositoryFiles();
  const e3 = parseScenarioManifest(manifest, files).find(
    (scenario) => scenario.identifier === "E3",
  );
  assert.equal(e3?.workflow, "bcf");
  assert.equal(
    e3?.exportFrame,
    "http://localhost:4000/scene/volumespace-projekt-001",
  );
  assert.equal(
    e3?.pictureSpace,
    "http://localhost:4000/scene/pointspace-picture-visit3-og02",
  );
  assert.equal(e3?.variants[0]?.fileName, "viewpoint-camera.rq");
});

test("a manifest query without its file is an error", () => {
  const manifest = `
    @prefix mf: <http://www.w3.org/2001/sw/DataAccess/tests/test-manifest#> .
    @prefix qt: <http://www.w3.org/2001/sw/DataAccess/tests/test-query#> .
    @prefix ev: <vocabulary#> .
    <> a mf:Manifest ; mf:entries ( <#s> ) .
    <#s> ev:project "p" ; ev:variants ( <#q> ) .
    <#q> qt:query <missing.sparql> .`;
  assert.throws(
    () => parseScenarioManifest(manifest, new Map()),
    ScenarioManifestError,
  );
});

test("the manifest roles decide what the scene shows", () => {
  const rows = [
    row({
      damageSpace: iri("space:damage-1"),
      storeySpace: iri("space:2-dg"),
      cameraSpace: iri("space:picture-2"),
      radius: literal("6.0"),
    }),
    row({
      damageSpace: iri("space:damage-1"),
      storeySpace: iri("space:2-dg"),
      cameraSpace: iri("space:picture-1"),
      radius: literal("6.0"),
    }),
  ];
  assert.deepEqual(
    evaluationScene(
      rows,
      {
        originVariable: "damageSpace",
        scopeVariable: "storeySpace",
        resultVariable: "cameraSpace",
        radiusVariable: "radius",
      },
      lookup,
    ),
    {
      originEntityIds: ["space:damage-1"],
      scopeEntityIds: ["space:2-dg"],
      resultEntityIds: ["space:picture-2", "space:picture-1"],
      radius: 6,
    },
  );
});

test("a query without roles shows every space in its rows", () => {
  const scene = evaluationScene(
    [
      row({ picture: iri("picture:2"), label: literal("Picture 2") }),
      row({ space: iri("space:storey"), other: iri("https://example.org/x") }),
    ],
    undefined,
    lookup,
  );
  assert.deepEqual(scene.resultEntityIds, ["space:picture-2", "space:storey"]);
});

test("a context variable names the root of the context to open", () => {
  const scene = evaluationScene(
    [row({ plan: iri("space:gc-030"), cameraSpace: iri("space:picture-2") })],
    { contextVariable: "plan", resultVariable: "cameraSpace" },
    lookup,
  );
  assert.equal(scene.contextRootId, "space:gc-030");
});

test("excluded candidates are the candidates that the query does not find", () => {
  assert.deepEqual(
    excludedEntityIds(
      ["space:picture-2"],
      ["space:picture-2", "space:picture-4", "space:picture-1"],
    ),
    ["space:picture-4", "space:picture-1"],
  );
});

test("a comparison ignores the order of the results", () => {
  assert.deepEqual(compareResults(["a", "b"], ["b", "a"]), {
    equal: true,
    onlyHere: [],
    onlyThere: [],
  });
  assert.deepEqual(compareResults(["a", "c"], ["a", "b"]), {
    equal: false,
    onlyHere: ["c"],
    onlyThere: ["b"],
  });
});

test("related queries take the values of the edited query", () => {
  const edited = `SELECT * WHERE {
  VALUES (?plan ?damage ?radius) {
    (domhof:documentspace-gc-030 domhof:ref_damage_pointspace-damage-visit3-riss-treppenhaus 10.0)
  }
}`;
  const related = `SELECT * WHERE {
  VALUES (?damage ?radius) {
    (domhof:ref_damage_pointspace-damage-visit3-riss-hinten-links 6.0)
  }
  ?s ?p ?o .
}`;
  const result = withValuesOf(edited, related);
  assert.deepEqual(
    [...valuesRow(result)!],
    [
      ["damage", "domhof:ref_damage_pointspace-damage-visit3-riss-treppenhaus"],
      ["radius", "10.0"],
    ],
  );
  assert.match(result, /\?s \?p \?o/);
});

test("values with spaces, quotes, and dollar signs survive the transfer", () => {
  const edited = `VALUES (?label ?price) { ("A $1 \\"room\\""@en 5) }`;
  const related = `VALUES (?label) { ("x") }`;
  assert.equal(
    valuesRow(withValuesOf(edited, related))?.get("label"),
    `"A $1 \\"room\\""@en`,
  );
});

test("a query without a VALUES block stays unchanged", () => {
  assert.equal(withValuesOf("SELECT * {}", "ASK {}"), "ASK {}");
});

test("the query form skips the prologue and the comments", () => {
  assert.equal(
    queryForm(`# E1: SELECT the pictures
PREFIX spot: <https://w3id.org/spot#>
BASE <http://example.org/>
select ?s WHERE { ?s ?p "INSERT" }`),
    "SELECT",
  );
  assert.equal(
    queryForm(
      "PREFIX ex: <http://example.org/>\nINSERT DATA { ex:a ex:b ex:c }",
    ),
    "INSERT",
  );
  assert.equal(queryForm("# only a comment"), undefined);
});
