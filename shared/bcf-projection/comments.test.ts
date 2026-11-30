import assert from "node:assert/strict";
import test from "node:test";

import { resolveCommentModification } from "./index.js";
import {
  MemoryQuadStore,
  iri,
  literal,
  quad,
  tripleTerm,
} from "./memoryStore.test-support.js";

const BCF = "https://w3id.org/bcfOWL#";
const PROV = "http://www.w3.org/ns/prov#";
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const DCTERMS = "http://purl.org/dc/terms/";
const FOAF = "http://xmlns.com/foaf/0.1/";
const XSD_DATE_TIME = "http://www.w3.org/2001/XMLSchema#dateTime";

const COMMENT = "https://example.org/scene#comment-1";
const HAS_TEXT = `${BCF}hasCommentText`;

/**
 * Builds a comment whose text was revised twice. Each revision has its own
 * reifier, activity, and author, which is the shape comments.sparql reads.
 */
function storeWithRevisions(): MemoryQuadStore {
  const store = new MemoryQuadStore();

  // The original assertion. It has no prov:wasRevisionOf, so it is the creation
  // of the text rather than a modification.
  store.add(
    quad(
      "https://example.org/scene#assertion-1",
      `${RDF}reifies`,
      tripleTerm(COMMENT, HAS_TEXT, literal("First text")),
    ),
  );
  store.add(
    quad(
      "https://example.org/scene#assertion-1",
      `${PROV}wasGeneratedBy`,
      "https://example.org/scene#activity-1",
    ),
  );
  store.add(
    quad(
      "https://example.org/scene#activity-1",
      `${PROV}endedAtTime`,
      literal("2025-01-01T10:00:00+01:00", XSD_DATE_TIME),
    ),
  );

  // First revision.
  store.add(
    quad(
      "https://example.org/scene#assertion-2",
      `${RDF}reifies`,
      tripleTerm(COMMENT, HAS_TEXT, literal("Second text")),
    ),
  );
  store.add(
    quad(
      "https://example.org/scene#assertion-2",
      `${PROV}wasRevisionOf`,
      "https://example.org/scene#assertion-1",
    ),
  );
  store.add(
    quad(
      "https://example.org/scene#assertion-2",
      `${PROV}wasGeneratedBy`,
      "https://example.org/scene#activity-2",
    ),
  );
  store.add(
    quad(
      "https://example.org/scene#activity-2",
      `${PROV}endedAtTime`,
      literal("2025-02-01T10:00:00+01:00", XSD_DATE_TIME),
    ),
  );
  store.add(
    quad(
      "https://example.org/scene#activity-2",
      `${PROV}wasAssociatedWith`,
      "https://example.org/scene#anna",
    ),
  );

  // Second revision. This is the latest and must win.
  store.add(
    quad(
      "https://example.org/scene#assertion-3",
      `${RDF}reifies`,
      tripleTerm(COMMENT, HAS_TEXT, literal("Third text")),
    ),
  );
  store.add(
    quad(
      "https://example.org/scene#assertion-3",
      `${PROV}wasRevisionOf`,
      "https://example.org/scene#assertion-2",
    ),
  );
  store.add(
    quad(
      "https://example.org/scene#assertion-3",
      `${PROV}wasGeneratedBy`,
      "https://example.org/scene#activity-3",
    ),
  );
  store.add(
    quad(
      "https://example.org/scene#activity-3",
      `${PROV}endedAtTime`,
      literal("2025-03-01T10:00:00+01:00", XSD_DATE_TIME),
    ),
  );
  store.add(
    quad(
      "https://example.org/scene#activity-3",
      `${PROV}wasAssociatedWith`,
      "https://example.org/scene#markus",
    ),
  );

  store.add(
    quad(
      "https://example.org/scene#markus",
      `${DCTERMS}identifier`,
      literal("markus.weber"),
    ),
  );
  store.add(
    quad(
      "https://example.org/scene#anna",
      `${DCTERMS}identifier`,
      literal("anna.keller"),
    ),
  );

  return store;
}

