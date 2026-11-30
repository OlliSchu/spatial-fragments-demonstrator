// Term IRIs are re-exported so the mutation pipeline writes the same
// vocabulary the projection reads, instead of redeclaring the namespaces.
export * from "./vocabulary.js";
export {
  cameraFromWorldMatrix,
  cameraOfViewpoint,
  projectViewpointGeometry,
  readSpatialFrames,
  reframeViewpoint,
  resolveViewpointPoses,
} from "./resolve.js";
export {
  indexCommentTextAssertions,
  resolveCommentModification,
} from "./comments.js";
export type { CommentAssertionIndex, CommentModification } from "./comments.js";
// The write path indexes the same agent labels the read path displays, so the
// two cannot disagree about which value names a user.
export { agentLabel, agentLabels } from "./graph.js";
export {
  readComments,
  readExtensions,
  readProjects,
  readTopics,
  readViewpoints,
} from "./entities.js";
// The Event Service reads the provenance the mutation pipeline writes. Both
// sides of that contract live in this package so they cannot drift apart.
export { indexReifiers, readCommentEvents, readTopicEvents } from "./events.js";
export type { ReifierIndex } from "./events.js";
export type { ViewpointReadResult } from "./entities.js";
export { BcfProjectionError } from "./types.js";
export type {
  BcfBitmap,
  BcfCamera,
  BcfCameraProjection,
  BcfClippingPlane,
  BcfComment,
  BcfEvent,
  BcfEventAction,
  BcfExtensions,
  BcfLine,
  BcfPoint,
  BcfProject,
  BcfTopic,
  BcfViewpoint,
  BcfViewpointGeometry,
  BcfViewpointReframeSource,
  RawViewpointGeometry,
  ResolutionOutcome,
  ResolvedPose,
  SpatialFrame,
} from "./types.js";
