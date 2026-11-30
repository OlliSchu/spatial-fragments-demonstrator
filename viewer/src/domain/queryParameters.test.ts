import assert from "node:assert/strict";
import test from "node:test";

import { withIri, withValue, withValues } from "./queryParameters.js";

test("withValue replaces the value of a single-variable VALUES block", () => {
  assert.equal(
    withValue('SELECT * { VALUES ?g { "a" } ?s ?p ?g }', "g", '"b"'),
    'SELECT * { VALUES ?g { "b" } ?s ?p ?g }',
  );
});

test("withValue replaces one cell and keeps the other values and the layout", () => {
  const query = `SELECT * WHERE {
  VALUES (?damage ?radius) {
    (ex:crack 3.0)
  }
}`;
  assert.equal(withValue(query, "radius", "2.5"), query.replace("3.0", "2.5"));
  assert.equal(
    withValue(query, "damage", "<urn:other>"),
    query.replace("ex:crack", "<urn:other>"),
  );
});

test("withValue keeps a literal with spaces as one value", () => {
  assert.equal(
    withValue('VALUES (?a ?b) { ("x y" 1) }', "b", "2"),
    'VALUES (?a ?b) { ("x y" 2) }',
  );
});

test("withValue does not read a $ in the value as a pattern", () => {
  assert.equal(withValue("VALUES ?a { 1 }", "a", '"$&"'), 'VALUES ?a { "$&" }');
});

test("withValue refuses a query without the variable", () => {
  assert.throws(() => withValue("SELECT * {}", "g", '"b"'));
  assert.throws(() => withValue("VALUES ?a { 1 }", "g", '"b"'));
});

test("withValues replaces the rows of a list and of pairs", () => {
  assert.equal(
    withValues(
      "{ VALUES ?sheet { <urn:x> } }",
      ["sheet"],
      [["<urn:a>"], ["<urn:b>"]],
    ),
    "{ VALUES ?sheet { <urn:a> <urn:b> } }",
  );
  assert.equal(
    withValues(
      "VALUES (?space ?sheet) { (<urn:x> <urn:y>) }",
      ["space", "sheet"],
      [
        ["<urn:a>", "<urn:b>"],
        ["<urn:c>", "<urn:d>"],
      ],
    ),
    "VALUES (?space ?sheet) { (<urn:a> <urn:b>) (<urn:c> <urn:d>) }",
  );
  assert.throws(() => withValues("VALUES ?a { 1 }", ["b"], [["2"]]));
});

test("withIri replaces every occurrence of a placeholder", () => {
  assert.equal(
    withIri("<urn:p> a <urn:p>", "urn:p", "urn:real"),
    "<urn:real> a <urn:real>",
  );
});
