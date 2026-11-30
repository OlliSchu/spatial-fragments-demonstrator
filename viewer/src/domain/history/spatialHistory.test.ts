import assert from "node:assert/strict";
import test from "node:test";
import { DataFactory } from "rdf-data-factory";
import type { Quad } from "@rdfjs/types";

import {
  identityMatrix,
  type Matrix4,
  type QuadStore,
  type RdfTerm,
  type SpatialScene,
} from "@spot-demonstrator/spatial-core";

import {
  applySpatialHistoryState,
  readSpatialHistory,
  spatialStateAt,
} from "./index.js";

const factory = new DataFactory();
const literal = factory.literal.bind(factory);
const namedNode = factory.namedNode.bind(factory);
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const PROV = "http://www.w3.org/ns/prov#";
const GOM = "https://w3id.org/gom#";
const SPOT = "https://w3id.org/spot#";
const XSD_DATE_TIME = "http://www.w3.org/2001/XMLSchema#dateTime";
const MATRIX = `${GOM}hasTransformationMatrix`;

class Store implements QuadStore {
  constructor(readonly quads: Quad[]) {}
  get size(): number {
    return this.quads.length;
  }
  getQuads(
    subject: RdfTerm | null,
    predicate: RdfTerm | null,
    object: RdfTerm | null,
    graph: RdfTerm | null,
  ): Quad[] {
    return this.quads.filter(
      (item) =>
        (!subject || item.subject.equals(subject)) &&
        (!predicate || item.predicate.equals(predicate)) &&
        (!object || item.object.equals(object)) &&
        (!graph || item.graph.equals(graph)),
    );
  }
}

const matrix = (x: number): Matrix4 => {
  const result = identityMatrix();
  result[12] = x;
  return result;
};
const matrixLiteral = (x: number) =>
  literal(
    `[1,0,0,0,0,1,0,0,0,0,1,0,${x},0,0,1]`,
    namedNode(`${GOM}columnMajorArray`),
  );

function statement(subject: string, predicate: string, object: RdfTerm): Quad {
  return factory.quad(
    namedNode(subject),
    namedNode(predicate),
    object as Quad["object"],
  ) as Quad;
}

function fixture(): { store: Store; scene: SpatialScene } {
  const quads: Quad[] = [];
  const addActivity = (id: string, time: string) => {
    quads.push(
      statement(
        id,
        `${PROV}endedAtTime`,
        literal(time, namedNode(XSD_DATE_TIME)),
      ),
      statement(id, `${PROV}wasAssociatedWith`, namedNode("urn:agent")),
      statement(id, "http://www.w3.org/2000/01/rdf-schema#label", literal(id)),
    );
  };
  const addReifier = (
    id: string,
    activity: string,
    quoted: Quad,
    revision?: string,
  ) => {
    quads.push(
      statement(id, `${RDF}reifies`, quoted),
      statement(id, `${PROV}wasGeneratedBy`, namedNode(activity)),
    );
    if (revision)
      quads.push(statement(id, `${PROV}wasRevisionOf`, namedNode(revision)));
  };

  for (const id of ["urn:asset", "urn:plan", "urn:child", "urn:always"]) {
    quads.push(statement(id, `${RDF}type`, namedNode(`${SPOT}EntitySpace`)));
  }
  addActivity("urn:a0", "2025-01-01T09:00:00Z");
  addActivity("urn:a1", "2025-01-01T09:01:00Z");
  addActivity("urn:a2", "2025-01-01T09:02:00Z");
  addReifier(
    "urn:r-asset",
    "urn:a0",
    statement("urn:asset", `${RDF}type`, namedNode(`${SPOT}AssetSpace`)),
  );
  addReifier(
    "urn:r-plan",
    "urn:a1",
    statement("urn:plan", `${RDF}type`, namedNode(`${SPOT}EntitySpace`)),
  );
  addReifier(
    "urn:m0",
    "urn:a1",
    statement("urn:plan-app", MATRIX, matrixLiteral(0)),
  );
  addReifier(
    "urn:m1",
    "urn:a2",
    statement("urn:plan-app", MATRIX, matrixLiteral(10)),
    "urn:m0",
  );
  // An unrelated BCF reifier must not become a spatial event.
  addReifier(
    "urn:bcf",
    "urn:a2",
    statement(
      "urn:topic",
      "https://w3id.org/bcfOWL#hasTopicStatus",
      namedNode("urn:open"),
    ),
  );

  const scene: SpatialScene = {
    entities: new Map(
      ["urn:asset", "urn:plan", "urn:child", "urn:always"].map((id) => [
        id,
        { id, types: [`${SPOT}EntitySpace`] },
      ]),
    ),
    placements: new Map([
      [
        "urn:plan-app",
        {
          id: "urn:plan-app",
          entityId: "urn:plan",
          parentEntityId: "urn:asset",
          localMatrix: matrix(10),
        },
      ],
      [
        "urn:child-app",
        {
          id: "urn:child-app",
          entityId: "urn:child",
          parentEntityId: "urn:plan",
          localMatrix: matrix(2),
        },
      ],
    ]),
    entityPlacementIds: new Map([
      ["urn:plan", "urn:plan-app"],
      ["urn:child", "urn:child-app"],
    ]),
    entityPlacementIdsByEntityId: new Map([
      ["urn:plan", ["urn:plan-app"]],
      ["urn:child", ["urn:child-app"]],
    ]),
    childrenByEntityId: new Map([
      ["urn:asset", ["urn:plan"]],
      ["urn:plan", ["urn:child"]],
    ]),
    rootEntityIds: ["urn:asset", "urn:always"],
    version: 1,
  };
  return { store: new Store(quads), scene };
}

test("reads discrete spatial activities and ignores BCF reifiers", () => {
  const { store } = fixture();
  const history = readSpatialHistory(store);
  assert.equal(history.activities.length, 3);
  assert.deepEqual(
    history.activities.map(({ changes }) => changes.map(({ type }) => type)),
    [
      ["space-registered"],
      ["space-registered", "placement-created"],
      ["placement-updated"],
    ],
  );
  assert.deepEqual(history.warnings, []);
});

test("rebuilds visibility and descendant matrices at each event", () => {
  const { store, scene } = fixture();
  const history = readSpatialHistory(store);

  const before = applySpatialHistoryState(
    scene,
    spatialStateAt(store, history, -1),
  );
  assert.deepEqual([...before.entities.keys()], ["urn:child", "urn:always"]);
  assert.equal(before.placements.size, 0);

  const initial = applySpatialHistoryState(
    scene,
    spatialStateAt(store, history, 1),
  );
  assert.equal(initial.placements.get("urn:plan-app")?.worldMatrix?.[12], 0);
  assert.equal(initial.placements.get("urn:child-app")?.worldMatrix?.[12], 2);

  const corrected = applySpatialHistoryState(
    scene,
    spatialStateAt(store, history, 2),
  );
  assert.equal(corrected.placements.get("urn:plan-app")?.worldMatrix?.[12], 10);
  assert.equal(
    corrected.placements.get("urn:child-app")?.worldMatrix?.[12],
    12,
  );
  assert.deepEqual(spatialStateAt(store, history, 99).affectedResourceIds, [
    "urn:plan-app",
  ]);
});
