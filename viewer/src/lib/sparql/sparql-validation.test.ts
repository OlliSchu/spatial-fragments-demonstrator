import assert from "node:assert/strict";
import test from "node:test";

import { validateSparqlSyntax } from "./sparql-validation.js";

test("SPARQL diagnostics accept RDF 1.2 triple terms", () => {
  const issue = validateSparqlSyntax(`
    PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
    SELECT ?statement WHERE {
      ?statement rdf:reifies <<( ?subject ?predicate ?object )>> .
    }
  `);
  assert.equal(issue, undefined);
});

test("SPARQL diagnostics explain a missing triple separator", () => {
  const issue = validateSparqlSyntax(
    "SELECT * WHERE { ?s ?p ?o ?next ?predicate ?object }",
  );
  assert.ok(issue);
  assert.match(issue.message, /Expected .*“\.”.* before “\?next”/);
  assert.equal(issue.found, "?next");
});

test("SPARQL diagnostics explain an unfinished query", () => {
  const issue = validateSparqlSyntax("SELECT * WHERE { ?s ?p ?o");
  assert.ok(issue);
  assert.match(issue.message, /Unexpected end of query/);
});
