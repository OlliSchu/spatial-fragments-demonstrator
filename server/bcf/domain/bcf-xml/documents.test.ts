import assert from "node:assert/strict";
import test from "node:test";

import {
  extensionsDocument,
  markupDocument,
  projectDocument,
  versionDocument,
  viewpointDocument,
} from "./index.js";
import {
  comment,
  extensions,
  perspectiveViewpoint,
  project,
  topic,
  VIEWPOINT_GUID,
} from "./fixtures.test-support.js";

test("bcf.version carries VersionId as an attribute", () => {
  const xml = versionDocument();
  assert.match(xml, /<Version VersionId="3\.0"\/>/u);
});

test("no document declares a namespace", () => {
  const documents = [
    versionDocument(),
    projectDocument(project()),
    extensionsDocument(extensions()),
    markupDocument(topic(), [comment()], []),
    viewpointDocument(perspectiveViewpoint()),
  ];
  for (const xml of documents) {
    assert.doesNotMatch(xml, /xmlns/u, `unexpected namespace in:\n${xml}`);
  }
});

test("element and attribute names are PascalCase, not the snake_case of the JSON", () => {
  const xml = markupDocument(
    topic({ topic_type: "Issue", topic_status: "Open" }),
    [],
    [],
  );
  assert.match(xml, /<Markup>/u);
  assert.match(xml, /<Topic /u);
  assert.match(xml, /TopicType="Issue"/u);
  assert.match(xml, /TopicStatus="Open"/u);
  assert.match(
    xml,
    /<CreationDate>2025-01-01T09:00:00\+01:00<\/CreationDate>/u,
  );
  assert.match(xml, /<CreationAuthor>anna\.keller<\/CreationAuthor>/u);
  assert.doesNotMatch(xml, /creation_date/u);
  assert.doesNotMatch(xml, /topic_type/u);
});

test("the topic Guid is an attribute", () => {
  const xml = markupDocument(topic(), [], []);
  assert.match(xml, /<Topic Guid="3f21ef1a-91a5-4a33-9b65-e04713e86c71"/u);
});

test("a perspective camera keeps view point, direction, and up vector apart", () => {
  // The three vectors serialize identically, so a swap is silent and produces
  // a viewpoint that opens but aims wrong. This is the assertion that catches
  // it.
  const xml = viewpointDocument(perspectiveViewpoint());

  const vector = (name: string): string => {
    const match = new RegExp(
      `<${name}>\\s*<X>([^<]*)</X>\\s*<Y>([^<]*)</Y>\\s*<Z>([^<]*)</Z>\\s*</${name}>`,
      "u",
    ).exec(xml);
    assert.ok(match, `${name} is missing from:\n${xml}`);
    return `${match[1]},${match[2]},${match[3]}`;
  };

  assert.equal(vector("CameraViewPoint"), "101,2,3");
  assert.equal(vector("CameraDirection"), "0,0,-1");
  assert.equal(vector("CameraUpVector"), "0,1,0");
  assert.match(xml, /<FieldOfView>60<\/FieldOfView>/u);
  assert.match(xml, /<AspectRatio>1\.777<\/AspectRatio>/u);
  assert.match(
    xml,
    new RegExp(`<VisualizationInfo Guid="${VIEWPOINT_GUID}">`, "u"),
  );
});

test("an orthogonal camera writes ViewToWorldScale, not FieldOfView", () => {
  const xml = viewpointDocument({
    guid: VIEWPOINT_GUID,
    authorization: { viewpoint_actions: [] },
    orthogonal_camera: {
      camera_view_point: { x: 1, y: 2, z: 3 },
      camera_direction: { x: 0, y: 0, z: -1 },
      camera_up_vector: { x: 0, y: 1, z: 0 },
      view_to_world_scale: 12.5,
      aspect_ratio: 1.5,
    },
  });
  assert.match(xml, /<OrthogonalCamera>/u);
  assert.match(xml, /<ViewToWorldScale>12\.5<\/ViewToWorldScale>/u);
  assert.doesNotMatch(xml, /FieldOfView/u);
});

