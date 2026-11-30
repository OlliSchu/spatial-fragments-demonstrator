import type {
  BcfComment,
  BcfEvent,
  BcfExtensions,
  BcfProject,
  BcfTopic,
  BcfViewpoint,
} from "#shared/bcf-projection/index.js";
import type {
  BcfCommentResponse,
  BcfExtensionsResponse,
  BcfProjectResponse,
  BcfTopicResponse,
  BcfViewpointResponse,
} from "./bcf-xml/index.js";

/**
 * BCF 3.0 response shapes.
 *
 * Which fields are omitted rather than sent as null or as an empty array is
 * part of the contract, not a formatting detail. The integration tests validate
 * every response against the pinned OpenAPI schema.
 *
 * The interfaces themselves live in `domain/bcf-xml/`, because the XML
 * writer takes them as input and must not depend on the HTTP layer. They are
 * re-exported here so this module stays the one place a binding looks for the
 * BCF wire shapes.
 *
 * There is still no authorization model, so the actions arrays advertise
 * capability rather than permission: they say what this deployment implements,
 * which is what a client needs to decide whether to offer a create control.
 * With the write path disabled they are empty, as before.
 */

/** What the running service can do, per BCF's authorization vocabulary. */
export interface ServiceCapabilities {
  createTopic: boolean;
  updateTopic: boolean;
  createComment: boolean;
  createViewpoint: boolean;
}

export const READ_ONLY_CAPABILITIES: ServiceCapabilities = {
  createTopic: false,
  updateTopic: false,
  createComment: false,
  createViewpoint: false,
};

function projectActions(capabilities: ServiceCapabilities): string[] {
  return capabilities.createTopic ? ["createTopic"] : [];
}

function topicActions(capabilities: ServiceCapabilities): string[] {
  // "update" is BCF's own term for editing a Topic; see the PUT description in
  // the pinned contract.
  return [
    ...(capabilities.updateTopic ? ["update"] : []),
    ...(capabilities.createComment ? ["createComment"] : []),
    ...(capabilities.createViewpoint ? ["createViewpoint"] : []),
  ];
}

export type {
  BcfCommentResponse,
  BcfExtensionsResponse,
  BcfProjectResponse,
  BcfTopicResponse,
  BcfViewpointResponse,
};

export function toBcfProjectResponse(
  project: BcfProject,
  capabilities: ServiceCapabilities = READ_ONLY_CAPABILITIES,
): BcfProjectResponse {
  return {
    project_id: project.projectId,
    name: project.name,
    authorization: { project_actions: projectActions(capabilities) },
  };
}

export function toBcfTopicResponse(
  topic: BcfTopic,
  capabilities: ServiceCapabilities = READ_ONLY_CAPABILITIES,
): BcfTopicResponse {
  return {
    guid: topic.guid,
    server_assigned_id: topic.resourceIri,
    title: topic.title,
    creation_date: topic.creationDate,
    creation_author: topic.creationAuthor,
    reference_links: topic.referenceLinks,
    labels: topic.labels,
    authorization: { topic_actions: topicActions(capabilities) },
    ...(topic.topicType ? { topic_type: topic.topicType } : {}),
    ...(topic.topicStatus ? { topic_status: topic.topicStatus } : {}),
    ...(topic.priority ? { priority: topic.priority } : {}),
    ...(topic.index !== undefined ? { index: topic.index } : {}),
    ...(topic.assignedTo ? { assigned_to: topic.assignedTo } : {}),
    ...(topic.stage ? { stage: topic.stage } : {}),
    ...(topic.description ? { description: topic.description } : {}),
    ...(topic.dueDate ? { due_date: topic.dueDate } : {}),
    ...(topic.modifiedDate ? { modified_date: topic.modifiedDate } : {}),
    ...(topic.modifiedAuthor ? { modified_author: topic.modifiedAuthor } : {}),
  };
}

export function toBcfCommentResponse(comment: BcfComment): BcfCommentResponse {
  return {
    guid: comment.guid,
    date: comment.date,
    author: comment.author,
    comment: comment.comment,
    topic_guid: comment.topicGuid,
    authorization: { comment_actions: [] },
    ...(comment.viewpointGuid ? { viewpoint_guid: comment.viewpointGuid } : {}),
    ...(comment.modifiedDate ? { modified_date: comment.modifiedDate } : {}),
    ...(comment.modifiedAuthor
      ? { modified_author: comment.modifiedAuthor }
      : {}),
  };
}

