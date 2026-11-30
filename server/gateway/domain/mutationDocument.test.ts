import assert from "node:assert/strict";
import test from "node:test";

import { Store } from "oxigraph";

import { tripleTermMarker } from "#shared/mutation-commands/tripleTerm.js";
import { serializeDelta } from "#shared/mutation-commands/serialize.js";
import {
  serializeMutationBlock,
  serializePrefixHeader,
  type MutationDocumentHeader,
} from "./mutationDocument.js";
import { iri, literal } from "#shared/mutation-commands/types.js";
import type { CommandTriple } from "#shared/mutation-commands/types.js";

/**
 * The readable form is what a reader sees at `GET /mutations` of the gateway.
 * It must carry exactly the triples the flat serializer would have written, so
 * most of these tests compare the two.
 */

const BCF = "https://w3id.org/bcfOWL#";
const PROV = "http://www.w3.org/ns/prov#";
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const XSD = "http://www.w3.org/2001/XMLSchema#";

const TOPIC = "http://localhost:4000/scene/bcf/topic-1";
const STATUS = "http://localhost:4000/scene/bcf/status_open";
const ACTIVITY = "http://localhost:4000/id/activity-1";
const ASSERTION = "http://localhost:4000/id/assertion-1";

const STATEMENT: CommandTriple = {
  subject: TOPIC,
  predicate: `${BCF}hasTopicStatus`,
  object: iri(STATUS),
};

function sampleTriples(): CommandTriple[] {
  return [
    STATEMENT,
    {
      subject: ACTIVITY,
      predicate: `${RDF}type`,
      object: iri(`${PROV}Activity`),
    },
    {
      subject: ACTIVITY,
      predicate: "http://www.w3.org/2000/01/rdf-schema#label",
      object: literal("Topic updated", undefined, "en"),
    },
    {
      subject: ACTIVITY,
      predicate: `${PROV}endedAtTime`,
      object: literal("2026-08-03T13:00:08Z", `${XSD}dateTime`),
    },
    {
      subject: ASSERTION,
      predicate: `${RDF}type`,
      object: iri(`${PROV}Entity`),
    },
    {
      subject: ASSERTION,
      predicate: `${RDF}reifies`,
      object: iri(tripleTermMarker(STATEMENT)),
    },
    {
      subject: ASSERTION,
      predicate: `${PROV}wasGeneratedBy`,
      object: iri(ACTIVITY),
    },
  ];
}

/** A block with its declarations above it, as the gateway shows it. */
function serializeMutationDocument(
  triples: CommandTriple[],
  header: MutationDocumentHeader = {},
): string {
  const { body, prefixes } = serializeMutationBlock(triples, header);
  return body ? `${serializePrefixHeader(prefixes)}${body}` : "";
}

function quadsOf(document: string): string[] {
  const store = new Store();
  store.load(document, { format: "application/trig" });
  return [...store.match(null, null, null, null)]
    .map((quad) => quad.toString())
    .sort();
}

test("the readable document carries exactly the flat delta's triples", () => {
  const triples = sampleTriples();
  assert.deepEqual(
    quadsOf(serializeMutationDocument(triples)),
    quadsOf(serializeDelta(triples)),
  );
});

