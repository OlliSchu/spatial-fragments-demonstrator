import assert from "node:assert/strict";
import test from "node:test";

import { tokenizeJson, tokenizeTurtle, type CodeToken } from "./codeView.js";

function find(tokens: CodeToken[], text: string): CodeToken | undefined {
  return tokens.find((token) => token.text === text);
}

const turtle = `@prefix bcf: <http://localhost:4000/scene/bcf/>.
@prefix dcterms: <http://purl.org/dc/terms/>.
# A Topic and its title.
bcf:topic_1 a bcfOWL:Topic;
    dcterms:title "Crack # in the wall"@en;
    dcterms:created "2026-07-16T08:47:40Z"^^xsd:dateTime.
bcf:reifier_1 rdf:reifies <<(bcf:topic_1 dcterms:title "Crack")>>.`;

test("Turtle has colours for each kind of term", () => {
  const tokens = tokenizeTurtle(turtle);
  assert.equal(find(tokens, "@prefix")?.type, "keyword");
  assert.equal(find(tokens, "# A Topic and its title.")?.type, "comment");
  assert.equal(find(tokens, "a")?.type, "keyword");
  assert.equal(find(tokens, '"Crack # in the wall"')?.type, "string");
  assert.equal(find(tokens, "@en")?.type, "language");
  assert.equal(find(tokens, "^^")?.type, "punctuation");
  assert.equal(find(tokens, "<<(")?.type, "punctuation");
  assert.equal(find(tokens, ")>>")?.type, "punctuation");
  // The dot after a name ends the statement. It is not part of the name.
  assert.equal(find(tokens, "xsd:dateTime")?.type, "name");
  assert.equal(tokens.map((token) => token.text).join(""), turtle);
});

test("an IRI and a declared prefixed name link to their IRI", () => {
  const tokens = tokenizeTurtle(turtle);
  assert.equal(
    find(tokens, "<http://localhost:4000/scene/bcf/>")?.href,
    "http://localhost:4000/scene/bcf/",
  );
  assert.equal(
    find(tokens, "bcf:topic_1")?.href,
    "http://localhost:4000/scene/bcf/topic_1",
  );
  assert.equal(
    find(tokens, "dcterms:title")?.href,
    "http://purl.org/dc/terms/title",
  );
  assert.equal(find(tokens, "bcf:")?.href, undefined);
  // No declaration, no link.
  assert.equal(find(tokens, "bcfOWL:Topic")?.href, undefined);
});

test("JSON keys, values, and links", () => {
  const text = JSON.stringify(
    {
      guid: "d678e93b",
      reference_links: ["http://localhost:4000/scene/pointspace-picture-2"],
      index: 3,
      closed: false,
      server: null,
    },
    null,
    2,
  );
  const tokens = tokenizeJson(text);
  assert.equal(find(tokens, '"guid"')?.type, "key");
  assert.equal(find(tokens, '"d678e93b"')?.type, "string");
  assert.equal(find(tokens, '"d678e93b"')?.href, undefined);
  assert.equal(
    find(tokens, '"http://localhost:4000/scene/pointspace-picture-2"')?.href,
    "http://localhost:4000/scene/pointspace-picture-2",
  );
  assert.equal(find(tokens, "3")?.type, "number");
  assert.equal(find(tokens, "false")?.type, "keyword");
  assert.equal(find(tokens, "null")?.type, "keyword");
  assert.equal(tokens.map((token) => token.text).join(""), text);
});
