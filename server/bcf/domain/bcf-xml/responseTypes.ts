/**
 * BCF 3.0 REST response shapes.
 *
 * These are the wire shapes `server/bcf` serves as JSON, and they are the
 * writer's input. One BCF shape in the codebase, not two: an XML export that
 * carried its own parallel model could drift from what the API answers, and the
 * drift would only show up in a foreign tool.
 *
 * The app re-exports these and adds the `to…Response` mappers, which need the
 * projection package. The types themselves need nothing, so they live here and
 * the writer stays free of any dependency on an application.
 */

export interface BcfPoint {
  x: number;
  y: number;
  z: number;
}

export interface BcfProjectResponse {
  project_id: string;
  name: string;
  authorization: { project_actions: string[] };
}

export interface BcfTopicResponse {
  guid: string;
  server_assigned_id: string;
  title: string;
  creation_date: string;
  creation_author: string;
  reference_links: string[];
  labels: string[];
  authorization: { topic_actions: string[] };
  topic_type?: string;
  topic_status?: string;
  priority?: string;
  index?: number;
  assigned_to?: string;
  stage?: string;
  description?: string;
  due_date?: string;
  /** Derived from the latest revision activity, never asserted. */
  modified_date?: string;
  modified_author?: string;
}

export interface BcfCommentResponse {
  guid: string;
  date: string;
  author: string;
  comment: string;
  topic_guid: string;
  authorization: { comment_actions: string[] };
  viewpoint_guid?: string;
  modified_date?: string;
  modified_author?: string;
}

export interface BcfViewpointResponse {
  guid: string;
  authorization: { viewpoint_actions: string[] };
  index?: number;
  perspective_camera?: {
    camera_view_point: BcfPoint;
    camera_direction: BcfPoint;
    camera_up_vector: BcfPoint;
    field_of_view: number;
    aspect_ratio: number;
  };
  orthogonal_camera?: {
    camera_view_point: BcfPoint;
    camera_direction: BcfPoint;
    camera_up_vector: BcfPoint;
    view_to_world_scale: number;
    aspect_ratio: number;
  };
  lines?: Array<{ start_point: BcfPoint; end_point: BcfPoint }>;
  clipping_planes?: Array<{ location: BcfPoint; direction: BcfPoint }>;
  bitmaps?: Array<{
    bitmap_type: "jpg" | "png";
    location: BcfPoint;
    normal: BcfPoint;
    up: BcfPoint;
    height: number;
    guid?: string;
  }>;
  snapshot?: { snapshot_type: "jpg" | "png" };
}

export interface BcfExtensionsResponse {
  topic_type: string[];
  topic_status: string[];
  topic_label: string[];
  snippet_type: string[];
  priority: string[];
  users: string[];
  stage: string[];
  project_actions: string[];
  topic_actions: string[];
  comment_actions: string[];
}
