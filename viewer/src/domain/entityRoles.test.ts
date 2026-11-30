import assert from "node:assert/strict";
import test from "node:test";

import {
  buildEntityRoles,
  ROLE_APPEARANCE,
  type EntityRole,
} from "./entityRoles.js";
import { parseSnapshot } from "./rdfDataset.js";

const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const RDFS_LABEL = "http://www.w3.org/2000/01/rdf-schema#label";
const SPOT = "https://w3id.org/spot#";
const BOT = "https://w3id.org/bot#";
const SOSA = "http://www.w3.org/ns/sosa/";
const DCAT = "http://www.w3.org/ns/dcat#";
const DOT = "https://w3id.org/dot#";
const BCF = "https://w3id.org/bcfOWL#";
const PROV = "http://www.w3.org/ns/prov#";
const IFC_MEDIA_TYPE = "application/x-step";

const iri = (value: string) => `<${value}>`;
const triple = (subject: string, predicate: string, object: string) =>
  `${iri(subject)} ${iri(predicate)} ${object} .`;
const type = (subject: string, value: string) =>
  triple(subject, RDF_TYPE, iri(value));
const label = (subject: string, value: string) =>
  triple(subject, RDFS_LABEL, JSON.stringify(value));
const represents = (space: string, referent: string) =>
  triple(space, `${SPOT}represents`, iri(referent));

const roles = (lines: string[]) =>
  buildEntityRoles(parseSnapshot(lines.join("\n")).quads);

test("classifies an Entity Space by what its referent is", () => {
  const result = roles([
    type("urn:space-site", `${SPOT}VolumeSpace`),
    represents("urn:space-site", "urn:site"),
    type("urn:site", `${BOT}Site`),
    type("urn:space-building", `${SPOT}VolumeSpace`),
    represents("urn:space-building", "urn:building"),
    type("urn:building", `${BOT}Building`),
    type("urn:space-storey", `${SPOT}VolumeSpace`),
    represents("urn:space-storey", "urn:storey"),
    type("urn:storey", `${BOT}Storey`),
    type("urn:space-room", `${SPOT}VolumeSpace`),
    represents("urn:space-room", "urn:room"),
    type("urn:room", `${BOT}Space`),
  ]);
  assert.equal(result.get("urn:space-site"), "site");
  assert.equal(result.get("urn:space-building"), "building");
  assert.equal(result.get("urn:space-storey"), "storey");
  assert.equal(result.get("urn:space-room"), "space");
});

test("classifies a plan sheet by its own SPOT shape, not its referent", () => {
  const result = roles([
    type("urn:space-floorplan", `${SPOT}HorizontalAreaSpace`),
    represents("urn:space-floorplan", "urn:storey"),
    type("urn:storey", `${BOT}Storey`),
    type("urn:space-section", `${SPOT}VerticalAreaSpace`),
    represents("urn:space-section", "urn:room"),
    type("urn:room", `${BOT}Space`),
  ]);
  assert.equal(result.get("urn:space-floorplan"), "floorplan");
  assert.equal(result.get("urn:space-section"), "section");
});

test("classifies a captured observation as an observation", () => {
  const result = roles([
    type("urn:pose", `${SPOT}PointSpace`),
    represents("urn:pose", "urn:capture"),
    type("urn:capture", `${SOSA}Observation`),
    type("urn:capture", `${PROV}Activity`),
  ]);
  assert.equal(result.get("urn:pose"), "observation");
});

test("treats a viewpoint camera as an observation even without a SOSA class", () => {
  const result = roles([
    type("urn:pose", `${SPOT}PointSpace`),
    represents("urn:pose", "urn:camera"),
    triple("urn:viewpoint", `${BCF}hasPerspectiveCamera`, iri("urn:camera")),
  ]);
  assert.equal(result.get("urn:pose"), "observation");
});

test("classifies a referenced dataset as a document", () => {
  const result = roles([
    type("urn:plan-space", `${SPOT}AssetSpace`),
    represents("urn:plan-space", "urn:floorplan"),
    type("urn:floorplan", `${DCAT}Dataset`),
  ]);
  assert.equal(result.get("urn:plan-space"), "document");
});

test("marks damage by the asserted dot:Damage class", () => {
  const result = roles([
    type("urn:space-damage", `${SPOT}PointSpace`),
    represents("urn:space-damage", "urn:damage-1"),
    type("urn:damage-1", `${DOT}Damage`),
  ]);
  assert.equal(result.get("urn:space-damage"), "damage");
});

test("does not read damage from a label", () => {
  // Damage is asserted as a `dot:Damage` or it is not damage. A room merely
  // named after one stays a room.
  const result = roles([
    type("urn:space-room", `${SPOT}VolumeSpace`),
    represents("urn:space-room", "urn:room"),
    type("urn:room", `${BOT}Space`),
    label("urn:room", "Damage-1"),
  ]);
  assert.equal(result.get("urn:space-room"), "space");
});

test("prefers an asserted class over a label that mentions damage", () => {
  const result = roles([
    type("urn:pose", `${SPOT}PointSpace`),
    represents("urn:pose", "urn:capture"),
    type("urn:capture", `${SOSA}Observation`),
    label("urn:capture", "Picture of damage"),
  ]);
  assert.equal(result.get("urn:pose"), "observation");
});

test("classifies a space as a model by the media its dataset distributes", () => {
  // A model and a picture are both a `dcat:Dataset`. Only the distributed
  // media type tells them apart.
  const result = roles([
    type("urn:space-model", `${SPOT}VolumeSpace`),
    represents("urn:space-model", "urn:model"),
    type("urn:model", `${DCAT}Dataset`),
    triple("urn:model", `${DCAT}distribution`, iri("urn:model-dist")),
    triple(
      "urn:model-dist",
      `${DCAT}mediaType`,
      JSON.stringify(IFC_MEDIA_TYPE),
    ),
    type("urn:space-picture", `${SPOT}PointSpace`),
    represents("urn:space-picture", "urn:picture"),
    type("urn:picture", `${DCAT}Dataset`),
    triple("urn:picture", `${DCAT}distribution`, iri("urn:picture-dist")),
    triple(
      "urn:picture-dist",
      `${DCAT}mediaType`,
      JSON.stringify("image/jpeg"),
    ),
  ]);
  assert.equal(result.get("urn:space-model"), "model");
  assert.equal(result.get("urn:space-picture"), "document");
});

test("classifies a plan sheet without a referent by its SPOT shape", () => {
  const result = roles([
    type("urn:survey-plan", `${SPOT}HorizontalAreaSpace`),
    type("urn:detail", `${SPOT}VerticalAreaSpace`),
  ]);
  assert.equal(result.get("urn:survey-plan"), "floorplan");
  assert.equal(result.get("urn:detail"), "section");
});

test("leaves a space without a referent unclassified", () => {
  const result = roles([type("urn:bare", `${SPOT}VolumeSpace`)]);
  assert.equal(result.has("urn:bare"), false);
});

test("gives each accent role a colour of its own", () => {
  // An unclassified space is drawn as a plain space on purpose, so those two
  // share a colour. Every accent has to stay distinguishable from the rest.
  const accents: EntityRole[] = [
    "site",
    "building",
    "storey",
    "floorplan",
    "section",
    "element",
    "observation",
    "document",
    "model",
    "damage",
  ];
  const colors = accents.map((role) => ROLE_APPEARANCE[role].color);
  assert.equal(new Set(colors).size, accents.length);
  assert.equal(ROLE_APPEARANCE.unclassified.color, ROLE_APPEARANCE.space.color);
});
