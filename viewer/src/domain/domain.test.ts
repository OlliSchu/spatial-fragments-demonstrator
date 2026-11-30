import assert from "node:assert/strict";
import test from "node:test";
import type {
  Matrix4,
  SpatialOccurrence,
} from "@spot-demonstrator/spatial-core";

import { buildSpatialDataset } from "./buildDataset.js";
import { visibleOutlinerEntries } from "./outlinerTree.js";
import { buildTopicTimeline, describeEventAction } from "./topicTimeline.js";
import {
  assertMatchingDigests,
  emptyViewportState,
  locateOccurrence,
  topicLinkedEntityIds,
  viewpointCameraEntity,
  viewportFromViewpoint,
  viewpointFromViewport,
} from "./viewpointActions.js";
import { parseSnapshot } from "./rdfDataset.js";
import {
  areaRectangleCorners,
  hasRegionExtent,
  nextOccurrenceAlongRay,
  spatialGuideLayout,
  worldOrigin,
} from "./geometry.js";
import type { BcfViewpointDto } from "./bcfDtos.js";

const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const SPOT = "https://w3id.org/spot#";
const BCF = "https://w3id.org/bcfOWL#";
const GOM = "https://w3id.org/gom#";
const DCTERMS = "http://purl.org/dc/terms/";
const QUDT = "http://qudt.org/schema/qudt/";
const SG = "https://w3id.org/spot/sg#";

const iri = (value: string) => `<${value}>`;
const triple = (subject: string, predicate: string, object: string) =>
  `${iri(subject)} ${iri(predicate)} ${object} .`;
const type = (subject: string, value: string) =>
  triple(subject, RDF_TYPE, iri(value));
const literal = (value: string) => JSON.stringify(value);
const matrix = (x: number, y: number, z: number) =>
  `[1,0,0,0,0,1,0,0,0,0,1,0,${x},${y},${z},1]`;

function datasetSource(): string {
  const asset = "urn:asset";
  const standalone = "urn:standalone";
  const document2d = "urn:document-2d";
  const document3d = "urn:document-3d";
  const unassigned = "urn:unassigned";
  const placeholder = "urn:documentation-placeholder";
  const entity = "urn:shared-entity";
  const lines = [
    type(asset, `${SPOT}AssetSpace`),
    type(standalone, `${SPOT}AssetSpace`),
    type(document2d, `${SPOT}DocumentSpace`),
    type(document3d, `${SPOT}DocumentSpace`),
    type(unassigned, `${SPOT}DocumentSpace`),
    type(placeholder, `${SPOT}AssetSpace`),
    type(entity, `${SPOT}EntitySpace`),
    type(entity, `${SPOT}VolumeSpace`),
    type("urn:project", `${BCF}Project`),
    triple("urn:project", `${BCF}referenceSpace`, iri(asset)),
    triple("urn:project", `${DCTERMS}identifier`, literal("project-1")),
    triple("urn:project", `${DCTERMS}title`, literal("Test Project")),
    triple(asset, `${SPOT}hasXAxis`, iri("urn:asset-x-axis")),
    triple(asset, `${SPOT}hasYAxis`, iri("urn:asset-y-axis")),
    triple(asset, `${SPOT}hasZAxis`, iri("urn:asset-z-axis")),
    triple("urn:asset-x-axis", `${SPOT}hasDirection`, iri(`${SPOT}Right`)),
    triple("urn:asset-y-axis", `${SPOT}hasDirection`, iri(`${SPOT}Rear`)),
    triple("urn:asset-z-axis", `${SPOT}hasDirection`, iri(`${SPOT}Top`)),
    // A sheet declares its own frame: X across, Y down the page.
    triple(document2d, `${SPOT}hasXAxis`, iri("urn:document-2d-x-axis")),
    triple(document2d, `${SPOT}hasYAxis`, iri("urn:document-2d-y-axis")),
    triple(document2d, `${SPOT}hasZAxis`, iri("urn:document-2d-z-axis")),
    triple(
      "urn:document-2d-x-axis",
      `${SPOT}hasDirection`,
      iri(`${SPOT}Right`),
    ),
    triple(
      "urn:document-2d-y-axis",
      `${SPOT}hasDirection`,
      iri(`${SPOT}Bottom`),
    ),
    triple(
      "urn:document-2d-z-axis",
      `${SPOT}hasDirection`,
      iri(`${SPOT}Front`),
    ),
    triple(asset, `${SG}hasBoundingBox`, literal("[0,0,0,10,10,10]")),
    triple(document2d, `${SG}hasBoundingBox`, literal("[0,0,0,1000,600,0]")),
    triple(document3d, `${SG}hasBoundingBox`, literal("[0,0,0,100,80,20]")),
    triple(
      document2d,
      `${QUDT}hasUnit`,
      iri("http://qudt.org/vocab/unit/PIXEL"),
    ),
    triple(entity, `${SG}hasBoundingBox`, literal("[-1,-1,-1,1,1,1]")),
    triple(
      placeholder,
      `${SPOT}hasAppearance`,
      iri("urn:placeholder-appearance"),
    ),
    triple("urn:placeholder-appearance", `${SPOT}appearsIn`, iri(asset)),
    triple(
      "urn:placeholder-appearance",
      `${GOM}hasTransformationMatrix`,
      literal("[...]"),
    ),
  ];
  for (const [appearance, parent, x] of [
    ["urn:appearance-asset", asset, 1],
    ["urn:appearance-document-2d", document2d, 100],
    ["urn:appearance-document-3d", document3d, 20],
  ] as const) {
    lines.push(
      triple(entity, `${SPOT}hasAppearance`, iri(appearance)),
      triple(appearance, `${SPOT}appearsIn`, iri(parent)),
      triple(
        appearance,
        `${GOM}hasTransformationMatrix`,
        literal(matrix(x, 0, 0)),
      ),
    );
  }
  return lines.join("\n");
}

