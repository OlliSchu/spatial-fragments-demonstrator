export interface BcfPointDto {
  x: number;
  y: number;
  z: number;
}

export interface BcfProjectDto {
  project_id: string;
  name: string;
}

export interface BcfTopicDto {
  guid: string;
  server_assigned_id: string;
  title: string;
  reference_links: string[];
  labels?: string[];
  authorization?: { topic_actions: string[] };
  description?: string;
  topic_type?: string;
  topic_status?: string;
  priority?: string;
  stage?: string;
  assigned_to?: string;
  /** Derived from the revision activity; absent until the Topic is edited. */
  modified_date?: string;
  modified_author?: string;
}

export interface BcfCommentDto {
  guid: string;
  author: string;
  date: string;
  comment: string;
  viewpoint_guid?: string;
}

/**
 * A BCF event.
 *
 * The `events` array is the list of actions of one event, which is the
 * contract's naming, not a mistake: one dated, authored entry can report
 * several fields changed by the same edit. `value` is null for a creation.
 */
export interface BcfEventDto {
  topic_guid: string;
  comment_guid?: string;
  date: string;
  author: string;
  events: Array<{ type: string; value: string | null }>;
}

export interface BcfCameraDto {
  camera_view_point: BcfPointDto;
  camera_direction: BcfPointDto;
  camera_up_vector: BcfPointDto;
  aspect_ratio: number;
}

export interface BcfViewpointDto {
  guid: string;
  perspective_camera?: BcfCameraDto & { field_of_view: number };
  orthogonal_camera?: BcfCameraDto & { view_to_world_scale: number };
  lines?: Array<{ start_point: BcfPointDto; end_point: BcfPointDto }>;
  clipping_planes?: Array<{
    location: BcfPointDto;
    direction: BcfPointDto;
  }>;
  bitmaps?: Array<{
    bitmap_type: "jpg" | "png";
    location: BcfPointDto;
    normal: BcfPointDto;
    up: BcfPointDto;
    height: number;
    guid?: string;
  }>;
  snapshot?: { snapshot_type: "jpg" | "png" };
}

/**
 * The values a project permits, and what this deployment can do. The actions
 * advertise capability, not permission: there is no authorization model yet.
 */
export interface BcfExtensionsDto {
  topic_type: string[];
  topic_status: string[];
  topic_label: string[];
  priority: string[];
  users: string[];
  stage: string[];
  project_actions: string[];
  topic_actions: string[];
}

/**
 * Creation request bodies.
 *
 * Extension values are sent as the labels the service showed, not as IRIs. The
 * BCF service resolves them against the project's own extension schema and
 * refuses a value the project does not permit.
 */
export interface CreateTopicDto {
  title: string;
  description?: string;
  topic_type?: string;
  topic_status?: string;
  priority?: string;
  stage?: string;
  labels?: string[];
  assigned_to?: string;
  due_date?: string;
}

/**
 * A Topic edit.
 *
 * Only the keys present are changed. An empty string clears a field, and an
 * absent key leaves it untouched, so a form can submit just what the user
 * altered.
 */
export interface UpdateTopicDto {
  title?: string;
  description?: string;
  topic_type?: string;
  topic_status?: string;
  priority?: string;
  stage?: string;
  labels?: string[];
  assigned_to?: string;
  due_date?: string;
}

export interface CreateCommentDto {
  comment: string;
  viewpoint_guid?: string;
}

export interface CreateViewpointDto {
  perspective_camera?: BcfCameraDto & { field_of_view: number };
  orthogonal_camera?: BcfCameraDto & { view_to_world_scale: number };
  /**
   * The image of the view, carried in the request body as BCF 3.0 defines it:
   * `snapshot_data` is bare base64, without a `data:` prefix.
   */
  snapshot?: BcfSnapshotDataDto;
}

export interface BcfSnapshotDataDto {
  snapshot_type: "png" | "jpg";
  snapshot_data: string;
}

export interface GraphHealthDto {
  datasetId: string;
  datasetDigest: string;
}

export interface BcfHealthDto {
  sources: Array<{ datasetId: string; datasetDigest: string }>;
}
