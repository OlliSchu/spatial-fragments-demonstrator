import assert from "node:assert/strict";
import test from "node:test";

import { buildSpatialDataset } from "./buildDataset.js";
import { parseSnapshot } from "./rdfDataset.js";

const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const SPOT = "https://w3id.org/spot#";
const GOM = "https://w3id.org/gom#";
const DCAT = "http://www.w3.org/ns/dcat#";
const IFC_MEDIA_TYPE = "application/x-step";

const iri = (value: string) => `<${value}>`;
const triple = (subject: string, predicate: string, object: string) =>
  `${iri(subject)} ${iri(predicate)} ${object} .`;
const type = (subject: string, value: string) =>
  triple(subject, RDF_TYPE, iri(value));
const literal = (value: string) => JSON.stringify(value);
const translation = (x: number, y: number, z: number) =>
  `[1,0,0,0,0,1,0,0,0,0,1,0,${x},${y},${z},1]`;

function appearance(
  space: string,
  appearanceId: string,
  appearanceType: string,
  parent: string,
  matrix: string,
): string[] {
  return [
    triple(space, `${SPOT}hasAppearance`, iri(appearanceId)),
    type(appearanceId, `${SPOT}${appearanceType}`),
    triple(appearanceId, `${SPOT}appearsIn`, iri(parent)),
    triple(appearanceId, `${GOM}hasTransformationMatrix`, literal(matrix)),
  ];
}

function distribution(holder: string, url: string, mediaType: string) {
  const id = `${holder}-distribution`;
  return [
    triple(holder, `${DCAT}distribution`, iri(id)),
    triple(id, `${DCAT}accessURL`, iri(url)),
    triple(id, `${DCAT}downloadURL`, iri(url)),
    triple(id, `${DCAT}mediaType`, literal(mediaType)),
  ];
}

test("finds the IFC file of a space that appears in an IFC Document Space", () => {
  // The shape the Blender add-on exports: the file is a Document Space, and
  // the box of the model appears in it. The box sits 5 m along X in the
  // file, so the file's frame is 5 m back along X in the box.
  const dataset = buildSpatialDataset(
    parseSnapshot(
      [
        type("urn:asset", `${SPOT}AssetSpace`),
        type("urn:box", `${SPOT}VolumeSpace`),
        type("urn:file", `${SPOT}DocumentSpace`),
        ...appearance(
          "urn:box",
          "urn:box-in-asset",
          "AssetAppearance",
          "urn:asset",
          translation(10, 0, 0),
        ),
        ...appearance(
          "urn:box",
          "urn:box-in-file",
          "DocumentAppearance",
          "urn:file",
          translation(5, 0, 0),
        ),
        ...distribution("urn:file", "http://x.test/model.ifc", IFC_MEDIA_TYPE),
      ].join("\n"),
    ),
  );

  const file = dataset.modelFiles.get("urn:box");
  assert.equal(file?.url, "http://x.test/model.ifc");
  // `+ 0` turns the -0 of the inverse into 0, which `deepEqual` tells apart.
  assert.deepEqual(
    file?.modelToSpace.slice(12, 15).map((value) => value + 0),
    [-5, 0, 0],
  );
  assert.equal(dataset.roles.get("urn:box"), "model");
});

test("ignores a space that appears in a plan sheet", () => {
  const dataset = buildSpatialDataset(
    parseSnapshot(
      [
        type("urn:asset", `${SPOT}AssetSpace`),
        type("urn:room", `${SPOT}VolumeSpace`),
        type("urn:sheet", `${SPOT}DocumentSpace`),
        ...appearance(
          "urn:room",
          "urn:room-in-sheet",
          "DocumentAppearance",
          "urn:sheet",
          translation(0, 0, 0),
        ),
        ...distribution("urn:sheet", "http://x.test/plan.png", "image/png"),
      ].join("\n"),
    ),
  );

  assert.equal(dataset.modelFiles.has("urn:room"), false);
  assert.notEqual(dataset.roles.get("urn:room"), "model");
});

test("finds the IFC file of a space that represents a model dataset", () => {
  const dataset = buildSpatialDataset(
    parseSnapshot(
      [
        type("urn:asset", `${SPOT}AssetSpace`),
        type("urn:box", `${SPOT}VolumeSpace`),
        triple("urn:box", `${SPOT}represents`, iri("urn:model")),
        ...distribution("urn:model", "http://x.test/model.ifc", IFC_MEDIA_TYPE),
      ].join("\n"),
    ),
  );

  const file = dataset.modelFiles.get("urn:box");
  assert.equal(file?.url, "http://x.test/model.ifc");
  assert.deepEqual(
    file?.modelToSpace,
    [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
  );
});