test("discovers Project, standalone Asset, and unassigned Document entries", () => {
  const dataset = buildSpatialDataset(parseSnapshot(datasetSource()));
  assert.equal(dataset.groups.length, 3);
  assert.equal(
    dataset.groups.some(({ id }) => id === "urn:documentation-placeholder"),
    false,
  );
  const project = dataset.groups.find(
    ({ projectId }) => projectId === "project-1",
  );
  assert.deepEqual(
    project?.contexts.map(({ rootEntityId }) => rootEntityId),
    ["urn:asset", "urn:document-2d", "urn:document-3d"],
  );
  assert.equal(project?.contexts[1]?.cameraMode, "orthographic");
  assert.equal(
    project?.contexts[1]?.unitId,
    "http://qudt.org/vocab/unit/PIXEL",
  );
  assert.equal(project?.contexts[2]?.cameraMode, "perspective");
  assert.equal(
    dataset.groups.find(({ id }) => id === "urn:standalone")?.contexts[0]?.kind,
    "asset",
  );
  assert.deepEqual(dataset.scene.entities.get("urn:asset")?.axisDirections, {
    X: "Right",
    Y: "Rear",
    Z: "Top",
  });
  const unassigned = dataset.groups.find(({ id }) => id.startsWith("dataset:"));
  assert.equal(unassigned?.contexts[0]?.warning?.includes("no bounds"), true);
});

test("carries the declared frame of a Document Space into its context", () => {
  const dataset = buildSpatialDataset(parseSnapshot(datasetSource()));
  const project = dataset.groups.find(
    ({ projectId }) => projectId === "project-1",
  );
  const document2d = project?.contexts.find(
    ({ rootEntityId }) => rootEntityId === "urn:document-2d",
  );
  assert.equal(document2d?.kind, "document");
  // The sheet keeps its own frame rather than inheriting the asset's Z-up one.
  assert.deepEqual(document2d?.axisDirections, {
    X: "Right",
    Y: "Bottom",
    Z: "Front",
  });
  // A sheet that declares nothing stays undefined, so the key can leave its
  // axes unlabelled instead of claiming a direction.
  const document3d = project?.contexts.find(
    ({ rootEntityId }) => rootEntityId === "urn:document-3d",
  );
  assert.equal(document3d?.axisDirections, undefined);
});

