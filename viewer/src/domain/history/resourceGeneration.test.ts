import assert from "node:assert/strict";
import test from "node:test";
import type { Quad } from "@rdfjs/types";
import { DataFactory } from "rdf-data-factory";

import type { QuadStore, RdfTerm } from "@spot-demonstrator/spatial-core";

import { readSpatialHistory, spatialStateAt, storeAtStep } from "./index.js";

/**
 * The reified variant of the provenance chapter: generation on the resource.
 * A plan is registered at 09:00. Its appearance in the building is placed
 * later, at 09:06, by an activity of its own.
 */

const factory = new DataFactory();
const iri = (value: string) => factory.namedNode(`urn:x:${value}`);
const named = factory.namedNode.bind(factory);
const PROV = "http://www.w3.org/ns/prov#";
const SPOT = "https://w3id.org/spot#";
const SPOT_AM = "https://w3id.org/spot/am#";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const MATRIX = "https://w3id.org/gom#hasTransformationMatrix";

class Store implements QuadStore {
  constructor(readonly quads: Quad[]) {}
  get size(): number {
    return this.quads.length;
  }
  getQuads(
    s: RdfTerm | null,
    p: RdfTerm | null,
    o: RdfTerm | null,
    g: RdfTerm | null,
  ): Quad[] {
    return this.quads.filter(
      (quad) =>
        (!s || quad.subject.equals(s)) &&
        (!p || quad.predicate.equals(p)) &&
        (!o || quad.object.equals(o)) &&
        (!g || quad.graph.equals(g)),
    );
  }
}

function fixture(): Store {
  const q = (s: RdfTerm, p: string, o: RdfTerm) =>
    factory.quad(s as never, named(p), o as never) as Quad;
  const time = (value: string) =>
    factory.literal(value, named("http://www.w3.org/2001/XMLSchema#dateTime"));
  const generated = (resource: string, activity: string) =>
    q(iri(resource), `${PROV}wasGeneratedBy`, iri(activity));
  const link = factory.quad(
    iri("plan") as never,
    named(`${SPOT}hasAppearance`),
    iri("plan-in-building") as never,
  );
  return new Store([
    q(iri("register"), `${PROV}endedAtTime`, time("2025-01-01T09:00:00Z")),
    q(iri("place"), `${PROV}endedAtTime`, time("2025-01-01T09:06:00Z")),
    q(iri("plan"), RDF_TYPE, named(`${SPOT}HorizontalAreaSpace`)),
    generated("plan", "register"),
    link as Quad,
    q(iri("plan-in-building"), `${SPOT}appearsIn`, iri("building")),
    q(
      iri("plan-in-building"),
      MATRIX,
      factory.literal(
        "[1,0,0,0,0,1,0,0,0,0,1,0,2,0,0,1]",
        named("https://w3id.org/gom#columnMajorArray"),
      ),
    ),
    q(iri("plan-in-building"), `${SPOT_AM}hasAxisMapping`, iri("mapping")),
    q(iri("mapping"), `${SPOT_AM}hasAccuracy`, named(`${SPOT_AM}Exact`)),
    generated("plan-in-building", "place"),
    generated("mapping", "place"),
    q(
      iri("link"),
      "http://www.w3.org/1999/02/22-rdf-syntax-ns#reifies",
      factory.quad(
        iri("plan") as never,
        named(`${SPOT}hasAppearance`),
        iri("plan-in-building") as never,
      ) as never,
    ),
    q(iri("link"), `${PROV}wasGeneratedBy`, iri("place")),
  ]);
}

test("the generation of a resource is a registration or a placement", () => {
  const store = fixture();
  const history = readSpatialHistory(store);
  assert.deepEqual(
    history.activities.map((activity) => [
      activity.id,
      activity.changes.map((change) => `${change.type} ${change.resourceId}`),
    ]),
    [
      ["urn:x:register", ["space-registered urn:x:plan"]],
      ["urn:x:place", ["placement-created urn:x:plan-in-building"]],
    ],
  );
  assert.ok(
    spatialStateAt(store, history, 0).visibleSpaceIds.has("urn:x:plan"),
  );
  assert.equal(spatialStateAt(store, history, 0).activeMatrices.size, 0);
  assert.equal(spatialStateAt(store, history, 1).activeMatrices.size, 1);
});

test("an appearance generated after the step is not in the graph", () => {
  const store = fixture();
  const history = readSpatialHistory(store);
  const before = storeAtStep(store, history, 0);
  assert.equal(
    before.getQuads(iri("plan-in-building"), null, null, null).length,
    0,
  );
  assert.equal(before.getQuads(iri("mapping"), null, null, null).length, 0);
  assert.equal(
    before.getQuads(iri("plan"), named(`${SPOT}hasAppearance`), null, null)
      .length,
    0,
  );
  const after = storeAtStep(store, history, 1);
  assert.equal(
    after.getQuads(
      iri("plan-in-building"),
      named(`${SPOT}appearsIn`),
      null,
      null,
    ).length,
    1,
  );
});
