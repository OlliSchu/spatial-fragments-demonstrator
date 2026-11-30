import assert from "node:assert/strict";
import test from "node:test";

import {
  compareRows,
  resultRows,
  shortTerm,
  timeOf,
  TimeParameterError,
  withTime,
} from "./index.js";

test("withTime sets the time row and keeps the rest", () => {
  const query = `SELECT * WHERE {\n  VALUES ?t { "2026-01-01T00:00:00Z"^^xsd:dateTime }\n}`;
  const bound = withTime(query, "2026-10-12T09:54:02Z");
  assert.equal(timeOf(bound), "2026-10-12T09:54:02Z");
  assert.equal(
    bound,
    `SELECT * WHERE {\n  VALUES ?t { "2026-10-12T09:54:02Z"^^xsd:dateTime }\n}`,
  );
});

test("withTime refuses a query without a time row and a bad value", () => {
  assert.throws(
    () => withTime("SELECT * {}", "2026-10-12T09:54:02Z"),
    TimeParameterError,
  );
  assert.throws(
    () => withTime(`VALUES ?t { "x"^^xsd:dateTime }`, "yesterday"),
    TimeParameterError,
  );
});

test("resultRows writes the terms of a JSON result as N-Triples", () => {
  const [row] = resultRows([
    {
      space: { type: "uri", value: "http://localhost:4000/scene/a" },
      method: { type: "literal", value: "SPOT-AM" },
      count: {
        type: "literal",
        value: "3",
        datatype: "http://www.w3.org/2001/XMLSchema#integer",
      },
      label: { type: "literal", value: "Brücke", "xml:lang": "de" },
    },
  ]);
  assert.deepEqual(row, {
    space: "<http://localhost:4000/scene/a>",
    method: '"SPOT-AM"',
    count: '"3"^^<http://www.w3.org/2001/XMLSchema#integer>',
    label: '"Brücke"@de',
  });
});

test("compareRows compares bags of rows", () => {
  const a = { x: "<a>" };
  const b = { x: "<b>" };
  assert.equal(compareRows([a, b], [b, a]).equal, true);
  const result = compareRows([a, a], [a, b]);
  assert.deepEqual(result.missing, [a]);
  assert.deepEqual(result.unexpected, [b]);
});

test("shortTerm writes a known namespace as a prefix", () => {
  assert.equal(shortTerm("<http://localhost:4000/scene/span-1>"), ":span-1");
  assert.equal(
    shortTerm('"3"^^<http://www.w3.org/2001/XMLSchema#integer>'),
    '"3"^^xsd:integer',
  );
});