test("browser N-Quads parsing preserves RDF 1.2 triple terms", () => {
  const parsed = parseSnapshot(
    '<urn:assertion> <http://www.w3.org/1999/02/22-rdf-syntax-ns#reifies> <<( <urn:space> <https://w3id.org/gom#hasTransformationMatrix> "matrix" )>> <urn:history> .',
  );
  assert.equal(parsed.quads.length, 1);
  const quoted = parsed.quads[0]?.object;
  assert.equal(quoted?.termType, "Quad");
  if (quoted?.termType === "Quad") {
    assert.equal(quoted.subject.value, "urn:space");
    assert.equal(quoted.object.value, "matrix");
  }
});

test("maps perspective and orthographic BCF Viewpoints to neutral state", () => {
  const base = {
    camera_view_point: { x: 1, y: 2, z: 3 },
    camera_direction: { x: 0, y: 1, z: 0 },
    camera_up_vector: { x: 0, y: 0, z: 1 },
    aspect_ratio: 1.5,
  };
  const perspective: BcfViewpointDto = {
    guid: "view-1",
    perspective_camera: { ...base, field_of_view: 55 },
    lines: [
      {
        start_point: { x: 0, y: 0, z: 0 },
        end_point: { x: 1, y: 1, z: 1 },
      },
    ],
    clipping_planes: [
      {
        location: { x: 2, y: 0, z: 0 },
        direction: { x: 1, y: 0, z: 0 },
      },
    ],
    bitmaps: [
      {
        bitmap_type: "png",
        location: { x: 0, y: 0, z: 0 },
        normal: { x: 0, y: 0, z: 1 },
        up: { x: 0, y: 1, z: 0 },
        height: 2,
      },
    ],
  };
  const state = viewportFromViewpoint(perspective, "urn:camera-point");
  assert.equal(state.camera?.projection, "perspective");
  assert.equal(state.lines.length, 1);
  assert.equal(state.clippingPlanes.length, 1);
  assert.equal(state.bitmaps[0]?.mediaType, "image/png");
  assert.equal(state.selectedCameraEntityId, "urn:camera-point");

  const orthographic = viewportFromViewpoint({
    guid: "view-2",
    orthogonal_camera: { ...base, view_to_world_scale: 100 },
  });
  assert.equal(orthographic.camera?.projection, "orthographic");
  assert.equal(orthographic.camera?.viewToWorldScale, 100);
  assert.deepEqual(emptyViewportState(), {
    lines: [],
    clippingPlanes: [],
    bitmaps: [],
  });
});

test("blocks digest mismatches and locates an occurrence by EntitySpace", () => {
  assert.doesNotThrow(() =>
    assertMatchingDigests(
      { datasetId: "a", datasetDigest: "one" },
      { sources: [{ datasetId: "a", datasetDigest: "one" }] },
    ),
  );
  assert.throws(
    () =>
      assertMatchingDigests(
        { datasetId: "a", datasetDigest: "one" },
        { sources: [{ datasetId: "a", datasetDigest: "two" }] },
      ),
    /do not match/u,
  );
  const dataset = buildSpatialDataset(parseSnapshot(datasetSource()));
  const document = dataset.groups[0]?.contexts.find(
    ({ rootEntityId }) => rootEntityId === "urn:document-2d",
  );
  assert.match(
    locateOccurrence(document as never, "urn:shared-entity") ?? "",
    /^occurrence:/u,
  );
});

test("rejects an invalid Viewpoint with both camera projections", () => {
  const camera = {
    camera_view_point: { x: 0, y: 0, z: 0 },
    camera_direction: { x: 0, y: 1, z: 0 },
    camera_up_vector: { x: 0, y: 0, z: 1 },
    aspect_ratio: 1,
  };
  assert.throws(
    () =>
      viewportFromViewpoint({
        guid: "invalid",
        perspective_camera: { ...camera, field_of_view: 60 },
        orthogonal_camera: { ...camera, view_to_world_scale: 10 },
      }),
    /two camera projections/u,
  );
});

test("builds horizontal and vertical area rectangles", () => {
  assert.deepEqual(areaRectangleCorners({ min: [0, 0, 0], max: [10, 5, 0] }), [
    [0, 0, 0],
    [10, 0, 0],
    [10, 5, 0],
    [0, 5, 0],
    [0, 0, 0],
  ]);
  assert.deepEqual(areaRectangleCorners({ min: [2, 0, 0], max: [2, 10, 6] }), [
    [2, 0, 0],
    [2, 10, 0],
    [2, 10, 6],
    [2, 0, 6],
    [2, 0, 0],
  ]);
});

