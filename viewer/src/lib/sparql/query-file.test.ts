import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_SPOT_Q_SERVICE_ENDPOINT,
  parseQueryFile,
  withServiceEndpoint,
} from "./query-file.js";

test("the first comment paragraph names and describes a query file", () => {
  const text = `# CQ-S1: Which documentation resources are located within a
# specific distance of a given position?
#
# More detail that the library does not show.

SELECT * WHERE { ?s ?p ?o }`;

  assert.deepEqual(parseQueryFile(text), {
    name: "CQ-S1",
    description:
      "Which documentation resources are located within a specific distance of a given position?",
  });
});

test("a query file without a heading gets a fallback name", () => {
  assert.deepEqual(parseQueryFile("SELECT * WHERE { ?s ?p ?o }"), {
    name: "Untitled query",
    description: "",
  });
});

test("SERVICE clauses point at the configured satellite", () => {
  const text = `SELECT * WHERE { SERVICE <${DEFAULT_SPOT_Q_SERVICE_ENDPOINT}> { ?s ?p ?o } }`;
  assert.equal(
    withServiceEndpoint(text, "https://satellite.example/fs/spot-q"),
    "SELECT * WHERE { SERVICE <https://satellite.example/fs/spot-q> { ?s ?p ?o } }",
  );
});