test("the latest revision supplies the modification date and author", () => {
  const result = resolveCommentModification(storeWithRevisions(), COMMENT);

  assert.equal(result.modifiedDate, "2025-03-01T10:00:00+01:00");
  assert.equal(result.modifiedAuthor, "markus.weber");
});

test("an unrevised comment is not modified", () => {
  const store = new MemoryQuadStore();
  // Only the original assertion, with no prov:wasRevisionOf.
  store.add(
    quad(
      "https://example.org/scene#assertion-1",
      `${RDF}reifies`,
      tripleTerm(COMMENT, HAS_TEXT, literal("Only text")),
    ),
  );
  store.add(
    quad(
      "https://example.org/scene#assertion-1",
      `${PROV}wasGeneratedBy`,
      "https://example.org/scene#activity-1",
    ),
  );
  store.add(
    quad(
      "https://example.org/scene#activity-1",
      `${PROV}endedAtTime`,
      literal("2025-01-01T10:00:00+01:00", XSD_DATE_TIME),
    ),
  );

  const result = resolveCommentModification(store, COMMENT);

  // Creating a comment is not modifying it. Reporting a modified_date here
  // would make every comment look edited.
  assert.equal(result.modifiedDate, undefined);
  assert.equal(result.modifiedAuthor, undefined);
});

test("revisions of another comment do not leak across comments", () => {
  const store = storeWithRevisions();
  const other = "https://example.org/scene#comment-2";

  const result = resolveCommentModification(store, other);

  assert.equal(result.modifiedDate, undefined);
});

test("revisions of another predicate on the same comment are ignored", () => {
  const store = new MemoryQuadStore();
  // A status change on the same subject must not count as a text modification.
  store.add(
    quad(
      "https://example.org/scene#assertion-status",
      `${RDF}reifies`,
      tripleTerm(
        COMMENT,
        `${BCF}hasTopicStatus`,
        iri("https://example.org/scene#status-open"),
      ),
    ),
  );
  store.add(
    quad(
      "https://example.org/scene#assertion-status",
      `${PROV}wasRevisionOf`,
      "https://example.org/scene#assertion-previous",
    ),
  );
  store.add(
    quad(
      "https://example.org/scene#assertion-status",
      `${PROV}wasGeneratedBy`,
      "https://example.org/scene#activity-status",
    ),
  );
  store.add(
    quad(
      "https://example.org/scene#activity-status",
      `${PROV}endedAtTime`,
      literal("2025-05-01T10:00:00+01:00", XSD_DATE_TIME),
    ),
  );

  const result = resolveCommentModification(store, COMMENT);

  assert.equal(result.modifiedDate, undefined);
});

test("an asserted modifier supplies the author when no revision exists", () => {
  const store = new MemoryQuadStore();
  store.add(
    quad(COMMENT, `${BCF}modifiedBy`, "https://example.org/scene#anna"),
  );
  store.add(
    quad(
      "https://example.org/scene#anna",
      `${FOAF}name`,
      literal("Anna Keller"),
    ),
  );

  const result = resolveCommentModification(store, COMMENT);

  assert.equal(result.modifiedDate, undefined);
  // foaf:name is the fallback when dcterms:identifier is absent.
  assert.equal(result.modifiedAuthor, "Anna Keller");
});

test("a derived author wins over an asserted modifier", () => {
  const store = storeWithRevisions();
  store.add(
    quad(COMMENT, `${BCF}modifiedBy`, "https://example.org/scene#anna"),
  );

  const result = resolveCommentModification(store, COMMENT);

  assert.equal(result.modifiedAuthor, "markus.weber");
});

test("an agent without identifier or name falls back to its IRI", () => {
  const store = new MemoryQuadStore();
  store.add(
    quad(COMMENT, `${BCF}modifiedBy`, "https://example.org/scene#unknown"),
  );

  const result = resolveCommentModification(store, COMMENT);

  assert.equal(result.modifiedAuthor, "https://example.org/scene#unknown");
});
