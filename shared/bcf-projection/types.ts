/**
 * BCF domain types.
 *
 * These follow the pinned buildingSMART contract in `contracts/bcf-api` field
 * for field, including which fields are optional. The service serializes them
 * directly, so a change here changes the wire format.
 */

export interface BcfPoint {
  x: number;
  y: number;
  z: number;
}

export interface BcfLine {
  startPoint: BcfPoint;
  endPoint: BcfPoint;
}

export interface BcfClippingPlane {
  location: BcfPoint;
  direction: BcfPoint;
}

export interface BcfBitmap {
  bitmapType: "jpg" | "png";
  location: BcfPoint;
  normal: BcfPoint;
  up: BcfPoint;
  height: number;
  guid?: string;
}

interface BcfCameraBase {
  cameraViewPoint: BcfPoint;
  cameraDirection: BcfPoint;
  cameraUpVector: BcfPoint;
  aspectRatio: number;
}

export type BcfCameraProjection = "perspective" | "orthogonal";

export type BcfCamera =
  | (BcfCameraBase & {
      projection: "perspective";
      fieldOfView: number;
    })
  | (BcfCameraBase & {
      projection: "orthogonal";
      viewToWorldScale: number;
    });

export interface BcfViewpoint {
  resourceIri: string;
  projectId: string;
  topicGuid: string;
  guid: string;
  lines: BcfLine[];
  clippingPlanes: BcfClippingPlane[];
  bitmaps: BcfBitmap[];
  camera?: BcfCamera;
  index?: number;
  snapshotType?: "jpg" | "png";
  /**
   * Where the snapshot bytes are. BCF serves the image from its own endpoint;
   * carrying the graph's URL is what lets that endpoint point at the file
   * instead of holding a second copy of it.
   */
  snapshotUrl?: string;
}

export interface BcfProject {
  projectId: string;
  name: string;
  resourceIri: string;
  referenceSpaceIri?: string;
}

export interface BcfTopic {
  resourceIri: string;
  projectId: string;
  guid: string;
  title: string;
  creationDate: string;
  creationAuthor: string;
  topicType?: string;
  topicStatus?: string;
  referenceLinks: string[];
  priority?: string;
  index?: number;
  labels: string[];
  assignedTo?: string;
  stage?: string;
  description?: string;
  dueDate?: string;
  /** Derived from the latest revision activity, never asserted. */
  modifiedDate?: string;
  modifiedAuthor?: string;
}

export interface BcfComment {
  resourceIri: string;
  projectId: string;
  topicGuid: string;
  guid: string;
  date: string;
  author: string;
  comment: string;
  viewpointGuid?: string;
  modifiedDate?: string;
  modifiedAuthor?: string;
}

/**
 * One action inside an event, as the contract's `event_action` schema.
 *
 * `value` is absent rather than null when the action has none. A creation has
 * nothing to report a value for, and the schema marks the field nullable, so
 * omitting it is valid and keeps the response consistent with every other
 * optional BCF field this projection produces.
 */
export interface BcfEventAction {
  type: string;
  value?: string;
}

/**
 * A BCF event, derived from statement provenance rather than asserted.
 *
 * `commentGuid` is present exactly for Comment events, which is what decides
 * whether the response serializes as `comment_event_GET` or `topic_event_GET`.
 */
export interface BcfEvent {
  projectId: string;
  topicGuid: string;
  commentGuid?: string;
  date: string;
  author: string;
  actions: BcfEventAction[];
}

export interface BcfExtensions {
  topicTypes: string[];
  topicStatuses: string[];
  topicLabels: string[];
  snippetTypes: string[];
  priorities: string[];
  users: string[];
  stages: string[];
}

/**
 * Raw viewpoint geometry in the local frame of its camera pose, before the
 * context matrix is applied.
 */
export interface RawViewpointGeometry {
  lines: Array<{ key: string; startPoint: BcfPoint; endPoint: BcfPoint }>;
  clippingPlanes: Array<{
    key: string;
    location: BcfPoint;
    direction: BcfPoint;
  }>;
  bitmaps: Array<{
    key: string;
    bitmapType: "jpg" | "png";
    location: BcfPoint;
    normal: BcfPoint;
    up: BcfPoint;
    height: number;
    guid?: string;
  }>;
}

export interface BcfViewpointGeometry {
  lines: BcfLine[];
  clippingPlanes: BcfClippingPlane[];
  bitmaps: BcfBitmap[];
}

/** A pose resolved into the reference space of its Project. */
export interface ResolvedPose {
  viewpointIri: string;
  cameraIri: string;
  poseIri: string;
  targetSpaceIri: string;
  /** Pose to reference space. */
  worldMatrix: import("@spot-demonstrator/spatial-core").Matrix4;
  /**
   * `worldMatrix * localMatrix^-1`. Cancels the placement of the pose itself so
   * that viewpoint geometry authored in the local frame lands in the reference
   * space.
   */
  contextMatrix: import("@spot-demonstrator/spatial-core").Matrix4;
}

/**
 * A resolvable spatial frame a `.bcfzip` export can be reframed into.
 *
 * `worldMatrix` maps the frame to the project's reference space, the same
 * direction `ResolvedPose.worldMatrix` uses, so reframing composes with
 * `invertAffineMatrix(frame.worldMatrix)` the same way pose resolution does.
 */
export interface SpatialFrame {
  spaceIri: string;
  /** Frame to reference space. */
  worldMatrix: import("@spot-demonstrator/spatial-core").Matrix4;
  label?: string;
  /** Every asserted RDF class. Do not switch on a single preferred type: a
   * space can be widened to more than one SPOT class (an `EntitySpace`
   * default among them), and only the full array reflects that. */
  types: readonly string[];
}

/**
 * What is needed to re-project one Viewpoint's geometry into a different
 * spatial frame without re-transforming already-projected numbers.
 *
 * Geometry is normalized and decomposed once it is projected (see
 * `projectViewpointGeometry`), which throws away the magnitude and handedness
 * information a second transform would need. Reframing must start over from
 * `raw` with a newly composed context matrix instead.
 */
export interface BcfViewpointReframeSource {
  /** Pose to reference space. Same value as `ResolvedPose.worldMatrix`. */
  worldMatrix: import("@spot-demonstrator/spatial-core").Matrix4;
  /** `worldMatrix * localMatrix^-1`. */
  contextMatrix: import("@spot-demonstrator/spatial-core").Matrix4;
  /** Pre-projection geometry, in the pose's local frame. */
  raw: RawViewpointGeometry;
}

export interface ResolutionOutcome {
  resolved: Map<string, ResolvedPose>;
  /**
   * Fail-closed and isolated per Viewpoint. One unresolvable Viewpoint must not
   * stop the ingest, and must never be served with approximate coordinates.
   */
  failed: Map<string, Error>;
}

/** Raised when graph data cannot produce a valid BCF projection. */
export class BcfProjectionError extends Error {
  override readonly name = "BcfProjectionError";
}
