/**
 * Validates the projects in `data/`.
 *
 * Usage: tsx scripts/validate-dataset.ts
 *
 * For each project, the script loads the graph as the gateway does
 * (`project.json`, then the mutation log). Then it does these checks:
 *
 * 1. The graph conforms to the SHACL shapes of `vendor/bcf-shapes`.
 * 2. The queries in `semantic/queries/bcf-api/` and
 *    `semantic/queries/history/` run on the graph. The BCF queries must find
 *    rows in a project that has a BCF project. The timeline must find rows.
 * 3. The script counts the asset references of the graph that have no file.
 *    It does not fail for them, because the NBW graph refers to files that
 *    are not in this repository.
 */
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import rdfDataModel from "@rdfjs/data-model";
import rdfDataset from "@rdfjs/dataset";
import { Store } from "oxigraph";
import { Validator } from "shacl-engine";
import { targetResolvers, validations } from "shacl-engine/sparql.js";

import {
  listProjectFolders,
  openDataset,
  projectFolder,
  type LoadedDataset,
} from "../server/gateway/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA_ROOT = path.join(ROOT, "data");
const ONTOLOGY = path.join(ROOT, "vendor/bcfOWL/ontology/bcfOWL.ttl");
const SHAPES = path.join(ROOT, "vendor/bcf-shapes/shapes/bcf-shapes.ttl");
const BASE_IRI = "http://localhost:4000/";

const BCF = "https://w3id.org/bcfOWL#";
const DCTERMS_IDENTIFIER = "http://purl.org/dc/terms/identifier";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const DCAT = "http://www.w3.org/ns/dcat#";

/**
 * PROV-O is not loaded during offline validation. The `sh:class prov:Agent`
 * checks need these subclass axioms to accept a person or a software agent.
 */
const PROV_AGENT_AXIOMS = `
  @prefix prov: <http://www.w3.org/ns/prov#> .
  @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
  prov:Person rdfs:subClassOf prov:Agent .
  prov:Organization rdfs:subClassOf prov:Agent .
  prov:SoftwareAgent rdfs:subClassOf prov:Agent .
`;

async function loadShapes() {
  const store = new Store();
  store.load(await readFile(ONTOLOGY, "utf8"), { format: "text/turtle" });
  store.load(await readFile(SHAPES, "utf8"), { format: "text/turtle" });
  store.load(PROV_AGENT_AXIOMS, { format: "text/turtle" });
  return rdfDataset.dataset(store.match());
}

function createValidator(shapes: ReturnType<typeof rdfDataset.dataset>) {
  const factory = Object.create(rdfDataModel) as typeof rdfDataModel & {
    dataset: typeof rdfDataset.dataset;
  };
  factory.dataset = ((...args: Parameters<typeof rdfDataset.dataset>) =>
    rdfDataset.dataset(...args)) as typeof rdfDataset.dataset;
  return new Validator(shapes, { factory, targetResolvers, validations });
}

/** The data and the ontology, because `sh:class` checks need the classes. */
async function dataWithOntology(dataset: LoadedDataset) {
  const store = new Store(dataset.store.match());
  store.load(await readFile(ONTOLOGY, "utf8"), { format: "text/turtle" });
  return rdfDataset.dataset(store.match());
}

async function validateShapes(
  dataset: LoadedDataset,
  validator: ReturnType<typeof createValidator>,
): Promise<void> {
  const report = await validator.validate({
    dataset: await dataWithOntology(dataset),
  });
  if (report.conforms) {
    console.log(`  SHACL (bcf-shapes): conforms`);
    return;
  }
  const details = report.results.slice(0, 20).map((result) => {
    const focus = result.focusNode?.term?.value ?? "unknown focus node";
    const messages = (result.message ?? [])
      .map((term) => term.value)
      .join("; ");
    return `- ${focus}: ${messages || result.constraintComponent?.value}`;
  });
  throw new Error(
    `${dataset.datasetId}: SHACL validation failed with ${report.results.length} result(s):\n${details.join("\n")}`,
  );
}

/** The first object of a subject and a predicate. */
function firstObject(store: Store, subject: unknown, predicate: string) {
  for (const quad of store.match(
    subject as never,
    rdfDataModel.namedNode(predicate) as never,
  )) {
    return quad.object.value;
  }
  return undefined;
}

function firstOfType(store: Store, type: string) {
  for (const quad of store.match(
    null,
    rdfDataModel.namedNode(RDF_TYPE) as never,
    rdfDataModel.namedNode(type) as never,
  )) {
    return quad.subject;
  }
  return undefined;
}

