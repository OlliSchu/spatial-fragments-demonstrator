import type {
  BcfCommentResponse,
  BcfExtensionsResponse,
  BcfProjectResponse,
  BcfTopicResponse,
  BcfViewpointResponse,
} from "./index.js";

/**
 * Fixtures are built in code, as everywhere else in this repository. A file on
 * disk would make a test failure ambiguous between the data and the writer.
 */

export const TOPIC_GUID = "3f21ef1a-91a5-4a33-9b65-e04713e86c71";
export const VIEWPOINT_GUID = "fe1652c8-f2cc-429d-8512-8e22cbaacbb2";
export const COMMENT_GUID = "6d2ff78d-13d1-46e1-a2df-fd48ee38243a";

export function project(): BcfProjectResponse {
  return {
    project_id: "P1",
    name: "Sample project",
    authorization: { project_actions: [] },
  };
}

export function extensions(): BcfExtensionsResponse {
  return {
    topic_type: ["Issue"],
    topic_status: ["Open"],
    topic_label: [],
    snippet_type: [],
    priority: ["High"],
    users: ["anna.keller"],
    stage: [],
    project_actions: [],
    topic_actions: [],
    comment_actions: [],
  };
}

export function topic(
  overrides: Partial<BcfTopicResponse> = {},
): BcfTopicResponse {
  return {
    guid: TOPIC_GUID,
    server_assigned_id: "https://example.org/test#topic",
    title: "Sample topic",
    creation_date: "2025-01-01T09:00:00+01:00",
    creation_author: "anna.keller",
    reference_links: [],
    labels: [],
    authorization: { topic_actions: [] },
    ...overrides,
  };
}

export function comment(
  overrides: Partial<BcfCommentResponse> = {},
): BcfCommentResponse {
  return {
    guid: COMMENT_GUID,
    date: "2025-01-02T09:00:00+01:00",
    author: "anna.keller",
    comment: "A comment.",
    topic_guid: TOPIC_GUID,
    authorization: { comment_actions: [] },
    ...overrides,
  };
}

export function perspectiveViewpoint(
  overrides: Partial<BcfViewpointResponse> = {},
): BcfViewpointResponse {
  return {
    guid: VIEWPOINT_GUID,
    authorization: { viewpoint_actions: [] },
    perspective_camera: {
      camera_view_point: { x: 101, y: 2, z: 3 },
      camera_direction: { x: 0, y: 0, z: -1 },
      camera_up_vector: { x: 0, y: 1, z: 0 },
      field_of_view: 60,
      aspect_ratio: 1.777,
    },
    ...overrides,
  };
}
