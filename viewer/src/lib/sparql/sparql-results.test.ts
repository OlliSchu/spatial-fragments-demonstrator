import assert from "node:assert/strict";
import test from "node:test";

import {
  resultVariables,
  rowsFromJson,
  selectedVariables,
  termFromJson,
} from "./sparql-results.js";

test("JSON terms become RDF terms", () => {
  assert.deepEqual(
    termFromJson({ type: "uri", value: "https://example.org/a" }),
    { termType: "NamedNode", value: "https://example.org/a" },
  );
  assert.deepEqual(
    termFromJson({
      type: "literal",
      value: "5.8",
      datatype: "http://www.w3.org/2001/XMLSchema#double",
    }),
    {
      termType: "Literal",
      value: "5.8",
      language: undefined,
      datatype: {
        termType: "NamedNode",
        value: "http://www.w3.org/2001/XMLSchema#double",
      },
    },
  );
});

test("JSON triple terms become quads", () => {
  const term = termFromJson({
    type: "triple",
    value: {
      subject: { type: "uri", value: "https://example.org/s" },
      predicate: { type: "uri", value: "https://example.org/p" },
      object: { type: "literal", value: "o" },
    },
  });
  assert.equal(term.termType, "Quad");
  assert.equal(term.subject?.value, "https://example.org/s");
  assert.equal(term.object?.value, "o");
});

test("result columns keep the order of the SELECT clause", () => {
  const rows = rowsFromJson({
    head: { vars: ["picture", "distance"] },
    results: {
      bindings: [
        {
          distance: { type: "literal", value: "1" },
          picture: { type: "uri", value: "https://example.org/picture" },
          extra: { type: "literal", value: "x" },
        },
      ],
    },
  });
  assert.deepEqual(resultVariables(rows, ["picture", "distance"]), [
    "picture",
    "distance",
    "extra",
  ]);
});

test("the SELECT clause gives the order of the columns", () => {
  assert.deepEqual(
    selectedVariables(`# SELECT ?comment WHERE
PREFIX ex: <http://example.org/?not>
SELECT DISTINCT ?picture ?distance (STR(?label) AS ?name)
WHERE { ?picture ex:p "?string" }`),
    ["picture", "distance", "name"],
  );
  assert.deepEqual(selectedVariables("SELECT * WHERE { ?s ?p ?o }"), []);
  assert.deepEqual(selectedVariables("ASK { ?s ?p ?o }"), []);
});