test("places the navigation grid on the lowest Z plane", () => {
  const layout = spatialGuideLayout(
    { min: [-5, -10, -2], max: [15, 10, 8] },
    [],
  );
  assert.deepEqual(layout.center, [5, 0, -2]);
  assert.equal(layout.floorZ, -2);
  assert.equal(layout.size, 24);
  assert.deepEqual(layout.axisOrigin, [0, 0, 0]);
  assert.equal(layout.axisLength, 2.88);
});

test("keeps the origin in the guides and reads occurrence world origins", () => {
  assert.deepEqual(spatialGuideLayout(undefined, []).axisOrigin, [0, 0, 0]);
  const layout = spatialGuideLayout(
    { min: [10, 20, 30], max: [20, 40, 50] },
    [],
  );
  assert.deepEqual(layout.center, [10, 20, 0]);
  assert.deepEqual(layout.axisOrigin, [0, 0, 0]);
  assert.deepEqual(
    worldOrigin([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 12.5, -3.25, 8, 1]),
    [12.5, -3.25, 8],
  );
});

test("cycles through distinct occurrences along a selection ray", () => {
  const hits = ["front", "front", "middle", "back"];
  assert.equal(nextOccurrenceAlongRay(undefined, hits), "front");
  assert.equal(nextOccurrenceAlongRay("front", hits), "middle");
  assert.equal(nextOccurrenceAlongRay("middle", hits), "back");
  assert.equal(nextOccurrenceAlongRay("back", hits), "front");
  assert.equal(nextOccurrenceAlongRay("elsewhere", hits), "front");
  assert.equal(nextOccurrenceAlongRay("front", []), undefined);
});

test("cycles past a selected projection into what it covers", () => {
  // A plan stacks a damage asserted on the sheet over a room projected out of
  // the asset tree, over the corridor containing it. The viewport feeds all
  // three through one ray-ordered list, whatever kind each one is, so a
  // repeated click has to step deeper rather than re-picking the top hit.
  const hits = ["damage-2", "room-flur", "corridor"];
  assert.equal(nextOccurrenceAlongRay(undefined, hits), "damage-2");
  assert.equal(nextOccurrenceAlongRay("damage-2", hits), "room-flur");
  // The step that used to be impossible: the selected thing is a projection,
  // and the next one along the ray is reached instead of it winning again.
  assert.equal(nextOccurrenceAlongRay("room-flur", hits), "corridor");
  assert.equal(nextOccurrenceAlongRay("corridor", hits), "damage-2");
});

test("treats a bounded PointSpace as an uncertainty region", () => {
  assert.equal(hasRegionExtent(undefined), false);
  assert.equal(hasRegionExtent({ min: [1, 2, 3], max: [1, 2, 3] }), false);
  assert.equal(hasRegionExtent({ min: [1, 2, 3], max: [4, 5, 6] }), true);
});

test("maps BCF hover resources without merging their RDF identities", () => {
  assert.deepEqual(
    topicLinkedEntityIds(["urn:damage", "urn:damage", "urn:picture"]),
    ["urn:damage", "urn:picture"],
  );
  const hoverStore = parseSnapshot(
    [
      triple("urn:viewpoint", `${DCTERMS}identifier`, literal("view-1")),
      triple("urn:viewpoint", `${BCF}hasPerspectiveCamera`, iri("urn:camera")),
      triple("urn:camera-point", `${SPOT}represents`, iri("urn:camera")),
    ].join("\n"),
  );
  assert.equal(
    viewpointCameraEntity(hoverStore.quads, "view-1"),
    "urn:camera-point",
  );
});

