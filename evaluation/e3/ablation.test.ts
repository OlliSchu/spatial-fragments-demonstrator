import assert from "node:assert/strict";
import { after, describe, it, type TestContext } from "node:test";

import {
  compareRows,
  withTime,
  type ResultRow,
  type ScenarioRecord,
} from "#shared/evaluation/index.js";
import { namedNode, type Quad, type Store, type Term } from "oxigraph";

import { readRepositoryFile, serve, storeProject } from "../services.js";
import { ablate, DOMHOF_DIR } from "./ablation.js";

/**
 * Evaluation E3: the graph `data/domhof-6` without its bcfOWL layer.
 *
 * The test applies `semantic/queries/evaluation/e3/remove-bcf-layer.ru` to
 * the authored files and serves the graph before and after the ablation,
 * each with a graph gateway and a SPOT-Q satellite in this process. Then it
 * shows four things:
 *
 * 1. The queries of E1 and E2 give the same results.
 * 2. The camera pose of each picture is still available through SOSA and
 *    SPOT.
 * 3. The ablation leaves no resource without rdf:type and adds no reference
 *    to an IRI that the graph does not describe.
 * 4. What goes is written out. It is the BCF layer, and the field of view and
 *    the aspect ratio of the cameras.
 *
 * The test writes nothing to `data/`.
 */

const SCENE = "http://localhost:4000/scene/";
const BCF = "http://localhost:4000/scene/bcf/";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const PREFIXES: Record<string, string> = {
  "bcfOWL:": "https://w3id.org/bcfOWL#",
  "dcterms:": "http://purl.org/dc/terms/",
  "prov:": "http://www.w3.org/ns/prov#",
};
const QUERIES = "semantic/queries/evaluation/";
/**
 * The pictures of the graph: four of the first site visit, 43 on the
 * numbered plans, and 50 of the third site visit.
 */
const range = (prefix: string, first: number, last: number, digits = 1) =>
  Array.from(
    { length: last - first + 1 },
    (_, index) => `${prefix}${String(first + index).padStart(digits, "0")}`,
  );
const PICTURES = [
  "1",
  "2",
  "4",
  "5",
  ...range("eg", 1, 10),
  ...range("og", 1, 17),
  ...range("dg", 1, 16),
  ...range("visit3-eg", 3, 12, 2),
  ...range("visit3-og", 1, 17, 2),
  ...range("visit3-dg", 1, 23, 2),
];

/** An IRI with one of the prefixes above, if one fits. */
function short(iri: string): string {
  for (const [prefix, namespace] of Object.entries(PREFIXES)) {
    if (iri.startsWith(namespace)) return prefix + iri.slice(namespace.length);
  }
  return iri;
}

/** One triple as text: subject, predicate, and object. */
function text(quad: Quad): string {
  const term = (value: Term) =>
    value.termType === "Literal" ? JSON.stringify(value.value) : value.value;
  return `${term(quad.subject)} ${term(quad.predicate)} ${term(quad.object)}`;
}

const subjects = (store: Store) =>
  new Set(store.match().map((quad) => quad.subject.value));

/** The values of one variable of a SELECT query in a store. */
function values(store: Store, query: string, variable: string): string[] {
  return (store.query(query) as Array<Map<string, Term>>).map(
    (row) => row.get(variable)!.value,
  );
}

function count(items: Iterable<string>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) counts[item] = (counts[item] ?? 0) + 1;
  return counts;
}

function reportDiff(
  t: TestContext,
  name: string,
  before: readonly ResultRow[],
  after: readonly ResultRow[],
): boolean {
  const { equal, missing, unexpected } = compareRows(before, after);
  t.diagnostic(
    `${name}: ${before.length} → ${after.length} rows (−${missing.length}, +${unexpected.length})`,
  );
  for (const row of missing) t.diagnostic(`− ${JSON.stringify(row)}`);
  for (const row of unexpected) t.diagnostic(`+ ${JSON.stringify(row)}`);
  return equal;
}

