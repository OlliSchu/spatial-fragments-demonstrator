import type {
  BcfComment,
  BcfEvent,
  BcfExtensions,
  BcfProject,
  BcfTopic,
  BcfViewpoint,
  BcfViewpointReframeSource,
  SpatialFrame,
} from "#shared/bcf-projection/index.js";

import type { SourceSnapshot } from "./ingest.js";
import type { ProjectWriteContext } from "./writeContext.js";

/**
 * Index keys are project-scoped.
 *
 * A BCF GUID is unique inside its scope, not globally. A flat GUID index would
 * collide as soon as a second source contributes a Topic with the same GUID.
 */
export type TopicKey = string;
export type ViewpointKey = string;
export type CommentKey = string;

/**
 * A separator that cannot appear inside a BCF identifier.
 *
 * A printable separator would let an identifier that contains it forge the key
 * of a different resource. Always build a key with the helpers below.
 */
const KEY_SEPARATOR = "\u0000";

export function topicKey(projectId: string, topicGuid: string): TopicKey {
  return `${projectId}${KEY_SEPARATOR}${topicGuid}`;
}

export function viewpointKey(
  projectId: string,
  topicGuid: string,
  viewpointGuid: string,
): ViewpointKey {
  return `${topicKey(projectId, topicGuid)}${KEY_SEPARATOR}${viewpointGuid}`;
}

export function commentKey(
  projectId: string,
  topicGuid: string,
  commentGuid: string,
): CommentKey {
  return `${topicKey(projectId, topicGuid)}${KEY_SEPARATOR}${commentGuid}`;
}

/** True when a Viewpoint key belongs to the given Topic key. */
export function viewpointKeyBelongsToTopic(
  key: ViewpointKey,
  topic: TopicKey,
): boolean {
  return key.startsWith(`${topic}${KEY_SEPARATOR}`);
}

/**
 * The materialized read model.
 *
 * It holds no scene graph and no RDF store, only flat BCF objects whose
 * coordinates are already absolute. It is immutable: a reload builds a new one
 * and swaps the reference, so an in-flight request keeps a consistent view.
 */
export interface BcfProjection {
  readonly builtAt: string;
  readonly buildTimeMs: number;
  readonly ingestTimeMs: number;
  readonly sources: readonly SourceSnapshot[];
  readonly totalQuadCount: number;
  readonly collidingSubjectCount: number;

  readonly projectsById: ReadonlyMap<string, BcfProject>;
  readonly projectOrder: readonly string[];
  readonly topicsByProject: ReadonlyMap<string, readonly BcfTopic[]>;
  readonly topicByGuid: ReadonlyMap<TopicKey, BcfTopic>;
  readonly commentsByTopic: ReadonlyMap<TopicKey, readonly BcfComment[]>;
  readonly commentByGuid: ReadonlyMap<CommentKey, BcfComment>;
  readonly viewpointsByTopic: ReadonlyMap<TopicKey, readonly BcfViewpoint[]>;
  readonly viewpointByGuid: ReadonlyMap<ViewpointKey, BcfViewpoint>;
  readonly extensionsByProject: ReadonlyMap<string, BcfExtensions>;

  /**
   * Event history, derived from provenance at build time.
   *
   * Deriving it once per reload rather than per request keeps the cost with the
   * rest of the projection: the derivation scans every reifier in the store,
   * which is far too expensive to repeat on each read.
   *
   * Both collections are ordered by date, so a route can slice them directly.
   */
  readonly topicEventsByProject: ReadonlyMap<string, readonly BcfEvent[]>;
  readonly topicEventsByTopic: ReadonlyMap<TopicKey, readonly BcfEvent[]>;
  readonly commentEventsByProject: ReadonlyMap<string, readonly BcfEvent[]>;
  readonly commentEventsByComment: ReadonlyMap<CommentKey, readonly BcfEvent[]>;

  /**
   * Graph identities a write needs: concept IRIs behind extension labels, and
   * the project IRI. Reads never use this.
   */
  readonly writeContextByProject: ReadonlyMap<string, ProjectWriteContext>;

  /**
   * Viewpoints that exist in the graph but cannot be served. They yield 502
   * rather than 404: the resource is real, the projection of it failed.
   */
  readonly invalidViewpoints: ReadonlyMap<ViewpointKey, string>;

  /**
   * What a frame-parametric export needs to re-project a Viewpoint, keyed the
   * same way `viewpointByGuid` is. A Viewpoint without a camera pose (a
   * snapshot-only Viewpoint) has no entry and passes through `?frame=`
   * unchanged.
   */
  readonly reframeSourcesByViewpoint: ReadonlyMap<
    ViewpointKey,
    BcfViewpointReframeSource
  >;

  /**
   * Every spatial frame a `.bcfzip` export can be reframed into, per Project,
   * keyed by space IRI. A value of `Error` records why that space cannot be
   * used as a frame, so the export route can answer 409 instead of silently
   * omitting it from `/frames`.
   */
  readonly spatialFramesByProject: ReadonlyMap<
    string,
    ReadonlyMap<string, SpatialFrame | Error>
  >;
}

export type ReloadReason =
  | { kind: "startup" }
  | { kind: "digest-changed"; sourceIds: readonly string[] }
  | { kind: "manual" };

export interface ProjectionStore {
  current(): BcfProjection;
  /** Builds in parallel and swaps atomically. Concurrent calls coalesce. */
  reload(reason: ReloadReason): Promise<BcfProjection>;
  lastReloadReason(): ReloadReason;
}
