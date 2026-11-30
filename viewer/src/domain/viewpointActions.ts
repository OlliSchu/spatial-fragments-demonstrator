import type { Quad } from "@rdfjs/types";

import { objectValues } from "./rdfDataset.js";
import type {
  BcfHealthDto,
  BcfPointDto,
  BcfViewpointDto,
  CreateViewpointDto,
  GraphHealthDto,
} from "./bcfDtos.js";
import {
  BCF_HAS_ORTHOGONAL_CAMERA,
  BCF_HAS_PERSPECTIVE_CAMERA,
  DCTERMS_IDENTIFIER,
  SPOT_REPRESENTS,
} from "./vocabulary.js";
import type {
  SpatialContext,
  ViewerCameraState,
  ViewportState,
} from "./types.js";

const point = ({ x, y, z }: BcfPointDto): [number, number, number] => [x, y, z];

export function assertMatchingDigests(
  graph: GraphHealthDto,
  bcf: BcfHealthDto,
): void {
  if (
    !bcf.sources.some(
      (source) =>
        source.datasetId === graph.datasetId &&
        source.datasetDigest === graph.datasetDigest,
    )
  ) {
    throw new Error(
      "Viewpoint playback is blocked because the Graph Gateway and BCF service snapshots do not match.",
    );
  }
}

export function viewpointCameraEntity(
  quads: Quad[],
  viewpointGuid: string,
): string | undefined {
  const viewpoint = quads.find(
    (quad) =>
      quad.predicate.value === DCTERMS_IDENTIFIER &&
      quad.object.value === viewpointGuid,
  )?.subject.value;
  if (!viewpoint) return undefined;
  const camera =
    objectValues(quads, viewpoint, BCF_HAS_PERSPECTIVE_CAMERA)[0] ??
    objectValues(quads, viewpoint, BCF_HAS_ORTHOGONAL_CAMERA)[0];
  if (!camera) return undefined;
  return quads.find(
    (quad) =>
      quad.predicate.value === SPOT_REPRESENTS && quad.object.value === camera,
  )?.subject.value;
}

export function topicLinkedEntityIds(referenceLinks: string[]): string[] {
  return [...new Set(referenceLinks)];
}

export function viewportFromViewpoint(
  viewpoint: Omit<BcfViewpointDto, "guid"> & { guid?: string },
  cameraEntityId?: string,
): ViewportState {
  if (viewpoint.perspective_camera && viewpoint.orthogonal_camera) {
    throw new Error("The Viewpoint contains two camera projections.");
  }
  const camera = viewpoint.perspective_camera
    ? {
        projection: "perspective" as const,
        position: point(viewpoint.perspective_camera.camera_view_point),
        direction: point(viewpoint.perspective_camera.camera_direction),
        up: point(viewpoint.perspective_camera.camera_up_vector),
        fieldOfView: viewpoint.perspective_camera.field_of_view,
      }
    : viewpoint.orthogonal_camera
      ? {
          projection: "orthographic" as const,
          position: point(viewpoint.orthogonal_camera.camera_view_point),
          direction: point(viewpoint.orthogonal_camera.camera_direction),
          up: point(viewpoint.orthogonal_camera.camera_up_vector),
          viewToWorldScale: viewpoint.orthogonal_camera.view_to_world_scale,
        }
      : undefined;
  return {
    camera,
    lines: (viewpoint.lines ?? []).map((line) => ({
      start: point(line.start_point),
      end: point(line.end_point),
    })),
    clippingPlanes: (viewpoint.clipping_planes ?? []).map((plane) => ({
      location: point(plane.location),
      direction: point(plane.direction),
    })),
    bitmaps: (viewpoint.bitmaps ?? []).map((bitmap) => ({
      location: point(bitmap.location),
      normal: point(bitmap.normal),
      up: point(bitmap.up),
      height: bitmap.height,
      mediaType: `image/${bitmap.bitmap_type === "jpg" ? "jpeg" : "png"}`,
      guid: bitmap.guid,
    })),
    selectedCameraEntityId: cameraEntityId,
  };
}

/**
 * The inverse of `viewportFromViewpoint`: neutral viewer state to a BCF create
 * request.
 *
 * Only the camera and the snapshot are sent. Lines, clipping planes and bitmaps
 * are viewer state that the user did not author here, and sending them would
 * record markup nobody asked for.
 *
 * The snapshot is optional because a caller may have no way to produce one — a
 * headless test, or a browser that cannot encode a canvas. A Viewpoint without
 * an image is still a Viewpoint; the camera is what makes it one.
 *
 * The caller must ensure the state comes from the Project reference Asset
 * Space. BCF camera coordinates are defined in that frame, so capturing while a
 * Document context is active would record coordinates against the wrong
 * reference system.
 */
export function viewpointFromViewport(
  camera: ViewerCameraState,
  snapshot?: { snapshotType: "png" | "jpg"; base64: string },
): CreateViewpointDto {
  if (camera.aspectRatio === undefined) {
    throw new Error("A captured camera needs an aspect ratio.");
  }
  const shared = {
    camera_view_point: dtoPoint(camera.position),
    camera_direction: dtoPoint(camera.direction),
    camera_up_vector: dtoPoint(camera.up),
    aspect_ratio: camera.aspectRatio,
  };
  const image: Pick<CreateViewpointDto, "snapshot"> = snapshot
    ? {
        snapshot: {
          snapshot_type: snapshot.snapshotType,
          snapshot_data: snapshot.base64,
        },
      }
    : {};

  if (camera.projection === "orthographic") {
    if (camera.viewToWorldScale === undefined) {
      throw new Error("An orthographic camera needs a view-to-world scale.");
    }
    return {
      orthogonal_camera: {
        ...shared,
        view_to_world_scale: camera.viewToWorldScale,
      },
      ...image,
    };
  }

  if (camera.fieldOfView === undefined) {
    throw new Error("A perspective camera needs a field of view.");
  }
  return {
    perspective_camera: { ...shared, field_of_view: camera.fieldOfView },
    ...image,
  };
}

function dtoPoint(value: [number, number, number]) {
  return { x: value[0], y: value[1], z: value[2] };
}

export function locateOccurrence(
  context: SpatialContext,
  entityId: string,
): string | undefined {
  return context.occurrences.find((item) => item.entityId === entityId)?.id;
}

export function emptyViewportState(): ViewportState {
  return { lines: [], clippingPlanes: [], bitmaps: [] };
}