export function toBcfViewpointResponse(
  viewpoint: BcfViewpoint,
): BcfViewpointResponse {
  return {
    guid: viewpoint.guid,
    authorization: { viewpoint_actions: [] },
    ...(viewpoint.index !== undefined ? { index: viewpoint.index } : {}),
    ...(viewpoint.camera?.projection === "perspective"
      ? {
          perspective_camera: {
            camera_view_point: viewpoint.camera.cameraViewPoint,
            camera_direction: viewpoint.camera.cameraDirection,
            camera_up_vector: viewpoint.camera.cameraUpVector,
            field_of_view: viewpoint.camera.fieldOfView,
            aspect_ratio: viewpoint.camera.aspectRatio,
          },
        }
      : {}),
    ...(viewpoint.camera?.projection === "orthogonal"
      ? {
          orthogonal_camera: {
            camera_view_point: viewpoint.camera.cameraViewPoint,
            camera_direction: viewpoint.camera.cameraDirection,
            camera_up_vector: viewpoint.camera.cameraUpVector,
            view_to_world_scale: viewpoint.camera.viewToWorldScale,
            aspect_ratio: viewpoint.camera.aspectRatio,
          },
        }
      : {}),
    ...(viewpoint.lines.length > 0
      ? {
          lines: viewpoint.lines.map((line) => ({
            start_point: line.startPoint,
            end_point: line.endPoint,
          })),
        }
      : {}),
    ...(viewpoint.clippingPlanes.length > 0
      ? { clipping_planes: viewpoint.clippingPlanes }
      : {}),
    ...(viewpoint.bitmaps.length > 0
      ? {
          bitmaps: viewpoint.bitmaps.map((bitmap) => ({
            bitmap_type: bitmap.bitmapType,
            location: bitmap.location,
            normal: bitmap.normal,
            up: bitmap.up,
            height: bitmap.height,
            ...(bitmap.guid ? { guid: bitmap.guid } : {}),
          })),
        }
      : {}),
    ...(viewpoint.snapshotType
      ? { snapshot: { snapshot_type: viewpoint.snapshotType } }
      : {}),
  };
}

/**
 * A Topic event, as `topic_event_GET`.
 *
 * The array of actions is called `events` on the wire even though the object
 * itself is one event. That naming is the contract's, not a mistake here: the
 * schema's example shows one dated, authored entry whose `events` array lists
 * what changed.
 */
export interface BcfTopicEventResponse {
  topic_guid: string;
  date: string;
  author: string;
  events: Array<{ type: string; value: string | null }>;
}

export interface BcfCommentEventResponse extends BcfTopicEventResponse {
  comment_guid: string;
}

/**
 * `value` is sent as an explicit null when the action has none.
 *
 * The schema marks it nullable and the contract's own `comment_created`
 * example sends `"value": null`, so a client can read the key unconditionally.
 * This is the one place the service prefers null over omission.
 */
function eventActions(
  event: BcfEvent,
): Array<{ type: string; value: string | null }> {
  return event.actions.map((action) => ({
    type: action.type,
    value: action.value ?? null,
  }));
}

export function toBcfTopicEventResponse(
  event: BcfEvent,
): BcfTopicEventResponse {
  return {
    topic_guid: event.topicGuid,
    date: event.date,
    author: event.author,
    events: eventActions(event),
  };
}

export function toBcfCommentEventResponse(
  event: BcfEvent,
): BcfCommentEventResponse {
  return {
    comment_guid: event.commentGuid as string,
    topic_guid: event.topicGuid,
    date: event.date,
    author: event.author,
    events: eventActions(event),
  };
}

export function toBcfExtensionsResponse(
  extensions: BcfExtensions,
  capabilities: ServiceCapabilities = READ_ONLY_CAPABILITIES,
): BcfExtensionsResponse {
  return {
    topic_type: extensions.topicTypes,
    topic_status: extensions.topicStatuses,
    topic_label: extensions.topicLabels,
    snippet_type: extensions.snippetTypes,
    priority: extensions.priorities,
    users: extensions.users,
    stage: extensions.stages,
    project_actions: projectActions(capabilities),
    topic_actions: topicActions(capabilities),
    // Editing an existing Comment is not implemented, so no comment action is
    // advertised even when creation is available.
    comment_actions: [],
  };
}