test("flattens the outliner tree while respecting collapsed occurrences", () => {
  const worldMatrix: Matrix4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const occurrence = (
    id: string,
    parentOccurrenceId?: string,
  ): SpatialOccurrence => ({
    id,
    entityId: `urn:${id}`,
    appearanceId: `urn:appearance-${id}`,
    appearancePath: [id],
    parentOccurrenceId,
    worldMatrix,
  });
  const occurrences = [
    occurrence("parent"),
    occurrence("child", "parent"),
    occurrence("grandchild", "child"),
    occurrence("sibling"),
  ];
  const expanded = visibleOutlinerEntries(occurrences, new Set());
  assert.deepEqual(
    expanded.map(({ occurrence: item, depth, hasChildren }) => [
      item.id,
      depth,
      hasChildren,
    ]),
    [
      ["parent", 1, true],
      ["child", 2, true],
      ["grandchild", 3, false],
      ["sibling", 1, false],
    ],
  );
  const collapsed = visibleOutlinerEntries(occurrences, new Set(["parent"]));
  assert.deepEqual(
    collapsed.map(({ occurrence: item }) => item.id),
    ["parent", "sibling"],
  );
});

/**
 * Capture is the inverse of playback. A Viewpoint created from the current view
 * has to replay to that same view, or the feature silently moves the camera.
 */
test("round-trips a captured perspective camera through playback", () => {
  const captured = {
    projection: "perspective" as const,
    position: [1, 2, 3] as [number, number, number],
    direction: [0, 0, -1] as [number, number, number],
    up: [0, 1, 0] as [number, number, number],
    fieldOfView: 60,
    aspectRatio: 1.5,
  };

  const request = viewpointFromViewport(captured);
  assert.ok(request.perspective_camera);
  assert.equal(request.perspective_camera.field_of_view, 60);
  assert.equal(request.perspective_camera.aspect_ratio, 1.5);

  // Feed the request back through playback as the service would return it.
  const replayed = viewportFromViewpoint({
    guid: "v1",
    perspective_camera: request.perspective_camera,
  });
  assert.deepEqual(replayed.camera?.position, captured.position);
  assert.deepEqual(replayed.camera?.direction, captured.direction);
  assert.deepEqual(replayed.camera?.up, captured.up);
  assert.equal(replayed.camera?.fieldOfView, 60);
});

test("captures an orthographic camera with its view-to-world scale", () => {
  const request = viewpointFromViewport({
    projection: "orthographic",
    position: [0, 0, 10],
    direction: [0, 0, -1],
    up: [0, 1, 0],
    viewToWorldScale: 25,
    aspectRatio: 2,
  });
  assert.ok(request.orthogonal_camera);
  assert.equal(request.orthogonal_camera.view_to_world_scale, 25);
  assert.equal(request.perspective_camera, undefined);
});

/**
 * BCF 3.0 carries the image in the create request, not in a second call, and
 * `snapshot_data` is bare base64. A `data:` prefix left on the front is rejected
 * by the service, so the viewer must strip it before the request is built.
 */
test("carries a captured snapshot as bare base64 in the create request", () => {
  const request = viewpointFromViewport(
    {
      projection: "perspective",
      position: [1, 2, 3],
      direction: [0, 0, -1],
      up: [0, 1, 0],
      fieldOfView: 60,
      aspectRatio: 1.5,
    },
    { snapshotType: "png", base64: "iVBORw0KGgo=" },
  );
  assert.deepEqual(request.snapshot, {
    snapshot_type: "png",
    snapshot_data: "iVBORw0KGgo=",
  });
  assert.ok(request.perspective_camera);
});

test("captures an orthographic view with its snapshot", () => {
  const request = viewpointFromViewport(
    {
      projection: "orthographic",
      position: [0, 0, 10],
      direction: [0, 0, -1],
      up: [0, 1, 0],
      viewToWorldScale: 25,
      aspectRatio: 2,
    },
    { snapshotType: "png", base64: "iVBORw0KGgo=" },
  );
  assert.equal(request.snapshot?.snapshot_data, "iVBORw0KGgo=");
  assert.ok(request.orthogonal_camera);
});

/**
 * The camera is what makes a Viewpoint. A browser that cannot encode a canvas
 * must still be able to record where the user was looking, so the field is left
 * off entirely rather than sent empty — the service reads `snapshot: null` as a
 * malformed snapshot, not as an absent one.
 */
