import assert from "node:assert/strict";
import test from "node:test";
import { Store } from "oxigraph";
import { DataFactory } from "rdf-data-factory";

import { resolveViewpointPoses } from "#shared/bcf-projection/index.js";
import { normalizeScene } from "@spot-demonstrator/spatial-core";

import { createIndexedQuadStore } from "./domain/indexedQuadStore.js";
import { createOxigraphQuadStore } from "./clients/oxigraphQuadStore.js";

const BCF = "https://w3id.org/bcfOWL#";
const SPOT = "https://w3id.org/spot#";
const GOM = "https://w3id.org/gom#";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const XSD = "http://www.w3.org/2001/XMLSchema#";
const EX = "https://example.org/scale#";

/** A project with `count` camera-backed Viewpoints, all in one reference space. */
function buildGraph(count: number): string {
  const lines = [
    `<${EX}p> <${RDF_TYPE}> <${BCF}Project> .`,
    `<${EX}p> <${BCF}referenceSpace> <${EX}root> .`,
    `<${EX}root> <${RDF_TYPE}> <${SPOT}AssetSpace> .`,
  ];
  for (let index = 0; index < count; index += 1) {
    lines.push(
      `<${EX}v${index}> <${RDF_TYPE}> <${BCF}Viewpoint> .`,
      `<${EX}v${index}> <${BCF}hasProject> <${EX}p> .`,
      `<${EX}v${index}> <${BCF}hasPerspectiveCamera> <${EX}c${index}> .`,
      `<${EX}c${index}> <${BCF}hasFieldOfView> "60.0"^^<${XSD}double> .`,
      `<${EX}c${index}> <${BCF}hasAspectRatio> "1.7"^^<${XSD}double> .`,
      `<${EX}s${index}> <${RDF_TYPE}> <${SPOT}PointSpace> .`,
      `<${EX}s${index}> <${SPOT}represents> <${EX}c${index}> .`,
      `<${EX}s${index}> <${SPOT}hasAppearance> <${EX}a${index}> .`,
      `<${EX}a${index}> <${RDF_TYPE}> <${SPOT}EntityAppearance> .`,
      `<${EX}a${index}> <${SPOT}appearsIn> <${EX}root> .`,
      `<${EX}a${index}> <${GOM}hasTransformationMatrix> ` +
        `"[1,0,0,0,0,1,0,0,0,0,1,0,${index},0,0,1]"^^<${GOM}columnMajorArray> .`,
    );
  }
  return lines.join("\n");
}

function measure(count: number): { ms: number; resolved: number } {
  const store = new Store();
  store.load(buildGraph(count), { format: "application/n-quads" });
  const indexed = createIndexedQuadStore(createOxigraphQuadStore(store));

  const started = performance.now();
  const scene = normalizeScene(indexed);
  const { resolved, failed } = resolveViewpointPoses({ store: indexed, scene });
  const ms = performance.now() - started;

  assert.equal(failed.size, 0, `unexpected failures: ${[...failed.values()]}`);
  return { ms, resolved: resolved.size };
}

test("projection cost stays roughly linear in the number of viewpoints", () => {
  // This guards the two properties that made a million-triple dataset possible:
  // terms are copied out of the triple store once, and no relation is scanned
  // per Viewpoint. Losing either turns this into quadratic work, which is
  // invisible on a small fixture and fatal in production.
  //
  // Warm up first so the comparison is not measuring JIT.
  measure(500);

  const small = measure(1_000);
  const large = measure(4_000);

  assert.equal(small.resolved, 1_000);
  assert.equal(large.resolved, 4_000);

  // Four times the data should cost roughly four times the work. The bound is
  // deliberately loose, because this runs on shared CI hardware; quadratic
  // growth would land near 16x and blow well past it.
  const growth = large.ms / Math.max(small.ms, 1);
  assert.ok(
    growth < 9,
    `projection cost grew ${growth.toFixed(1)}x for 4x the viewpoints ` +
      `(${small.ms.toFixed(0)} ms -> ${large.ms.toFixed(0)} ms), which suggests ` +
      `a per-viewpoint scan or a term read that crosses into the triple store`,
  );
});

test("copying preserves literals, language tags, and triple terms", () => {
  // The copy is what removes the WebAssembly boundary from the hot path, so it
  // has to be lossless. An RDF 1.2 triple term carries comment revision
  // history and must survive rather than collapse to its string form.
  const store = new Store();
  store.load(
    [
      `<${EX}s> <${EX}plain> "text" .`,
      `<${EX}s> <${EX}tagged> "Dach"@de .`,
      `<${EX}s> <${EX}typed> "1.5"^^<${XSD}double> .`,
      `<${EX}s> <${EX}named> <${EX}o> .`,
      `<${EX}assertion> <http://www.w3.org/1999/02/22-rdf-syntax-ns#reifies> ` +
        `<<( <${EX}s> <${EX}plain> "text" )>> .`,
    ].join("\n"),
    { format: "application/n-quads" },
  );
  const indexed = createIndexedQuadStore(createOxigraphQuadStore(store));

  assert.equal(indexed.size, 5);

  const all = indexed.getQuads(null, null, null, null);
  const tagged = all.find((quad) => quad.predicate.value === `${EX}tagged`);
  assert.equal(tagged?.object.value, "Dach");
  assert.equal((tagged?.object as { language?: string }).language, "de");

  const typed = all.find((quad) => quad.predicate.value === `${EX}typed`);
  assert.equal(
    (typed?.object as { datatype?: { value: string } }).datatype?.value,
    `${XSD}double`,
  );

  const reifies = all.find((quad) => quad.predicate.value.endsWith("reifies"));
  assert.equal(reifies?.object.termType, "Quad");
  const embedded = reifies?.object as unknown as {
    subject: { value: string };
    predicate: { value: string };
    object: { value: string };
  };
  assert.equal(embedded.subject.value, `${EX}s`);
  assert.equal(embedded.predicate.value, `${EX}plain`);
  assert.equal(embedded.object.value, "text");
});

test("indexed lookups answer the same quads as the source store", () => {
  const store = new Store();
  store.load(buildGraph(20), { format: "application/n-quads" });
  const source = createOxigraphQuadStore(store);
  const indexed = createIndexedQuadStore(source);

  const factory = new DataFactory();

  for (const [subject, predicate] of [
    [`${EX}v3`, `${BCF}hasPerspectiveCamera`],
    [`${EX}a7`, `${SPOT}appearsIn`],
    [`${EX}p`, `${BCF}referenceSpace`],
  ] as const) {
    const expected = source.getQuads(
      factory.namedNode(subject),
      factory.namedNode(predicate),
      null,
      null,
    );
    const actual = indexed.getQuads(
      factory.namedNode(subject),
      factory.namedNode(predicate),
      null,
      null,
    );
    assert.equal(actual.length, expected.length);
    assert.deepEqual(
      actual.map((quad) => quad.object.value),
      expected.map((quad) => quad.object.value),
    );
  }
});