test("vocabulary IRIs are written as prefixed names", () => {
  const document = serializeMutationDocument(sampleTriples());
  assert.match(
    document,
    /@prefix prov:\s+<http:\/\/www\.w3\.org\/ns\/prov#> \./u,
  );
  assert.match(document, /a prov:Activity/u, "rdf:type is written as `a`");
  assert.match(document, /prov:wasGeneratedBy/u);
  assert.doesNotMatch(document, /<http:\/\/www\.w3\.org\/ns\/prov#Activity>/u);
});

test("a repeated dataset namespace earns its own prefix", () => {
  const document = serializeMutationDocument(sampleTriples());
  assert.match(
    document,
    /@prefix data:\s+<http:\/\/localhost:4000\/scene\/bcf\/> \./u,
  );
  assert.match(document, /data:topic-1/u);
});

test("a block leaves its declarations to the caller", () => {
  const { body, prefixes } = serializeMutationBlock(sampleTriples());
  assert.doesNotMatch(body, /@prefix/u);
  assert.ok(
    prefixes.some(([name]) => name === "prov"),
    "the prefixes a block used are reported instead",
  );
});

test("an inherited prefix keeps its name and meaning", () => {
  // `data1:` here points at what an unprimed block would have called `data:`.
  // The header is shared, so the inherited assignment has to win.
  const inherited = [
    ["data1", "http://localhost:4000/scene/bcf/"] as const,
  ] as const;
  const { body, prefixes } = serializeMutationBlock(sampleTriples(), {
    inheritedPrefixes: inherited,
  });

  assert.match(body, /data1:topic-1/u);
  assert.doesNotMatch(
    body,
    /(?<![a-z0-9])data:topic-1/u,
    "the namespace does not also get a second name",
  );
  assert.deepEqual(
    prefixes.find(([, namespace]) => namespace === inherited[0][1]),
    inherited[0],
  );
});

test("an inherited prefix is used even for a single mention", () => {
  // The shared header already paid for the declaration, so the usual
  // "declared once, used once" trade does not apply.
  const { body } = serializeMutationBlock(
    [
      {
        subject: "https://example.org/only/subject-1",
        predicate: `${RDF}type`,
        object: iri(`${PROV}Entity`),
      },
    ],
    { inheritedPrefixes: [["data", "https://example.org/only/"] as const] },
  );
  assert.match(body, /data:subject-1/u);
});

test("a namespace used once stays expanded", () => {
  // Trading one long IRI for a declaration plus a short name saves nothing.
  const document = serializeMutationDocument([
    {
      subject: "https://example.org/only/subject-1",
      predicate: `${RDF}type`,
      object: iri(`${PROV}Entity`),
    },
  ]);
  assert.doesNotMatch(document, /@prefix data:/u);
  assert.match(document, /<https:\/\/example\.org\/only\/subject-1>/u);
});

test("triples of one subject share a predicate list", () => {
  const document = serializeMutationDocument(sampleTriples());
  // The activity's three statements are written once under one subject.
  const subjectLines = document
    .split("\n")
    .filter((line) => line.startsWith("data1:activity-1"));
  assert.equal(subjectLines.length, 1);
  assert.match(document, /a prov:Activity ;\n {4}rdfs:label/u);
});

test("a triple term survives the readable form", () => {
  const document = serializeMutationDocument(sampleTriples());
  assert.match(
    document,
    /rdf:reifies <<\( data:topic-1 bcfOWL:hasTopicStatus data:status_open \)>>/u,
  );

  const store = new Store();
  store.load(document, { format: "application/trig" });
  const [reification] = store.match(
    null,
    { termType: "NamedNode", value: `${RDF}reifies` } as never,
    null,
    null,
  );
  assert.equal(reification!.object.termType, "Quad");
});

test("the header names the mutation, resource, actor and time", () => {
  const document = serializeMutationDocument(sampleTriples(), {
    label: "Topic updated",
    resourceIri: TOPIC,
    actorIri: "http://localhost:4000/scene/bcf/anna",
    committedAt: "2026-08-03T13:00:08.000Z",
  });
  assert.match(document, /# Mutation: Topic updated/u);
  assert.match(document, /#\s+resource:\s+data:topic-1/u);
  assert.match(document, /#\s+actor:\s+data:anna/u);
  assert.match(document, /#\s+committed:\s+2026-08-03T13:00:08\.000Z/u);
});

test("a retraction block says so in its header", () => {
  const document = serializeMutationDocument([STATEMENT], {
    label: "Topic updated",
    kind: "retraction",
  });
  assert.match(document, /# Retracted: Topic updated/u);
});

test("literals keep their escaping, language tag and datatype", () => {
  const triples: CommandTriple[] = [
    {
      subject: TOPIC,
      predicate: `${BCF}hasTitle`,
      object: literal('A "quoted"\nmultiline title', `${XSD}string`),
    },
    {
      subject: TOPIC,
      predicate: "http://www.w3.org/2000/01/rdf-schema#label",
      object: literal("Ein Titel", undefined, "de"),
    },
  ];
  const document = serializeMutationDocument(triples);
  assert.match(document, /"Ein Titel"@de/u);
  assert.match(document, /\^\^xsd:string/u);
  assert.deepEqual(quadsOf(document), quadsOf(serializeDelta(triples)));
});

test("an IRI whose local part is not a valid prefixed name stays expanded", () => {
  // Legal in an IRI, but `prov:a(b)` would not parse as a prefixed name.
  const awkward = `${PROV}a(b)`;
  const triples: CommandTriple[] = [
    { subject: TOPIC, predicate: `${RDF}type`, object: iri(awkward) },
  ];
  const document = serializeMutationDocument(triples);
  assert.match(document, /<http:\/\/www\.w3\.org\/ns\/prov#a\(b\)>/u);
  assert.deepEqual(quadsOf(document), quadsOf(serializeDelta(triples)));
});

test("an empty delta renders nothing", () => {
  assert.equal(serializeMutationDocument([]), "");
});
