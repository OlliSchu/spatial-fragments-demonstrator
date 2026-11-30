/**
 * An authored Observation, as the source of a BCF Viewpoint.
 *
 * A picture taken on site is already everything a Viewpoint is: a camera
 * that stood somewhere, pointed somewhere, with a known lens, and an image of
 * what it saw. The graph records that as a `sosa:Observation` — the capture
 * event, carrying the optics — located by a `spot:PointSpace` that
 * `spot:represents` it, with the picture hanging off `sosa:hasResult` or off
 * the pose's own `dcat:distribution`.
 *
 * BCF wants the same facts in its own vocabulary. Nothing here invents
 * anything: every value is read from what was authored, and an Observation that
 * does not state enough to be a camera is refused rather than defaulted, so a
 * Viewpoint never claims a framing the camera did not have.
 */

import type { Quad } from "@rdfjs/types";
import type { Matrix4 } from "@spot-demonstrator/spatial-core";
import { normalizeVector } from "@spot-demonstrator/spatial-core";

import { objectValues } from "./rdfDataset.js";
import {
  BCF_HAS_ASPECT_RATIO,
  BCF_HAS_FIELD_OF_VIEW,
  DCAT_DISTRIBUTION,
  DCAT_MEDIA_TYPE,
  RDF_TYPE,
  SOSA_HAS_RESULT,
  SOSA_OBSERVATION,
  SOSA_SAMPLE,
  SPOT_REPRESENTS,
} from "./vocabulary.js";
import type { CreateViewpointDto } from "./bcfDtos.js";

/** What an Entity Space's Observation states, once it has been read. */
export interface ObservationCapture {
  /** The `sosa:Observation` itself. */
  observationId: string;
  /** Degrees, from `bcfOWL:hasFieldOfView`. */
  fieldOfView?: number;
  /** From `bcfOWL:hasAspectRatio`. */
  aspectRatio?: number;
  /** The picture's `dcat:Distribution`, when one was authored. */
  pictureDistributionId?: string;
  /** The media type of that distribution. */
  pictureMediaType?: string;
}

const IMAGE_MEDIA_TYPES = new Map<string, "png" | "jpg">([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/jpg", "jpg"],
]);

/** The BCF snapshot type a media type maps to, or nothing if BCF has none. */
export function snapshotTypeOf(
  mediaType: string | undefined,
): "png" | "jpg" | undefined {
  if (!mediaType) return undefined;
  return IMAGE_MEDIA_TYPES.get(mediaType.split(";")[0]!.trim().toLowerCase());
}

function numeric(values: string[]): number | undefined {
  for (const value of values) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

/**
 * Reads the Observation an Entity Space stands for.
 *
 * The picture is looked for in both places it is legitimately authored: on the
 * Observation's `sosa:hasResult` — which is where the capture says what it
 * produced — and on the pose space itself, which is how the Blender export and
 * the BCF write path both cite the bytes. The result is preferred, because it
 * is the statement about the capture rather than about the marker.
 *
 * `undefined` when the space represents nothing that is an Observation. That is
 * not an error: most Entity Spaces are rooms and walls, and asking them for a
 * camera is a question they are entitled not to answer.
 */
export function readObservation(
  quads: Quad[],
  entityId: string,
): ObservationCapture | undefined {
  const observationId = objectValues(quads, entityId, SPOT_REPRESENTS).find(
    (referent) => {
      const types = objectValues(quads, referent, RDF_TYPE);
      return types.includes(SOSA_OBSERVATION) || types.includes(SOSA_SAMPLE);
    },
  );
  if (!observationId) return undefined;

  const distributions = [
    ...objectValues(quads, observationId, SOSA_HAS_RESULT).flatMap((result) =>
      objectValues(quads, result, DCAT_DISTRIBUTION),
    ),
    ...objectValues(quads, entityId, DCAT_DISTRIBUTION),
  ];
  // The first distribution BCF can actually carry, rather than the first one
  // authored: a capture may cite a RAW original beside the JPEG, and only the
  // latter can become a snapshot.
  const picture = distributions.find((distribution) =>
    snapshotTypeOf(objectValues(quads, distribution, DCAT_MEDIA_TYPE)[0]),
  );

  return {
    observationId,
    ...maybe(
      "fieldOfView",
      numeric(objectValues(quads, observationId, BCF_HAS_FIELD_OF_VIEW)),
    ),
    ...maybe(
      "aspectRatio",
      numeric(objectValues(quads, observationId, BCF_HAS_ASPECT_RATIO)),
    ),
    ...maybe("pictureDistributionId", picture),
    ...maybe(
      "pictureMediaType",
      picture ? objectValues(quads, picture, DCAT_MEDIA_TYPE)[0] : undefined,
    ),
  };
}

function maybe<K extends string, V>(
  key: K,
  value: V | undefined,
): Record<K, V> | Record<string, never> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, V>);
}

