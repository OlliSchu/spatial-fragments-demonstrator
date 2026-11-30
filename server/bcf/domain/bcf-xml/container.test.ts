import assert from "node:assert/strict";
import test from "node:test";

import { buildBcfEntries, toBcfZip } from "./index.js";
import {
  comment,
  extensions,
  perspectiveViewpoint,
  project,
  topic,
  TOPIC_GUID,
  VIEWPOINT_GUID,
} from "./fixtures.test-support.js";

const decoder = new TextDecoder();

function paths(entries: ReadonlyArray<{ path: string }>): string[] {
  return entries.map((entry) => entry.path);
}

test("lays out the container in the order a BCF reader expects", () => {
  const entries = buildBcfEntries({
    project: project(),
    extensions: extensions(),
    topics: [
      {
        topic: topic(),
        comments: [comment()],
        viewpoints: [{ viewpoint: perspectiveViewpoint() }],
      },
    ],
  });

  assert.deepEqual(paths(entries), [
    "bcf.version",
    "project.bcfp",
    "extensions.xml",
    `${TOPIC_GUID}/`,
    `${TOPIC_GUID}/markup.bcf`,
    `${TOPIC_GUID}/${VIEWPOINT_GUID}.bcfv`,
  ]);
});

test("writes the topic directory as an explicit empty entry", () => {
  const entries = buildBcfEntries({
    project: project(),
    topics: [{ topic: topic(), comments: [], viewpoints: [] }],
  });

  const directory = entries.find((entry) => entry.path === `${TOPIC_GUID}/`);
  assert.ok(directory, "the topic directory entry is present");
  assert.equal(directory.bytes.byteLength, 0);
});

test("embeds a snapshot next to its viewpoint and names it in the markup", () => {
  const bytes = new Uint8Array([137, 80, 78, 71]);
  const entries = buildBcfEntries({
    project: project(),
    topics: [
      {
        topic: topic(),
        comments: [],
        viewpoints: [
          {
            viewpoint: perspectiveViewpoint(),
            snapshot: { mediaSuffix: "png", bytes },
          },
        ],
      },
    ],
  });

  assert.ok(paths(entries).includes(`${TOPIC_GUID}/${VIEWPOINT_GUID}.png`));

  const markup = entries.find(
    (entry) => entry.path === `${TOPIC_GUID}/markup.bcf`,
  );
  assert.ok(markup);
  const xml = decoder.decode(markup.bytes);
  assert.match(
    xml,
    /<Snapshot>fe1652c8-f2cc-429d-8512-8e22cbaacbb2\.png<\/Snapshot>/u,
  );
});

test("omits the Snapshot element when no bytes were embedded", () => {
  const entries = buildBcfEntries({
    project: project(),
    topics: [
      {
        topic: topic(),
        comments: [],
        viewpoints: [{ viewpoint: perspectiveViewpoint() }],
      },
    ],
  });

  const markup = entries.find(
    (entry) => entry.path === `${TOPIC_GUID}/markup.bcf`,
  );
  assert.ok(markup);
  assert.doesNotMatch(decoder.decode(markup.bytes), /<Snapshot/u);
});

test("omits extensions.xml when the project has no extensions", () => {
  const entries = buildBcfEntries({
    project: project(),
    topics: [],
  });
  assert.deepEqual(paths(entries), ["bcf.version", "project.bcfp"]);
});

test("packs the entries into a readable zip", () => {
  const archive = toBcfZip({
    project: project(),
    extensions: extensions(),
    topics: [
      {
        topic: topic(),
        comments: [comment()],
        viewpoints: [{ viewpoint: perspectiveViewpoint() }],
      },
    ],
  });

  // The local file header magic. Enough to prove this is a zip; the
  // integration test unpacks a real export and reads the members back.
  assert.deepEqual([...archive.slice(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
});
