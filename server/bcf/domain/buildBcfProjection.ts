import { DataFactory } from "rdf-data-factory";

import { normalizeScene } from "@spot-demonstrator/spatial-core";
import {
  indexReifiers,
  readCommentEvents,
  readComments,
  readExtensions,
  readProjects,
  readSpatialFrames,
  readTopicEvents,
  readTopics,
  readViewpoints,
  resolveViewpointPoses,
  type BcfComment,
  type BcfProject,
  type BcfTopic,
  type BcfViewpoint,
  type BcfViewpointReframeSource,
  type SpatialFrame,
} from "#shared/bcf-projection/index.js";

import { buildWriteContext } from "./writeContext.js";
import type { IngestResult } from "./ingest.js";
import {
  commentKey,
  topicKey,
  viewpointKey,
  type BcfProjection,
} from "./projection.js";

const factory = new DataFactory();

function namedNodeTerm(iri: string) {
  return factory.namedNode(iri);
}

function groupBy<T>(
  items: readonly T[],
  key: (item: T) => string,
): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}

type Store = IngestResult["store"];

function topicIndexes(topics: readonly BcfTopic[]) {
  return {
    topicsByProject: groupBy(topics, (topic) => topic.projectId),
    topicByGuid: new Map<string, BcfTopic>(
      topics.map((topic) => [topicKey(topic.projectId, topic.guid), topic]),
    ),
  };
}

function commentIndexes(comments: readonly BcfComment[]) {
  return {
    commentsByTopic: groupBy(comments, (comment) =>
      topicKey(comment.projectId, comment.topicGuid),
    ),
    commentByGuid: new Map<string, BcfComment>(
      comments.map((comment) => [
        commentKey(comment.projectId, comment.topicGuid, comment.guid),
        comment,
      ]),
    ),
  };
}

function keyOfViewpoint(viewpoint: BcfViewpoint): string {
  return viewpointKey(viewpoint.projectId, viewpoint.topicGuid, viewpoint.guid);
}

function viewpointIndexes(viewpoints: readonly BcfViewpoint[]) {
  return {
    viewpointsByTopic: groupBy(viewpoints, (viewpoint) =>
      topicKey(viewpoint.projectId, viewpoint.topicGuid),
    ),
    viewpointByGuid: new Map<string, BcfViewpoint>(
      viewpoints.map((viewpoint) => [keyOfViewpoint(viewpoint), viewpoint]),
    ),
  };
}

/**
 * The reframe sources, re-keyed from `resourceIri` to `ViewpointKey`, as
 * every other Viewpoint-scoped map here. A Viewpoint without a resolved pose
 * (a snapshot-only Viewpoint) has no source and is absent from this map.
 */
function reframeSourcesOf(
  viewpoints: readonly BcfViewpoint[],
  reframeSources: ReadonlyMap<string, BcfViewpointReframeSource>,
): Map<string, BcfViewpointReframeSource> {
  const byViewpoint = new Map<string, BcfViewpointReframeSource>();
  for (const viewpoint of viewpoints) {
    const source = reframeSources.get(viewpoint.resourceIri);
    if (source) byViewpoint.set(keyOfViewpoint(viewpoint), source);
  }
  return byViewpoint;
}

/**
 * The candidate `?frame=` values of each Project: every space that could be
 * resolved into its reference space. Built once per Project, so the export
 * route and `/frames` both do a map lookup instead of resolving on request.
 */
function spatialFramesOf(
  store: Store,
  projects: readonly BcfProject[],
  scene: ReturnType<typeof normalizeScene>,
): Map<string, ReadonlyMap<string, SpatialFrame | Error>> {
  const byProject = new Map<
    string,
    ReadonlyMap<string, SpatialFrame | Error>
  >();
  for (const project of projects) {
    if (!project.referenceSpaceIri) continue;
    byProject.set(
      project.projectId,
      readSpatialFrames(store, project.referenceSpaceIri, scene),
    );
  }
  return byProject;
}

/**
 * The indexes of the Event Service. It reads provenance, so its indexes are
 * built with everything else rather than scanned per request. Both readers
 * already sort by date, and grouping preserves that order. One scan of every
 * reifier serves both collections.
 */
function eventIndexes(store: Store) {
  const reifierIndex = indexReifiers(store);
  const topicEvents = readTopicEvents(store, reifierIndex);
  const commentEvents = readCommentEvents(store, reifierIndex);
  return {
    topicEventsByProject: groupBy(topicEvents, (event) => event.projectId),
    topicEventsByTopic: groupBy(topicEvents, (event) =>
      topicKey(event.projectId, event.topicGuid),
    ),
    commentEventsByProject: groupBy(commentEvents, (event) => event.projectId),
    commentEventsByComment: groupBy(commentEvents, (event) =>
      commentKey(event.projectId, event.topicGuid, event.commentGuid as string),
    ),
  };
}

