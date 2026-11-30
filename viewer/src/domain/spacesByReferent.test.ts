import assert from "node:assert/strict";
import test from "node:test";

import { buildSpatialDataset } from "./buildDataset.js";
import { parseSnapshot } from "./rdfDataset.js";

const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const SPOT = "https://w3id.org/spot#";

const iri = (value: string) => `<${value}>`;
const triple = (subject: string, predicate: string, object: string) =>
  `${iri(subject)} ${iri(predicate)} ${object} .`;
const type = (subject: string, value: string) =>
  triple(subject, RDF_TYPE, iri(value));
const represents = (space: string, referent: string) =>
  triple(space, `${SPOT}represents`, iri(referent));

test("spacesByReferent groups spaces that represent the same referent, without folding them", () => {
  const lines = [
    type("urn:asset", `${SPOT}AssetSpace`),
    type("urn:room-1", `${SPOT}VolumeSpace`),
    type("urn:room-2", `${SPOT}VolumeSpace`),
    type("urn:kitchen", `${SPOT}VolumeSpace`),
    represents("urn:room-1", "urn:ref-flur"),
    represents("urn:room-2", "urn:ref-flur"),
    represents("urn:kitchen", "urn:ref-kitchen"),
  ];

  const dataset = buildSpatialDataset(parseSnapshot(lines.join("\n")));

  assert.deepEqual(
    [...(dataset.spacesByReferent.get("urn:ref-flur") ?? [])].sort(),
    ["urn:room-1", "urn:room-2"],
  );
  assert.deepEqual(dataset.spacesByReferent.get("urn:ref-kitchen"), [
    "urn:kitchen",
  ]);
});

test("a referent with only one space still gets an index entry", () => {
  const lines = [
    type("urn:asset", `${SPOT}AssetSpace`),
    type("urn:room", `${SPOT}VolumeSpace`),
    represents("urn:room", "urn:ref-room"),
  ];

  const dataset = buildSpatialDataset(parseSnapshot(lines.join("\n")));

  assert.deepEqual(dataset.spacesByReferent.get("urn:ref-room"), ["urn:room"]);
});
