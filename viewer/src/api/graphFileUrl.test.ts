import assert from "node:assert/strict";
import test from "node:test";

import { graphViewUrl, resolveGraphFileUrl } from "./endpoints.js";

test("resolves graph file references onto the gateway prefix", () => {
  // The NBW graph states an absolute URL at the gateway origin.
  assert.equal(
    resolveGraphFileUrl("http://localhost:4000/assets/plans/GC_030.png"),
    "/graph/assets/plans/GC_030.png",
  );
  // An export states the same file relatively.
  assert.equal(
    resolveGraphFileUrl("/assets/plans/GC_030.png"),
    "/graph/assets/plans/GC_030.png",
  );
  // A minted blob resolves the same way.
  assert.equal(
    resolveGraphFileUrl("/blobs/abc123.png"),
    "/graph/blobs/abc123.png",
  );
});

test("refuses references the gateway does not serve as bytes", () => {
  // A Topic identifier dereferences to a description. Loading it as an image
  // is what left the viewer with white planes and no error.
  assert.equal(
    resolveGraphFileUrl("http://localhost:4000/scene/bcf/topic_one"),
    undefined,
  );
  assert.equal(resolveGraphFileUrl(""), undefined);
});

test("links an identifier to the graph view through the gateway prefix", () => {
  assert.equal(
    graphViewUrl("http://localhost:4000/scene/bcf/topic_one"),
    "/graph/graph-view?select=http%3A%2F%2Flocalhost%3A4000%2Fscene%2Fbcf%2Ftopic_one",
  );
});