/** The identifiers of a BCF project, a Topic, and a Viewpoint, if any. */
function bcfIdentifiers(store: Store) {
  const project = firstOfType(store, `${BCF}Project`);
  if (!project) return undefined;
  const topic = firstOfType(store, `${BCF}Topic`);
  const viewpoint = firstOfType(store, `${BCF}Viewpoint`);
  return {
    projectId: firstObject(store, project, DCTERMS_IDENTIFIER) ?? "",
    topicIri: topic?.value ?? "",
    topicGuid: topic
      ? (firstObject(store, topic, DCTERMS_IDENTIFIER) ?? "")
      : "",
    viewpointGuid: viewpoint
      ? (firstObject(store, viewpoint, DCTERMS_IDENTIFIER) ?? "")
      : "",
  };
}

async function queryFiles(folder: string): Promise<string[]> {
  const directory = path.join(ROOT, "semantic/queries", folder);
  return (await readdir(directory))
    .filter((name) => name.endsWith(".sparql"))
    .sort()
    .map((name) => path.join(directory, name));
}

type Identifiers = NonNullable<ReturnType<typeof bcfIdentifiers>>;

/** Fills the placeholders, and removes the SERVICE block of the satellite. */
function prepareQuery(source: string, ids: Identifiers | undefined): string {
  const values = ids ?? {
    projectId: "",
    topicIri: "urn:none",
    topicGuid: "",
    viewpointGuid: "",
  };
  const query = source
    .replaceAll("@project-id@", values.projectId)
    .replaceAll("@topic-guid@", values.topicGuid)
    .replaceAll("@viewpoint-guid@", values.viewpointGuid)
    .replaceAll("@topic-iri@", values.topicIri)
    .replace(
      "# @scope@",
      `VALUES (?requestedProjectId ?requestedTopicGuid) { ("${values.projectId}" "${values.topicGuid}") }`,
    );
  if (!query.includes("# @satellite-service-start@")) return query;
  // Offline validation runs without a satellite.
  return query.replace(
    /^[ \t]*# @satellite-service-start@[\s\S]*?^[ \t]*# @satellite-service-end@\n?/mu,
    "    FILTER(false)\n",
  );
}

/** The number of rows, quads, or `true` answers of a query. */
function countResults(query: string, store: Store): number {
  const result = store.query(query) as unknown;
  if (typeof result === "boolean") return result ? 1 : 0;
  return (result as unknown[]).length;
}

async function validateQueries(dataset: LoadedDataset): Promise<void> {
  const ids = bcfIdentifiers(dataset.store);
  const groups: Array<[string, (name: string) => boolean]> = [
    ["bcf-api", () => ids !== undefined],
    ["history", (name) => name === "timeline.sparql"],
  ];
  for (const [folder, mustFindRows] of groups) {
    for (const file of await queryFiles(folder)) {
      const name = path.basename(file);
      const query = prepareQuery(await readFile(file, "utf8"), ids);
      const rows = countResults(query, dataset.store);
      if (rows === 0 && mustFindRows(name)) {
        throw new Error(
          `${dataset.datasetId}: ${folder}/${name} found no rows`,
        );
      }
      console.log(`  ${folder}/${name}: ${rows} result(s)`);
    }
  }
}

/** The asset paths of the graph, for example `/assets/images/picture-1.jpg`. */
function assetReferences(store: Store): Set<string> {
  const references = new Set<string>();
  for (const predicate of ["downloadURL", "accessURL"]) {
    for (const quad of store.match(
      null,
      rdfDataModel.namedNode(`${DCAT}${predicate}`) as never,
    )) {
      const url = new URL(quad.object.value, BASE_IRI);
      if (url.pathname.startsWith("/assets/")) {
        references.add(decodeURIComponent(url.pathname));
      }
    }
  }
  return references;
}

function hasFile(dataset: LoadedDataset, reference: string): boolean {
  const mount = dataset.assets
    .filter((candidate) => reference.startsWith(candidate.mountPath))
    .sort((a, b) => b.mountPath.length - a.mountPath.length)[0];
  if (!mount) return false;
  return existsSync(
    path.join(mount.root, reference.slice(mount.mountPath.length)),
  );
}

function reportAssets(dataset: LoadedDataset): void {
  const references = [...assetReferences(dataset.store)];
  const missing = references.filter(
    (reference) => !hasFile(dataset, reference),
  );
  console.log(
    `  assets: ${references.length - missing.length} of ${references.length} files are in the repository`,
  );
}

async function main(): Promise<void> {
  const validator = createValidator(await loadShapes());
  const projects = await listProjectFolders(DATA_ROOT);
  if (projects.length === 0) throw new Error(`No project in ${DATA_ROOT}`);
  for (const { project } of projects) {
    const dataset = await openDataset(
      await projectFolder(DATA_ROOT, project),
      BASE_IRI,
    );
    console.log(`${project}: ${dataset.store.size} quads`);
    await validateShapes(dataset, validator);
    await validateQueries(dataset);
    reportAssets(dataset);
  }
  console.log(`Validated ${projects.length} projects.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