/**
 * The Viewpoints that failed to project, keyed as a served one is, so the
 * route can tell "exists but broken" (502) from "not there" (404).
 */
function invalidViewpointsOf(
  store: Store,
  failures: ReadonlyMap<string, Error>,
  projects: readonly BcfProject[],
): Map<string, string> {
  const projectIriToId = new Map(
    projects.map((project) => [project.resourceIri, project.projectId]),
  );
  const invalid = new Map<string, string>();
  const unlocatableFailures: string[] = [];
  for (const [resourceIri, error] of failures) {
    const located = locateViewpoint(store, resourceIri, projectIriToId);
    if (!located) {
      // The Viewpoint cannot even be addressed, so no route can report it.
      // Dropping it silently would turn a broken Viewpoint into an empty
      // collection, so it is recorded for /health instead.
      unlocatableFailures.push(`${resourceIri}: ${error.message}`);
      continue;
    }
    invalid.set(
      viewpointKey(located.projectId, located.topicGuid, located.guid),
      error.message,
    );
  }
  return invalid;
}

/**
 * Turns one ingest into the materialized read model.
 *
 * Every transformation chain is composed here, once. After this function
 * returns, the caller drops the store: the projection holds only flat
 * objects (plus the per-Viewpoint reframe sources and the frame table, both
 * needed only by the frame-parametric `.bcfzip` export), so nothing
 * downstream can accidentally re-enter RDF.
 */
export function buildBcfProjection(ingest: IngestResult): BcfProjection {
  const started = performance.now();
  const { store } = ingest;
  // Built once and shared: `resolveViewpointPoses` needs it to resolve
  // camera poses, and `readSpatialFrames` needs the same normalization to
  // resolve frame candidates.
  const scene = normalizeScene(store);
  // One pass over the scene resolves every camera pose into its project
  // reference space, in bulk per reference space.
  const { resolved, failed } = resolveViewpointPoses({ store, scene });
  const {
    viewpoints,
    failed: viewpointFailures,
    reframeSources,
  } = readViewpoints(store, resolved, failed);
  const projects = readProjects(store);
  const indexes = {
    ingestTimeMs: ingest.ingestTimeMs,
    sources: ingest.snapshots,
    totalQuadCount: ingest.totalQuadCount,
    collidingSubjectCount: ingest.collidingSubjectCount,
    projectsById: new Map(
      projects.map((project) => [project.projectId, project]),
    ),
    projectOrder: projects.map((project) => project.projectId),
    ...topicIndexes(readTopics(store)),
    ...commentIndexes(readComments(store)),
    ...viewpointIndexes(viewpoints),
    extensionsByProject: new Map(
      projects.map((project) => [
        project.projectId,
        readExtensions(store, project.resourceIri),
      ]),
    ),
    ...eventIndexes(store),
    // Reads need extension labels; writes need the concept IRIs behind them.
    writeContextByProject: buildWriteContext(store, projects),
    invalidViewpoints: invalidViewpointsOf(store, viewpointFailures, projects),
    reframeSourcesByViewpoint: reframeSourcesOf(viewpoints, reframeSources),
    spatialFramesByProject: spatialFramesOf(store, projects, scene),
  };
  return {
    builtAt: new Date().toISOString(),
    buildTimeMs: performance.now() - started,
    ...indexes,
  };
}

/**
 * Finds the BCF coordinates of a Viewpoint that failed to project.
 *
 * The Viewpoint could not be built, but it still needs an addressable key so a
 * request for it reports a failure instead of a silent 404.
 */
function locateViewpoint(
  store: IngestResult["store"],
  resourceIri: string,
  projectIriToId: ReadonlyMap<string, string>,
): { projectId: string; topicGuid: string; guid: string } | undefined {
  const identifier = (subject: string): string | undefined =>
    store
      .getQuads(
        namedNodeTerm(subject),
        namedNodeTerm("http://purl.org/dc/terms/identifier"),
        null,
        null,
      )
      .find((quad) => quad.object.termType === "Literal")?.object.value;

  const objectIri = (subject: string, predicate: string): string | undefined =>
    store
      .getQuads(namedNodeTerm(subject), namedNodeTerm(predicate), null, null)
      .find((quad) => quad.object.termType === "NamedNode")?.object.value;

  const guid = identifier(resourceIri);
  const topicIri = objectIri(resourceIri, "https://w3id.org/bcfOWL#hasTopic");
  const projectIri =
    objectIri(resourceIri, "https://w3id.org/bcfOWL#hasProject") ??
    (topicIri
      ? objectIri(topicIri, "https://w3id.org/bcfOWL#hasProject")
      : undefined);
  if (!guid || !topicIri || !projectIri) return undefined;

  const topicGuid = identifier(topicIri);
  const projectId = projectIriToId.get(projectIri);
  if (!topicGuid || !projectId) return undefined;

  return { projectId, topicGuid, guid };
}
