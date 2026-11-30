import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  createBcfServiceApp,
  createProjectionStore,
  createSparqlIngestor,
} from "../../server/bcf/index.js";
import { createGraphGatewayApp } from "../../server/gateway/index.js";
import { strToU8, zipSync } from "fflate";

import { close, listen, projectDir, PUBLIC_BASE_IRI } from "../services.js";
import { checkBcfZip } from "./bcfzip.js";

/**
 * Evaluation E3: the `.bcfzip` export of `data/domhof-6` is valid BCF XML.
 *
 * The test serves the graph with a graph gateway and a BCF service in this
 * process. It sends reads only. The gateway writes nothing to `data/`.
 */

const PROJECT_ID = "b25906e0-2ca8-4fcd-97d9-8b4a4a2b9a3f";
const IFC_MODEL_FRAME = "http://localhost:4000/scene/volumespace-projekt-001";

/** The archives of the project, as the BCF service exports them. */
async function exportArchives(): Promise<Record<string, Uint8Array>> {
  const { app } = await createGraphGatewayApp({
    projectDir: projectDir("domhof-6"),
    publicBaseIri: PUBLIC_BASE_IRI,
  });
  const gateway = await listen(app);
  // A snapshot URL is absolute under the public base IRI. It goes to the
  // gateway of this test, not to a gateway that `npm start` runs.
  const toGateway: typeof fetch = (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    return fetch(
      url.startsWith(PUBLIC_BASE_IRI)
        ? `${gateway.origin}/${url.slice(PUBLIC_BASE_IRI.length)}`
        : input,
      init,
    );
  };
  const store = await createProjectionStore({
    ingestor: createSparqlIngestor({
      sources: [{ id: "graph", endpointUrl: `${gateway.origin}/sparql` }],
    }),
  });
  const bcf = await listen(createBcfServiceApp({ store, fetch: toGateway }));
  try {
    const archives: Record<string, Uint8Array> = {};
    for (const [name, query] of [
      ["reference space", ""],
      ["IFC model", `?frame=${encodeURIComponent(IFC_MODEL_FRAME)}`],
    ] as const) {
      const response = await fetch(
        `${bcf.origin}/bcf/3.0/projects/${PROJECT_ID}/bcfzip${query}`,
      );
      assert.equal(response.status, 200, await response.clone().text());
      archives[name] = new Uint8Array(await response.arrayBuffer());
    }
    return archives;
  } finally {
    await close(bcf.server);
    await close(gateway.server);
  }
}

describe("E3: the .bcfzip export of data/domhof-6", async () => {
  const archives = await exportArchives();

  for (const [frame, archive] of Object.entries(archives)) {
    it(`is valid BCF XML in the ${frame}`, async () => {
      const check = await checkBcfZip(archive);
      assert.deepEqual(
        check.entries.filter((entry) => !entry.valid),
        [],
        "every XML entry is valid against the BCF 3.0 schemas",
      );
      assert.deepEqual(check.references, []);
      assert.equal(check.valid, true);
    });

    it(`has the three Topics of the pictures, each with its Viewpoint and snapshot, in the ${frame}`, async () => {
      const { topics } = await checkBcfZip(archive);
      assert.deepEqual(
        topics.map((topic) => [topic.title, topic.viewpoints, topic.snapshots]),
        [
          ["Inspect PointSpace_Picture-4", 1, 1],
          ["Inspect PointSpace_Picture-5", 1, 1],
          ["Inspect PointSpace_Picture-2", 1, 1],
        ],
      );
    });
  }
});

describe("the .bcfzip check", () => {
  const GUID = "d678e93b-6a64-4858-a18f-ca068af0b23e";
  const markup = (topicType: string, snapshot: string) =>
    strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<Markup>
  <Topic Guid="${GUID}" TopicType="${topicType}" TopicStatus="Open">
    <Title>A Topic</Title>
    <CreationDate>2026-10-19T10:00:00Z</CreationDate>
    <CreationAuthor>a@example.org</CreationAuthor>
    <Viewpoints>
      <ViewPoint Guid="7c4ba4dd-71b4-4b16-9915-a5378066a906">
        <Snapshot>${snapshot}</Snapshot>
      </ViewPoint>
    </Viewpoints>
  </Topic>
</Markup>`);
  const archive = (topicType: string, snapshot: string) =>
    zipSync({
      "bcf.version": strToU8('<?xml version="1.0"?><Version VersionId="3.0"/>'),
      [`${GUID}/markup.bcf`]: markup(topicType, snapshot),
      [`${GUID}/snapshot.png`]: new Uint8Array([1]),
    });

  it("accepts a small valid archive", async () => {
    const check = await checkBcfZip(archive("Defect", "snapshot.png"));
    assert.equal(check.valid, true, JSON.stringify(check, null, 2));
  });

  it("finds an empty TopicType with the schema", async () => {
    const check = await checkBcfZip(archive("", "snapshot.png"));
    assert.equal(check.valid, false);
    assert.match(check.entries[1]?.errors.join(" ") ?? "", /TopicType/u);
  });

  it("finds a snapshot that the archive does not have", async () => {
    const check = await checkBcfZip(archive("Defect", "missing.png"));
    assert.equal(check.valid, false);
    assert.match(check.references.join(" "), /missing\.png/u);
  });
});
