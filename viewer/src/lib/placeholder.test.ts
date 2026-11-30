import assert from "node:assert/strict";
import test from "node:test";

import {
  fileNameOf,
  missingFileText,
  placeholderImageUrl,
} from "./placeholder.js";

test("names the file of a URL", () => {
  assert.equal(
    fileNameOf("/graph/assets/images/nb_detail.JPG"),
    "nb_detail.JPG",
  );
  assert.equal(
    fileNameOf("/graph/assets/plans/SCHNITT%20A-A.jpg?format=blob"),
    "SCHNITT A-A.jpg",
  );
});

test("the placeholder image shows the title and the file name", () => {
  const url = placeholderImageUrl(missingFileText("/assets/images/a<b>.jpg"));
  assert.match(url, /^data:image\/svg\+xml/u);
  const svg = decodeURIComponent(url.slice(url.indexOf(",") + 1));
  assert.match(svg, /File not available/u);
  assert.match(svg, /a&lt;b&gt;\.jpg/u);
});
