import assert from "node:assert/strict";
import test from "node:test";

import type { Matrix4 } from "@spot-demonstrator/spatial-core";

import {
  cameraFromPose,
  readObservation,
  snapshotTypeOf,
  viewpointFromObservation,
} from "./observationViewpoint.js";
import { parseSnapshot } from "./rdfDataset.js";

const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const SPOT = "https://w3id.org/spot#";
const SOSA = "http://www.w3.org/ns/sosa/";
const DCAT = "http://www.w3.org/ns/dcat#";
const BCF = "https://w3id.org/bcfOWL#";
const XSD_DOUBLE = "http://www.w3.org/2001/XMLSchema#double";

const iri = (value: string) => `<${value}>`;
const triple = (subject: string, predicate: string, object: string) =>
  `${iri(subject)} ${iri(predicate)} ${object} .`;
const type = (subject: string, value: string) =>
  triple(subject, RDF_TYPE, iri(value));
const double = (value: string) => `"${value}"^^${iri(XSD_DOUBLE)}`;

/** The Observation shape the Blender export authors, as one picture. */
const authoredPicture = [
  type("urn:pose", `${SPOT}PointSpace`),
  triple("urn:pose", `${SPOT}represents`, iri("urn:capture")),
  type("urn:capture", `${SOSA}Observation`),
  triple("urn:capture", `${BCF}hasFieldOfView`, double("51.28201")),
  triple("urn:capture", `${BCF}hasAspectRatio`, double("1.777778")),
  triple("urn:capture", `${SOSA}hasResult`, iri("urn:snapshot")),
  triple("urn:snapshot", `${DCAT}distribution`, iri("urn:distribution")),
  type("urn:distribution", `${DCAT}Distribution`),
  triple("urn:distribution", `${DCAT}mediaType`, '"image/jpeg"'),
];

const read = (lines: string[], entityId = "urn:pose") =>
  readObservation(parseSnapshot(lines.join("\n")).quads, entityId);

test("reads the optics and the picture an Observation states", () => {
  const capture = read(authoredPicture);
  assert.equal(capture?.observationId, "urn:capture");
  assert.equal(capture?.fieldOfView, 51.28201);
  assert.equal(capture?.aspectRatio, 1.777778);
  assert.equal(capture?.pictureDistributionId, "urn:distribution");
  assert.equal(capture?.pictureMediaType, "image/jpeg");
});

test("finds the picture when it hangs off the pose rather than the result", () => {
  // How the BCF write path cites the bytes: the PointSpace carries the same
  // distribution the Viewpoint's snapshot Dataset does.
  const capture = read([
    type("urn:pose", `${SPOT}PointSpace`),
    triple("urn:pose", `${SPOT}represents`, iri("urn:capture")),
    type("urn:capture", `${SOSA}Observation`),
    triple("urn:capture", `${BCF}hasFieldOfView`, double("60.0")),
    triple("urn:pose", `${DCAT}distribution`, iri("urn:distribution")),
    triple("urn:distribution", `${DCAT}mediaType`, '"image/png"'),
  ]);
  assert.equal(capture?.pictureDistributionId, "urn:distribution");
  assert.equal(capture?.pictureMediaType, "image/png");
});

test("skips a distribution BCF cannot carry as a snapshot", () => {
  const capture = read([
    type("urn:pose", `${SPOT}PointSpace`),
    triple("urn:pose", `${SPOT}represents`, iri("urn:capture")),
    type("urn:capture", `${SOSA}Observation`),
    triple("urn:capture", `${SOSA}hasResult`, iri("urn:snapshot")),
    triple("urn:snapshot", `${DCAT}distribution`, iri("urn:raw")),
    triple("urn:raw", `${DCAT}mediaType`, '"image/x-canon-cr2"'),
    triple("urn:snapshot", `${DCAT}distribution`, iri("urn:jpeg")),
    triple("urn:jpeg", `${DCAT}mediaType`, '"image/jpeg"'),
  ]);
  assert.equal(capture?.pictureDistributionId, "urn:jpeg");
});

test("ignores a space that represents something other than an Observation", () => {
  assert.equal(
    read(
      [
        type("urn:space", `${SPOT}VolumeSpace`),
        triple("urn:space", `${SPOT}represents`, iri("urn:room")),
        type("urn:room", "https://w3id.org/bot#Space"),
      ],
      "urn:space",
    ),
    undefined,
  );
});

test("maps only the media types BCF defines a snapshot for", () => {
  assert.equal(snapshotTypeOf("image/png"), "png");
  assert.equal(snapshotTypeOf("image/jpeg"), "jpg");
  // A parameter on the media type must not defeat the match.
  assert.equal(snapshotTypeOf("image/jpeg; charset=binary"), "jpg");
  assert.equal(snapshotTypeOf("application/pdf"), undefined);
  assert.equal(snapshotTypeOf(undefined), undefined);
});

/**
 * The BCF service builds a pose from a camera with `poseMatrix`. This is that
 * function's basis, restated as a fixture: if the two ever disagree, a
 * Viewpoint made from an Observation points somewhere the picture does not.
 */