test("a zero coordinate is written, not omitted", () => {
  const xml = viewpointDocument(
    perspectiveViewpoint({
      perspective_camera: {
        camera_view_point: { x: 0, y: 0, z: 0 },
        camera_direction: { x: 0, y: 0, z: -1 },
        camera_up_vector: { x: 0, y: 1, z: 0 },
        field_of_view: 60,
        aspect_ratio: 1,
      },
    }),
  );
  assert.match(
    xml,
    /<CameraViewPoint>\s*<X>0<\/X>\s*<Y>0<\/Y>\s*<Z>0<\/Z>\s*<\/CameraViewPoint>/u,
  );
});

test("lines and clipping planes are written with their own element names", () => {
  const xml = viewpointDocument(
    perspectiveViewpoint({
      lines: [
        { start_point: { x: 1, y: 2, z: 3 }, end_point: { x: 4, y: 5, z: 6 } },
      ],
      clipping_planes: [
        { location: { x: 7, y: 8, z: 9 }, direction: { x: 0, y: 0, z: 1 } },
      ],
    }),
  );
  assert.match(xml, /<Lines>\s*<Line>\s*<StartPoint>/u);
  assert.match(xml, /<EndPoint>/u);
  assert.match(xml, /<ClippingPlanes>\s*<ClippingPlane>\s*<Location>/u);
  assert.match(xml, /<Direction>/u);
});

test("escapes markup characters in text and in attributes", () => {
  const xml = markupDocument(
    topic({
      title: 'Crack & <gap> in "wall"',
      topic_type: 'Issue & "risk"',
      description: "a < b",
    }),
    [],
    [],
  );
  assert.match(xml, /<Title>Crack &amp; &lt;gap&gt; in "wall"<\/Title>/u);
  assert.match(xml, /TopicType="Issue &amp; &quot;risk&quot;"/u);
  assert.match(xml, /<Description>a &lt; b<\/Description>/u);
  // Nothing unescaped survives into the document body.
  assert.doesNotMatch(xml, /Crack & </u);
});

test("optional fields absent means the elements are absent, not empty", () => {
  const xml = markupDocument(topic(), [], []);
  for (const name of [
    "Description",
    "Priority",
    "Index",
    "AssignedTo",
    "Stage",
    "DueDate",
    "ModifiedDate",
    "ModifiedAuthor",
    "Labels",
    "ReferenceLinks",
    "Comments",
    "Viewpoints",
  ]) {
    assert.doesNotMatch(
      xml,
      new RegExp(`<${name}[ />]`, "u"),
      `${name} is emitted`,
    );
  }
});

test("a viewpoint with no camera emits no camera element", () => {
  const xml = viewpointDocument({
    guid: VIEWPOINT_GUID,
    authorization: { viewpoint_actions: [] },
  });
  assert.doesNotMatch(xml, /Camera/u);
  assert.match(xml, /<VisualizationInfo Guid="[^"]+"\/>/u);
});

test("comments carry their guid, text, and optional viewpoint reference", () => {
  const xml = markupDocument(
    topic(),
    [comment({ viewpoint_guid: VIEWPOINT_GUID, modified_author: "bob" })],
    [],
  );
  assert.match(xml, /<Comments>/u);
  assert.match(xml, /<Comment Guid="6d2ff78d-13d1-46e1-a2df-fd48ee38243a">/u);
  assert.match(xml, /<Comment>A comment\.<\/Comment>/u);
  assert.match(xml, new RegExp(`<Viewpoint Guid="${VIEWPOINT_GUID}"/>`, "u"));
  assert.match(xml, /<ModifiedAuthor>bob<\/ModifiedAuthor>/u);
});

test("extensions writes only the lists the project uses", () => {
  const xml = extensionsDocument(extensions());
  assert.match(
    xml,
    /<TopicTypes>\s*<TopicType>Issue<\/TopicType>\s*<\/TopicTypes>/u,
  );
  assert.match(xml, /<Priorities>\s*<Priority>High<\/Priority>/u);
  assert.match(xml, /<Users>\s*<User>anna\.keller<\/User>/u);
  assert.doesNotMatch(xml, /<Stages/u);
  assert.doesNotMatch(xml, /<TopicLabels/u);
});

test("project.bcfp names the project by attribute", () => {
  const xml = projectDocument(project());
  assert.match(xml, /<ProjectInfo>/u);
  assert.match(xml, /<Project ProjectId="P1">/u);
  assert.match(xml, /<Name>Sample project<\/Name>/u);
});