test("omits the snapshot field when no image was captured", () => {
  const request = viewpointFromViewport({
    projection: "perspective",
    position: [0, 0, 0],
    direction: [0, 0, -1],
    up: [0, 1, 0],
    fieldOfView: 50,
    aspectRatio: 1,
  });
  assert.equal("snapshot" in request, false);
});

test("refuses to capture a camera without an aspect ratio", () => {
  // BCF requires it on every camera, so a capture that lost it must fail here
  // rather than produce a Viewpoint the shapes will reject.
  assert.throws(
    () =>
      viewpointFromViewport({
        projection: "perspective",
        position: [0, 0, 0],
        direction: [0, 0, -1],
        up: [0, 1, 0],
        fieldOfView: 50,
      }),
    /aspect ratio/u,
  );
});

test("merges comments and events into one feed, oldest first", () => {
  const timeline = buildTopicTimeline({
    topicGuid: "T1",
    comments: [
      {
        guid: "C1",
        author: "anna",
        date: "2025-01-02T09:00:00Z",
        comment: "A comment.",
      },
    ],
    topicEvents: [
      {
        topic_guid: "T1",
        date: "2025-01-01T09:00:00Z",
        author: "anna",
        events: [{ type: "topic_created", value: null }],
      },
      {
        topic_guid: "T1",
        date: "2025-03-04T11:30:00Z",
        author: "bob",
        events: [
          { type: "status_updated", value: "Closed" },
          { type: "title_updated", value: "Revised" },
        ],
      },
    ],
    commentEvents: [],
  });

  assert.deepEqual(
    timeline.map((item) =>
      item.kind === "comment"
        ? ["comment", item.text]
        : ["event", item.changes],
    ),
    [
      ["event", ["Topic created"]],
      ["comment", "A comment."],
      ["event", ["Status → Closed", "Title → Revised"]],
    ],
  );
});

test("does not repeat a Comment that is already in the feed", () => {
  // The Comment is shown with its text, so a `comment_created` event for it
  // would be a second entry for one thing. Its later text edit is real history
  // and stays.
  const timeline = buildTopicTimeline({
    topicGuid: "T1",
    comments: [
      {
        guid: "C1",
        author: "anna",
        date: "2025-01-02T09:00:00Z",
        comment: "An edited comment.",
      },
    ],
    topicEvents: [],
    commentEvents: [
      {
        topic_guid: "T1",
        comment_guid: "C1",
        date: "2025-01-02T09:00:00Z",
        author: "anna",
        events: [{ type: "comment_created", value: null }],
      },
      {
        topic_guid: "T1",
        comment_guid: "C1",
        date: "2025-04-05T08:15:00Z",
        author: "bob",
        events: [{ type: "comment_text_updated", value: "An edited comment." }],
      },
      // Another Topic's Comment event, from the project-wide collection.
      {
        topic_guid: "T2",
        comment_guid: "C9",
        date: "2025-04-06T08:15:00Z",
        author: "bob",
        events: [{ type: "comment_created", value: null }],
      },
    ],
  });

  assert.deepEqual(
    timeline.map((item) =>
      item.kind === "comment"
        ? ["comment", item.text]
        : ["event", item.changes],
    ),
    [
      ["comment", "An edited comment."],
      // The edited text is already shown by the comment above, so the event
      // reports that it changed rather than restating it.
      ["event", ["Comment text edited"]],
    ],
  );
});

test("an unfamiliar event type is shown rather than dropped", () => {
  // The service derives types from the graph. A viewer that hid what it had no
  // phrase for would silently lose history.
  assert.equal(
    describeEventAction({ type: "some_new_thing_updated", value: "x" }),
    "Some new thing updated → x",
  );
  assert.equal(
    describeEventAction({ type: "topic_created", value: null }),
    "Topic created",
  );
});

test("a long free-text change is reported without restating the text", () => {
  // The current text is already on screen in full. Repeating it would push the
  // rest of the history out of view and tell the reader nothing new.
  assert.equal(
    describeEventAction({
      type: "description_updated",
      value: "A long description that the Topic panel already shows in full.",
    }),
    "Description edited",
  );
  // A short field is the opposite case: its value is the point of the event.
  assert.equal(
    describeEventAction({ type: "status_updated", value: "Closed" }),
    "Status → Closed",
  );
});
