import { fileURLToPath } from "node:url";

import { Store } from "oxigraph";

import { readFile } from "node:fs/promises";

import { createShapesGraph, type ShapesGraph } from "./validate.js";

const repoRoot = new URL("../../../../", import.meta.url);

export const EX = "https://example.org/domhof/bcf#";
export const PROJECT = `${EX}project-1`;
export const TOPIC = `${EX}topic-1`;
export const STATUS_OPEN = `${EX}status-open`;
export const STATUS_CLOSED = `${EX}status-closed`;
export const STATUS_FOREIGN = `${EX}status-foreign`;
export const ANNA = `${EX}anna`;
export const ASSET_SPACE = "https://example.org/scene#assetspace-1";

/**
 * A minimal conforming project: everything the bcfOWL shapes demand of a
 * Project, its ExtensionSchema, and one Topic that a Comment can attach to.
 *
 * The foreign status is deliberately outside the project's status scheme so a
 * test can prove the SHACL-SPARQL membership check actually runs.
 */
const BASE_GRAPH = `
@prefix bcfOWL: <https://w3id.org/bcfOWL#> .
@prefix dcterms: <http://purl.org/dc/terms/> .
@prefix prov: <http://www.w3.org/ns/prov#> .
@prefix skos: <http://www.w3.org/2004/02/skos/core#> .
@prefix spot: <https://w3id.org/spot#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
@prefix ex: <${EX}> .
@prefix scene: <https://example.org/scene#> .

scene:assetspace-1 a spot:AssetSpace .

ex:project-1 a bcfOWL:Project ;
    dcterms:identifier "project-1" ;
    dcterms:title "Test project" ;
    bcfOWL:referenceSpace scene:assetspace-1 ;
    bcfOWL:hasExtensionSchema ex:extensions-1 .

ex:extensions-1 a bcfOWL:ExtensionSchema ;
    bcfOWL:hasStatusScheme ex:status-scheme ;
    bcfOWL:hasTypeScheme ex:type-scheme ;
    bcfOWL:hasUser ex:anna .

ex:anna a prov:Person .

ex:status-scheme a skos:ConceptScheme .
ex:type-scheme a skos:ConceptScheme .
ex:other-scheme a skos:ConceptScheme .

ex:status-open a bcfOWL:TopicStatus ;
    skos:inScheme ex:status-scheme ;
    skos:prefLabel "Open"@en .

ex:status-closed a bcfOWL:TopicStatus ;
    skos:inScheme ex:status-scheme ;
    skos:prefLabel "Closed"@en .

ex:status-foreign a bcfOWL:TopicStatus ;
    skos:inScheme ex:other-scheme ;
    skos:prefLabel "Foreign"@en .

ex:type-defect a bcfOWL:TopicType ;
    skos:inScheme ex:type-scheme .

ex:topic-1 a bcfOWL:Topic ;
    dcterms:identifier "topic-1" ;
    dcterms:title "Existing topic" ;
    dcterms:creator ex:anna ;
    dcterms:created "2026-01-01T00:00:00Z"^^xsd:dateTime ;
    bcfOWL:hasProject ex:project-1 .
`;

export function createFixtureStore(): Store {
  const store = new Store();
  store.load(BASE_GRAPH, { format: "text/turtle" });
  return store;
}

let cachedShapes: ShapesGraph | undefined;

export async function fixtureShapes(): Promise<ShapesGraph> {
  cachedShapes ??= createShapesGraph({
    shapes: await readFile(
      new URL("vendor/bcf-shapes/shapes/bcf-shapes.ttl", repoRoot),
      "utf8",
    ),
    ontology: await readFile(
      new URL("vendor/bcfOWL/ontology/bcfOWL.ttl", repoRoot),
      "utf8",
    ),
  });
  return cachedShapes;
}

/** Deterministic IRI minting, so assertions can name generated nodes. */
export function counterMinter(prefix = `${EX}gen-`): (hint: string) => string {
  let counter = 0;
  return (hint: string) => `${prefix}${hint}-${++counter}`;
}

export const FIXED_NOW = (): Date => new Date("2026-08-03T12:00:00.000Z");