describe("E3: data/domhof-6 without bcfOWL", async () => {
  const { files, before: full, after: ablated } = await ablate();
  const folder = await storeProject(ablated);
  const withBcf = await serve(DOMHOF_DIR);
  const withoutBcf = await serve(folder.dir);
  after(async () => {
    await withBcf.close();
    await withoutBcf.close();
    await folder.remove();
  });

  async function sameRows(t: TestContext, file: string): Promise<ResultRow[]> {
    const query = await readRepositoryFile(QUERIES + file);
    const before = await withBcf.select(query);
    const after = await withoutBcf.select(query);
    assert.ok(reportDiff(t, file, before, after), `Results changed: ${file}`);
    return after;
  }

  // A store scan loads every quad into JavaScript. Do it once per graph.
  const keptSubjects = subjects(ablated);
  const removedSubjects = [...subjects(full)].filter(
    (subject) => !keptSubjects.has(subject),
  );

  it("counts the RDF statements removed from the copy", (t) => {
    const removed = full.size - ablated.size;
    t.diagnostic(`${full.size} → ${ablated.size} statements (−${removed})`);
    assert.equal(full.size, 7206);
    assert.equal(ablated.size, 6830);
  });

  describe("1. The queries of E1 and E2", () => {
    for (const file of [
      "e1-asset-space.sparql",
      "e1-document-space.sparql",
      "e1-metric-only.sparql",
    ]) {
      it(`${file} gives the same pictures`, async (t) => {
        const rows = await sameRows(t, file);
        assert.ok(rows.length > 0, "the query finds pictures");
      });
    }

    it("E2 gives the same staircase crack placement at each scenario step", async (t) => {
      const scenario = JSON.parse(
        await readRepositoryFile("evaluation/e2/fixtures/domhof/steps.json"),
      ) as ScenarioRecord;
      const query = await readRepositoryFile(scenario.query);
      const file = scenario.query.slice(QUERIES.length);
      const changed: string[] = [];
      let beforeCount = 0;
      let afterCount = 0;
      assert.ok(scenario.steps.length > 0);
      for (const step of scenario.steps) {
        const time = step.timestamp;
        assert.ok(time, `E2 step ${step.id} must have a timestamp`);
        const atTime = withTime(query, time);
        const before = await withBcf.select(atTime);
        const after = await withoutBcf.select(atTime);
        assert.ok(
          before.length > 0,
          `E2 step ${step.id} must return a placement`,
        );
        beforeCount += before.length;
        afterCount += after.length;
        if (!reportDiff(t, `${file} at ${time}`, before, after))
          changed.push(time);
      }
      t.diagnostic(
        `${file}: ${scenario.steps.length} steps, ${beforeCount} → ${afterCount} rows in total, ${changed.length} steps with changes`,
      );
      assert.deepEqual(changed, []);
    });
  });

  describe("2. The camera pose of each picture", () => {
    it("comes through SOSA and SPOT for the 97 pictures", async (t) => {
      const rows = await sameRows(t, "e3/picture-pose.rq");
      assert.equal(rows.length, PICTURES.length);
      for (const picture of PICTURES) {
        assert.ok(
          rows.some(
            (row) =>
              row.picture === `<${SCENE}capture_pointspace-picture-${picture}>`,
          ),
          `Picture-${picture}`,
        );
      }
    });
  });

  describe("3. Two counts", () => {
    it("finds no resource without rdf:type", async (t) => {
      const rows = await sameRows(t, "e3/untyped-resources.rq");
      assert.deepEqual(rows, []);
    });

    it("leaves the list of IRIs without descriptions unchanged", async (t) => {
      const rows = await sameRows(t, "e3/dangling-references.rq");
      // 125 files in /assets (97 pictures, 27 plan sheets, the IFC model),
      // 10 terms of SPOT, SPOT-AM, and QUDT, and 6 axes.
      assert.equal(rows.length, 141);
    });
  });

  describe("4. What goes", () => {
    it("removes only resources of the BCF layer and their history", () => {
      const reifiers = new Set(
        values(
          full,
          "SELECT ?r WHERE { ?r <http://www.w3.org/1999/02/22-rdf-syntax-ns#reifies> ?t }",
          "r",
        ),
      );
      const kind = (subject: string): string => {
        if (reifiers.has(subject)) return "reifier";
        const types = full
          .match(namedNode(subject), namedNode(RDF_TYPE))
          .map((quad) => short(quad.object.value));
        return (
          types.find((type) => type.startsWith("bcfOWL:")) ??
          types.sort().join(", ")
        );
      };
      assert.deepEqual(count(removedSubjects.map(kind)), {
        "bcfOWL:Project": 1,
        "bcfOWL:ExtensionSchema": 1,
        "bcfOWL:Topic": 3,
        "bcfOWL:Comment": 2,
        "bcfOWL:Viewpoint": 3,
        "bcfOWL:TopicType": 2,
        "bcfOWL:TopicStatus": 3,
        "bcfOWL:Priority": 1,
        "bcfOWL:Stage": 1,
        "bcfOWL:Label": 1,
        reifier: 9,
        "prov:Activity": 6,
      });
    });

    it("removes the history of the status and the title of the three Topics", () => {
      const removed = new Set(removedSubjects);
      const statements = (
        full.query(
          `SELECT ?reifier ?p WHERE {
           ?reifier <http://www.w3.org/1999/02/22-rdf-syntax-ns#reifies> <<( ?s ?p ?o )>> }`,
        ) as Array<Map<string, Term>>
      )
        .filter((row) => removed.has(row.get("reifier")!.value))
        .map((row) => short(row.get("p")!.value));
      assert.deepEqual(count(statements), {
        "bcfOWL:hasTopicStatus": 6,
        "dcterms:title": 3,
      });
    });

    it("removes from the resources that stay only the field of view and the aspect ratio of the 97 cameras", () => {
      // The cameras are SOSA Observations. bcfOWL is the only vocabulary in
      // this repository with these two values, so they go with the layer.
      // They are the only loss outside the BCF domain.
      const lost = full
        .match()
        .filter(
          (quad) => keptSubjects.has(quad.subject.value) && !ablated.has(quad),
        )
        .map((quad) => text(quad).replaceAll(SCENE, ""))
        .sort();
      assert.deepEqual(
        lost.map((triple) => triple.replace(/ "[^"]*"$/, "")),
        PICTURES.flatMap((picture) => [
          `capture_pointspace-picture-${picture} https://w3id.org/bcfOWL#hasAspectRatio`,
          `capture_pointspace-picture-${picture} https://w3id.org/bcfOWL#hasFieldOfView`,
        ]).sort(),
      );
      // The four pictures of the first site visit lose the same values as
      // in the simplified graph.
      for (const triple of [
        `capture_pointspace-picture-1 https://w3id.org/bcfOWL#hasFieldOfView "26.48104"`,
        `capture_pointspace-picture-2 https://w3id.org/bcfOWL#hasFieldOfView "51.28201"`,
        `capture_pointspace-picture-4 https://w3id.org/bcfOWL#hasFieldOfView "32.627704"`,
        `capture_pointspace-picture-5 https://w3id.org/bcfOWL#hasFieldOfView "16.79145"`,
      ]) {
        assert.ok(lost.includes(triple), triple);
      }
    });

    it("removes nothing from spatial-history.trig", () => {
      assert.deepEqual(
        files["spatial-history.trig"]
          .match()
          .filter((quad) => !ablated.has(quad))
          .map(text),
        [],
      );
    });

    it("keeps from bcf.trig only the two users and the five concept schemes, each with all its triples", () => {
      const bcf = files["bcf.trig"];
      const kept = new Set(
        bcf
          .match()
          .filter((quad) => ablated.has(quad))
          .map((quad) => quad.subject.value),
      );
      assert.deepEqual([...kept].sort(), [
        `${BCF}label_scheme`,
        `${BCF}priority_scheme`,
        `${BCF}reviewer`,
        `${BCF}stage_scheme`,
        `${BCF}status_scheme`,
        `${BCF}test_author`,
        `${BCF}type_scheme`,
      ]);
      for (const quad of bcf.match()) {
        if (kept.has(quad.subject.value)) {
          assert.ok(ablated.has(quad), `kept in part only: ${text(quad)}`);
        }
      }
    });

    it("leaves no triple with a bcfOWL term", async () => {
      assert.deepEqual(
        await withoutBcf.select(
          await readRepositoryFile(`${QUERIES}e3/bcf-residue.rq`),
        ),
        [],
      );
    });
  });
});
