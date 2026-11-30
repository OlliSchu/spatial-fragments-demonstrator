import {
  reframeViewpoint,
  type BcfViewpoint,
  type BcfViewpointReframeSource,
} from "#shared/bcf-projection/index.js";
import {
  toBcfZip,
  type BcfExportTopic,
  type BcfExportViewpoint,
} from "../domain/bcf-xml/index.js";
import type { Matrix4 } from "@spot-demonstrator/spatial-core";

import {
  topicKey,
  viewpointKey,
  type BcfProjection,
} from "../domain/projection.js";
import {
  toBcfCommentResponse,
  toBcfExtensionsResponse,
  toBcfProjectResponse,
  toBcfTopicResponse,
  toBcfViewpointResponse,
  type ServiceCapabilities,
} from "../domain/bcfResponses.js";
import { fetchSnapshot } from "../clients/snapshots.js";

/**
 * Raised when one Viewpoint cannot be reframed.
 *
 * A Viewpoint is data, not decoration: unlike a snapshot that cannot be
 * fetched, a reframe failure fails the whole export rather than silently
 * dropping that Viewpoint. The route maps this to a 502 naming the GUID.
 */
export class ViewpointReframeError extends Error {
  override readonly name = "ViewpointReframeError";
  constructor(
    readonly viewpointGuid: string,
    cause: unknown,
  ) {
    super(
      `Viewpoint ${JSON.stringify(viewpointGuid)} could not be reframed: ${
        cause instanceof Error ? cause.message : String(cause)
      }`,
    );
  }
}

/**
 * A Viewpoint re-expressed in a different spatial frame.
 *
 * Only the camera and the projected geometry change: `reframeViewpoint`
 * re-projects them from the retained pre-projection sources, in one
 * composed step, rather than re-transforming the already-projected numbers
 * on `viewpoint` (see `shared/bcf-projection/resolve.ts`).
 * `fieldOfView` / `viewToWorldScale` / `aspectRatio` are frame-independent
 * and copy verbatim.
 */
function reframeBcfViewpoint(
  viewpoint: BcfViewpoint,
  source: BcfViewpointReframeSource,
  inverseFrameWorld: Matrix4,
): BcfViewpoint {
  const { camera, geometry } = reframeViewpoint(source, inverseFrameWorld);
  return {
    ...viewpoint,
    lines: geometry.lines,
    clippingPlanes: geometry.clippingPlanes,
    bitmaps: geometry.bitmaps,
    ...(viewpoint.camera
      ? {
          camera: {
            ...viewpoint.camera,
            cameraViewPoint: camera.cameraViewPoint,
            cameraDirection: camera.cameraDirection,
            cameraUpVector: camera.cameraUpVector,
          },
        }
      : {}),
  };
}

/**
 * Builds the `.bcfzip` of one Project, optionally reframed into a different
 * spatial frame than the Project's reference space.
 *
 * This is the whole of the export binding: read the projection indexes, map
 * them through the same response mappers the JSON routes use, and hand the
 * result to `domain/bcf-xml/`. The BCF format itself lives in that folder,
 * so nothing about the container is decided here.
 *
 * With no frame the path is unchanged from before frame-parametric export
 * existed, which is what keeps default output byte-identical.
 */
export async function buildProjectExport(
  projection: BcfProjection,
  projectId: string,
  capabilities: ServiceCapabilities,
  fetchImplementation: typeof globalThis.fetch,
  onSnapshotFailure: (message: string) => void,
  frame?: { inverseWorldMatrix: Matrix4 },
): Promise<Uint8Array> {
  const project = projection.projectsById.get(projectId);
  if (!project) {
    throw new Error(`Project ${JSON.stringify(projectId)} is not available.`);
  }

  const topics: BcfExportTopic[] = [];

  for (const topic of projection.topicsByProject.get(projectId) ?? []) {
    const key = topicKey(projectId, topic.guid);
    const viewpoints: BcfExportViewpoint[] = [];

    for (const viewpoint of projection.viewpointsByTopic.get(key) ?? []) {
      let snapshot: BcfExportViewpoint["snapshot"];
      try {
        const fetched = await fetchSnapshot(viewpoint, fetchImplementation);
        if (fetched) {
          snapshot = {
            mediaSuffix: fetched.snapshotType,
            bytes: fetched.bytes,
          };
        }
      } catch (error) {
        // A snapshot that cannot be fetched is left out and the export still
        // succeeds. The image is a convenience; the topics, comments, and
        // cameras are the data, and failing the whole file over one missing
        // picture would deny the caller all of it.
        onSnapshotFailure(
          `bcf-service export skipped the snapshot of Viewpoint ${JSON.stringify(
            viewpoint.guid,
          )}: ${(error as Error).message}`,
        );
      }

      let exportedViewpoint = viewpoint;
      if (frame) {
        // A snapshot-only Viewpoint (no camera, no geometry) has no reframe
        // source and passes through untouched: there is nothing in it that a
        // spatial frame could change.
        const source = projection.reframeSourcesByViewpoint.get(
          viewpointKey(
            viewpoint.projectId,
            viewpoint.topicGuid,
            viewpoint.guid,
          ),
        );
        if (source) {
          try {
            exportedViewpoint = reframeBcfViewpoint(
              viewpoint,
              source,
              frame.inverseWorldMatrix,
            );
          } catch (error) {
            throw new ViewpointReframeError(viewpoint.guid, error);
          }
        }
      }

      viewpoints.push({
        viewpoint: toBcfViewpointResponse(exportedViewpoint),
        ...(snapshot ? { snapshot } : {}),
      });
    }

    topics.push({
      topic: toBcfTopicResponse(topic, capabilities),
      comments: (projection.commentsByTopic.get(key) ?? []).map(
        toBcfCommentResponse,
      ),
      viewpoints,
    });
  }

  const extensions = projection.extensionsByProject.get(projectId);

  return toBcfZip({
    project: toBcfProjectResponse(project, capabilities),
    ...(extensions
      ? { extensions: toBcfExtensionsResponse(extensions, capabilities) }
      : {}),
    topics,
  });
}