/**
 * The camera coordinates a pose matrix stands for.
 *
 * This is `cameraFromWorldMatrix` in `bcf-projection`, and the inverse of
 * `poseMatrix` in the BCF service. It is repeated here rather than imported
 * because the viewer must not depend on a service's internals, but the
 * convention it decodes is the shared one: the camera looks along -Z and up is
 * +Y, so column 2 negated is the direction and column 1 is the up vector.
 *
 * Reading the basis from the matrix rather than assuming an axis is what makes
 * this work for an Observation authored in Blender, where the roll of the
 * camera is baked into the pose.
 */
export function cameraFromPose(matrix: Matrix4): {
  position: [number, number, number];
  direction: [number, number, number];
  up: [number, number, number];
} {
  const direction = normalizeVector([-matrix[8], -matrix[9], -matrix[10]]);
  const up = normalizeVector([matrix[4], matrix[5], matrix[6]]);
  return {
    position: [matrix[12], matrix[13], matrix[14]],
    direction: [direction.x, direction.y, direction.z],
    up: [up.x, up.y, up.z],
  };
}

/**
 * BCF's default aspect ratio when an Observation does not state one.
 *
 * 16:9 is what every camera in the authored datasets records, and a Viewpoint
 * must carry some ratio to be valid. Used only as a last resort — an authored
 * value always wins.
 */
const FALLBACK_ASPECT_RATIO = 16 / 9;

/**
 * Turns a located Observation into a BCF Viewpoint create request.
 *
 * The camera is always perspective: a picture is taken through a lens, and
 * an orthographic projection would describe a drawing rather than a capture.
 *
 * A field of view is required and never guessed. Without it the request would
 * assert a framing the Observation does not have, and a Viewpoint that reframes
 * someone's picture is worse than one that was never made — so this refuses
 * and says which Observation is incomplete.
 *
 * The pose must already be expressed in the Project reference Asset Space, for
 * the same reason `viewpointFromViewport` requires it: BCF camera coordinates
 * are defined in that frame.
 */
export function viewpointFromObservation(
  capture: ObservationCapture,
  worldMatrix: Matrix4,
  snapshot?: { snapshotType: "png" | "jpg"; base64: string },
): CreateViewpointDto {
  if (capture.fieldOfView === undefined) {
    throw new Error(
      "This Observation does not state a field of view, so it cannot become a Viewpoint camera.",
    );
  }
  const { position, direction, up } = cameraFromPose(worldMatrix);
  return {
    perspective_camera: {
      camera_view_point: dtoPoint(position),
      camera_direction: dtoPoint(direction),
      camera_up_vector: dtoPoint(up),
      aspect_ratio: capture.aspectRatio ?? FALLBACK_ASPECT_RATIO,
      field_of_view: capture.fieldOfView,
    },
    ...(snapshot
      ? {
          snapshot: {
            snapshot_type: snapshot.snapshotType,
            snapshot_data: snapshot.base64,
          },
        }
      : {}),
  };
}

function dtoPoint(value: [number, number, number]) {
  return { x: value[0], y: value[1], z: value[2] };
}
