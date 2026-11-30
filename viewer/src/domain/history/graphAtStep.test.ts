import assert from "node:assert/strict";
import test from "node:test";
import { DataFactory } from "rdf-data-factory";
import type { Quad } from "@rdfjs/types";

import type { QuadStore, RdfTerm } from "@spot-demonstrator/spatial-core";

import { readSpatialHistory, storeAtStep } from "./index.js";

const factory = new DataFactory();
const namedNode = factory.namedNode.bind(factory);
const literal = factory.literal.bind(factory);
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const PROV = "http://www.w3.org/ns/prov#";
const GOM = "https://w3id.org/gom#";
const SPOT = "https://w3id.org/spot#";
const EX = "http://example.org/";
const XSD_DATE_TIME = "http://www.w3.org/2001/XMLSchema#dateTime";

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

const triple = (s: string, p: string, o: Quad["object"]): Quad =>
  factory.quad(namedNode(s), namedNode(p), o);

function reifier(
  id: string,
  statement: Quad,
  links: Record<string, string>,
): Quad[] {
  return [
    factory.quad(
      namedNode(id),
      namedNode(`${RDF}reifies`),
      factory.quad(
        statement.subject,
        statement.predicate,
        statement.object,
      ) as never,
    ),
    ...Object.entries(links).map(([predicate, activity]) =>
      triple(id, `${PROV}${predicate}`, namedNode(activity)),
    ),
  ];
}

/**
 * The shape the Blender add-on writes when span 2 moves from SPOT-AM to
 * SPOT-SG: the link to the SPOT-AM appearance is retracted and invalidated,
 * the link to the SPOT-SG appearance and its matrix are asserted and
 * generated, and a later activity corrects the matrix.
 */
function fixture(): Store {
  const span = `${EX}Span_2`;
  const amAppearance = `${EX}AssetAP_0_Span_2_in_Bridge`;
  const sgAppearance = `${EX}SGAP_Span_2_in_Bridge`;
  const oldLink = triple(span, `${SPOT}hasAppearance`, namedNode(amAppearance));
  const newLink = triple(span, `${SPOT}hasAppearance`, namedNode(sgAppearance));
  const matrix = (x: number) =>
    literal(
      `[1,0,0,0,0,1,0,0,0,0,1,0,${x},0,0,1]`,
      namedNode(`${GOM}columnMajorArray`),
    );
  const firstMatrix = triple(
    sgAppearance,
    `${GOM}hasTransformationMatrix`,
    matrix(5),
  );
  const secondMatrix = triple(
    sgAppearance,
    `${GOM}hasTransformationMatrix`,
    matrix(6),
  );
  const activity = (id: string, time: string): Quad[] => [
    triple(id, `${RDF}type`, namedNode(`${PROV}Activity`)),
    triple(id, `${PROV}wasAssociatedWith`, namedNode(`${EX}agent`)),
    triple(id, `${PROV}endedAtTime`, literal(time, namedNode(XSD_DATE_TIME))),
  ];
  return new Store([
    // The current state: SPOT-SG link and the corrected matrix.
    newLink,
    secondMatrix,
    triple(sgAppearance, `${SPOT}appearsIn`, namedNode(`${EX}Bridge`)),
    // The SPOT-AM appearance stays in the graph, unlinked.
    triple(amAppearance, `${SPOT}appearsIn`, namedNode(`${EX}Bridge`)),
    ...activity(`${EX}place`, "2026-10-11T18:00:00Z"),
    ...activity(`${EX}correct`, "2026-10-11T18:30:00Z"),
    ...reifier(`${EX}old-link`, oldLink, { wasInvalidatedBy: `${EX}place` }),
    ...reifier(`${EX}new-link`, newLink, {
      wasGeneratedBy: `${EX}place`,
      wasRevisionOf: `${EX}old-link`,
    }),
    ...reifier(`${EX}first-matrix`, firstMatrix, {
      wasGeneratedBy: `${EX}place`,
      wasInvalidatedBy: `${EX}correct`,
    }),
    ...reifier(`${EX}second-matrix`, secondMatrix, {
      wasGeneratedBy: `${EX}correct`,
      wasRevisionOf: `${EX}first-matrix`,
    }),
  ]);
}

function objects(
  store: QuadStore,
  subject: string,
  predicate: string,
): string[] {
  return store
    .getQuads(namedNode(subject), namedNode(predicate), null, null)
    .map((quad) => quad.object.value)
    .sort();
}

test("rebuilds the graph at each step from its reifiers", () => {
  const store = fixture();
  const history = readSpatialHistory(store);
  assert.deepEqual(
    history.activities.map((activity) => activity.id),
    [`${EX}place`, `${EX}correct`],
  );
  const span = `${EX}Span_2`;
  const sg = `${EX}SGAP_Span_2_in_Bridge`;
  const appearances = (cursor: number) =>
    objects(storeAtStep(store, history, cursor), span, `${SPOT}hasAppearance`);
  const matrices = (cursor: number) =>
    objects(
      storeAtStep(store, history, cursor),
      sg,
      `${GOM}hasTransformationMatrix`,
    );

  // Before the transition the span is linked to its SPOT-AM appearance only.
  assert.deepEqual(appearances(-1), [`${EX}AssetAP_0_Span_2_in_Bridge`]);
  assert.deepEqual(matrices(-1), []);
  // After it, to the SPOT-SG appearance with its first matrix.
  assert.deepEqual(appearances(0), [sg]);
  assert.deepEqual(matrices(0), ["[1,0,0,0,0,1,0,0,0,0,1,0,5,0,0,1]"]);
  // The correction replaces the matrix; the last step is the current graph.
  assert.deepEqual(matrices(1), ["[1,0,0,0,0,1,0,0,0,0,1,0,6,0,0,1]"]);
  assert.equal(storeAtStep(store, history, 1).size, store.size);
});

test("a pattern on the restored triple finds it", () => {
  const store = fixture();
  const history = readSpatialHistory(store);
  const before = storeAtStep(store, history, -1);
  const links = before.getQuads(
    null,
    namedNode(`${SPOT}hasAppearance`),
    namedNode(`${EX}AssetAP_0_Span_2_in_Bridge`),
    null,
  );
  assert.equal(links.length, 1);
  assert.equal(links[0]?.subject.value, `${EX}Span_2`);
});