function poseMatrix(
  position: [number, number, number],
  direction: [number, number, number],
  up: [number, number, number],
): Matrix4 {
  const norm = (v: number[]): number[] => {
    const length = Math.hypot(v[0]!, v[1]!, v[2]!);
    return [v[0]! / length, v[1]! / length, v[2]! / length];
  };
  const cross = (a: number[], b: number[]): number[] => [
    a[1]! * b[2]! - a[2]! * b[1]!,
    a[2]! * b[0]! - a[0]! * b[2]!,
    a[0]! * b[1]! - a[1]! * b[0]!,
  ];
  const forward = norm(direction);
  const xAxis = norm(cross(forward, up));
  const yAxis = cross(xAxis, forward);
  const zAxis = [-forward[0]!, -forward[1]!, -forward[2]!];
  return [
    xAxis[0]!,
    xAxis[1]!,
    xAxis[2]!,
    0,
    yAxis[0]!,
    yAxis[1]!,
    yAxis[2]!,
    0,
    zAxis[0]!,
    zAxis[1]!,
    zAxis[2]!,
    0,
    position[0],
    position[1],
    position[2],
    1,
  ] as Matrix4;
}

const close = (actual: number[], expected: number[]) => {
  actual.forEach((value, index) =>
    assert.ok(
      Math.abs(value - expected[index]!) < 1e-9,
      `${value} is not ${expected[index]}`,
    ),
  );
};

test("recovers the camera the pose was built from", () => {
  const position: [number, number, number] = [3, -4, 1.6];
  const direction: [number, number, number] = [0, 1, 0];
  const up: [number, number, number] = [0, 0, 1];

  const camera = cameraFromPose(poseMatrix(position, direction, up));

  close(camera.position, position);
  close(camera.direction, direction);
  close(camera.up, up);
});

test("recovers a camera whose pose carries roll", () => {
  // A hand-held picture is rarely level, and the roll is baked into the
  // pose. Reading the basis rather than assuming +Z up is what keeps it.
  const position: [number, number, number] = [1, 2, 3];
  const direction: [number, number, number] = [1, 1, -0.5];
  const up: [number, number, number] = [0.2, 0.1, 1];

  const camera = cameraFromPose(poseMatrix(position, direction, up));

  close(camera.position, position);
  // Direction survives exactly; up is orthogonalized against it, so it is
  // compared by the two invariants that must hold.
  const length = Math.hypot(...direction);
  close(
    camera.direction,
    direction.map((value) => value / length),
  );
  const dot =
    camera.direction[0] * camera.up[0] +
    camera.direction[1] * camera.up[1] +
    camera.direction[2] * camera.up[2];
  assert.ok(Math.abs(dot) < 1e-9, "up must be perpendicular to direction");
  assert.ok(
    Math.abs(Math.hypot(...camera.up) - 1) < 1e-9,
    "up must be a unit vector",
  );
});

test("builds a perspective Viewpoint from an Observation and its pose", () => {
  const capture = read(authoredPicture)!;
  const request = viewpointFromObservation(
    capture,
    poseMatrix([2, 0, 1.5], [0, 1, 0], [0, 0, 1]),
    { snapshotType: "jpg", base64: "QUJD" },
  );

  assert.equal(request.orthogonal_camera, undefined);
  assert.equal(request.perspective_camera?.field_of_view, 51.28201);
  assert.equal(request.perspective_camera?.aspect_ratio, 1.777778);
  assert.deepEqual(request.perspective_camera?.camera_view_point, {
    x: 2,
    y: 0,
    z: 1.5,
  });
  assert.deepEqual(request.perspective_camera?.camera_direction, {
    x: 0,
    y: 1,
    z: 0,
  });
  assert.deepEqual(request.snapshot, {
    snapshot_type: "jpg",
    snapshot_data: "QUJD",
  });
});

test("omits the snapshot when the picture could not be fetched", () => {
  const capture = read(authoredPicture)!;
  const request = viewpointFromObservation(
    capture,
    poseMatrix([0, 0, 0], [0, 1, 0], [0, 0, 1]),
  );
  assert.equal(request.snapshot, undefined);
  // The camera is what makes a Viewpoint, so it is still written.
  assert.ok(request.perspective_camera);
});

test("falls back to 16:9 only when no aspect ratio was authored", () => {
  const capture = read([
    type("urn:pose", `${SPOT}PointSpace`),
    triple("urn:pose", `${SPOT}represents`, iri("urn:capture")),
    type("urn:capture", `${SOSA}Observation`),
    triple("urn:capture", `${BCF}hasFieldOfView`, double("45")),
  ])!;
  const request = viewpointFromObservation(
    capture,
    poseMatrix([0, 0, 0], [0, 1, 0], [0, 0, 1]),
  );
  assert.equal(request.perspective_camera?.aspect_ratio, 16 / 9);
});

test("refuses an Observation that states no field of view", () => {
  const capture = read([
    type("urn:pose", `${SPOT}PointSpace`),
    triple("urn:pose", `${SPOT}represents`, iri("urn:capture")),
    type("urn:capture", `${SOSA}Observation`),
  ])!;
  assert.throws(
    () =>
      viewpointFromObservation(
        capture,
        poseMatrix([0, 0, 0], [0, 1, 0], [0, 0, 1]),
      ),
    /field of view/,
  );
});
