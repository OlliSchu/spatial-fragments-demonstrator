import assert from "node:assert/strict";
import test from "node:test";

import type { BindingRow } from "../lib/sparql/index.js";

import { scenarioResults } from "./scenarioResults.js";

const iri = (value: string) => ({ termType: "NamedNode", value });
const literal = (value: string) => ({ termType: "Literal", value });

const rows: BindingRow[] = [
  new Map([
    ["picture", iri("urn:picture-a")],
    ["distance", literal("1.73")],
  ]),
  new Map([
    ["picture", iri("urn:picture-b")],
    ["distance", literal("2.80")],
  ]),
  // A second row for picture A, farther away: the first row wins.
  new Map([
    ["picture", iri("urn:picture-a")],
    ["distance", literal("4.10")],
  ]),
];
const entitiesOf = (row: BindingRow) => {
  const value = row.get("picture")?.value;
  return value ? [value] : [];
};

test("a result is listed once, with the values of its first row", () => {
  assert.deepEqual(
    scenarioResults(rows, { distanceVariable: "distance" }, entitiesOf),
    [
      { entityId: "urn:picture-a", distance: 1.73 },
      { entityId: "urn:picture-b", distance: 2.8 },
    ],
  );
});

test("a note comes from its variable, and a missing distance is left out", () => {
  const noted: BindingRow[] = [
    new Map([
      ["picture", iri("urn:picture-c")],
      ["note", literal("Inspect Picture-4 · 0-EG")],
    ]),
  ];
  assert.deepEqual(
    scenarioResults(
      noted,
      { distanceVariable: "distance", noteVariable: "note" },
      entitiesOf,
    ),
    [{ entityId: "urn:picture-c", note: "Inspect Picture-4 · 0-EG" }],
  );
});
