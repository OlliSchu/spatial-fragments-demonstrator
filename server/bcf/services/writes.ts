/**
 * The BCF creations and the Topic update.
 *
 * Each write follows the same three steps: turn the request into a SPARQL
 * Update, send it to the gateway, then reload the projection before
 * answering.
 *
 * The reload is what makes a create observable. This service answers from a
 * materialized projection refreshed by a digest poll, so without an explicit
 * reload a client could create a Topic and not find it on the next read. The
 * reload rebuilds in full before the reference moves, so a concurrent reader
 * sees either the old projection or the new one.
 */
import type {
  BcfComment,
  BcfTopic,
  BcfViewpoint,
} from "#shared/bcf-projection/index.js";

import type { GatewayWriteClient } from "../clients/gatewayClient.js";
import { loadBcfUpdateTemplates } from "../clients/bcfUpdateTemplates.js";
import { BcfError } from "../domain/bcfError.js";
import { mintRelated, mintResource } from "../domain/mintIri.js";
import {
  commentKey,
  topicKey,
  viewpointKey,
  type BcfProjection,
  type ProjectionStore,
} from "../domain/projection.js";
import { findViewpoint, requireProject } from "../domain/projectionLookup.js";
import {
  buildCommentCommand,
  buildTopicCommand,
  buildTopicUpdateCommand,
  buildViewpointCommand,
  type BcfUpdateTemplates,
} from "../domain/updateCommands.js";
import type { ProjectWriteContext } from "../domain/writeContext.js";
import type { ActorPool } from "./actors.js";

export { MutationRefused } from "../clients/gatewayClient.js";

export interface WriteConfiguration {
  store: ProjectionStore;
  gateway: GatewayWriteClient;
  actors: ActorPool;
  /** Base IRI for minted resources; normally the gateway's PUBLIC_BASE_IRI. */
  baseIri: string;
  now?: () => Date;
}

interface WriteDependencies extends WriteConfiguration {
  templates: BcfUpdateTemplates;
}

export function prepareWrites(
  configuration: WriteConfiguration,
): WriteDependencies {
  return { ...configuration, templates: loadBcfUpdateTemplates() };
}

/** One write request: the project, the user, and the JSON body. */
export interface WriteInput {
  projectId: string;
  /** The user that `Authorization: Bearer <user>` names, if any. */
  requestedUser: string | undefined;
  body: Record<string, unknown>;
}

function nowOf(dependencies: WriteDependencies): Date {
  return (dependencies.now ?? (() => new Date()))();
}

/** The current projection, if it has the project. */
function projectionOf(
  dependencies: WriteDependencies,
  projectId: string,
): BcfProjection {
  const projection = dependencies.store.current();
  requireProject(projection, projectId);
  return projection;
}

/** A Topic of the project. The 404 comes before the user is resolved. */
function topicOf(projection: BcfProjection, projectId: string, guid: string) {
  const topic = projection.topicByGuid.get(topicKey(projectId, guid));
  if (!topic) {
    throw new BcfError(`Topic ${JSON.stringify(guid)} is not available.`, 404);
  }
  return topic;
}

function writeContextOf(
  projection: BcfProjection,
  projectId: string,
): ProjectWriteContext {
  return projection.writeContextByProject.get(projectId)!;
}

/**
 * A resource of the reloaded projection. The gateway accepted the write, so
 * the graph has it. Not finding it here means the projection and the graph
 * disagree.
 */
function reloaded<T>(found: T | undefined, message: string): T {
  if (found === undefined) throw new BcfError(message, 500);
  return found;
}

export async function createTopic(
  dependencies: WriteDependencies,
  input: WriteInput,
): Promise<BcfTopic> {
  const { projectId } = input;
  const projection = projectionOf(dependencies, projectId);
  const context = projection.writeContextByProject.get(projectId);
  if (!context) throw new BcfError("The project has no write context.", 500);
  const actor = dependencies.actors.resolve(context, input.requestedUser);
  const minted = mintResource("topic", { baseIri: dependencies.baseIri });
  const write = buildTopicCommand({
    template: dependencies.templates.insertData,
    request: input.body,
    minted,
    context,
    actorIri: actor.iri,
    now: nowOf(dependencies),
  });
  await dependencies.gateway.submit(write, actor);
  const next = await dependencies.store.reload({ kind: "manual" });
  return reloaded(
    next.topicByGuid.get(topicKey(projectId, minted.guid)),
    "The Topic was committed but is not in the reloaded projection.",
  );
}

/**
 * Update Topic. The response carries `modified_date` and `modified_author`,
 * which are derived from the revision activity rather than asserted —
 * They stay out of the graph so the two encodings cannot disagree.
 */
export async function updateTopic(
  dependencies: WriteDependencies,
  input: WriteInput & { topicGuid: string },
): Promise<BcfTopic> {
  const { projectId, topicGuid } = input;
  const projection = projectionOf(dependencies, projectId);
  const topic = topicOf(projection, projectId, topicGuid);
  const context = writeContextOf(projection, projectId);
  const actor = dependencies.actors.resolve(context, input.requestedUser);
  const write = buildTopicUpdateCommand({
    templates: dependencies.templates,
    request: input.body,
    topicIri: topic.resourceIri,
    context,
    now: nowOf(dependencies),
  });
  const accepted = await dependencies.gateway.submit(write, actor);
  // An edit that requested the state the Topic already had wrote nothing, so
  // there is no new projection to wait for.
  const next = accepted.unchanged
    ? projection
    : await dependencies.store.reload({ kind: "manual" });
  return reloaded(
    next.topicByGuid.get(topicKey(projectId, topicGuid)),
    "The Topic was updated but is not in the reloaded projection.",
  );
}

/**
 * The IRI of the Viewpoint that a Comment names. It must resolve inside the
 * Topic, or the Comment would point at a Viewpoint from somewhere else.
 */
function commentViewpointIri(
  projection: BcfProjection,
  projectId: string,
  topicGuid: string,
  viewpointGuid: unknown,
): string | undefined {
  if (typeof viewpointGuid !== "string" || viewpointGuid === "") {
    return undefined;
  }
  try {
    return findViewpoint(projection, projectId, topicGuid, viewpointGuid)
      .resourceIri;
  } catch {
    throw new BcfError(
      `Viewpoint ${JSON.stringify(viewpointGuid)} does not belong to this Topic.`,
      422,
    );
  }
}

export async function createComment(
  dependencies: WriteDependencies,
  input: WriteInput & { topicGuid: string },
): Promise<BcfComment> {
  const { projectId, topicGuid } = input;
  const projection = projectionOf(dependencies, projectId);
  const topic = topicOf(projection, projectId, topicGuid);
  const context = writeContextOf(projection, projectId);
  const actor = dependencies.actors.resolve(context, input.requestedUser);
  const minted = mintResource("comment", { baseIri: dependencies.baseIri });
  const viewpointIri = commentViewpointIri(
    projection,
    projectId,
    topicGuid,
    input.body.viewpoint_guid,
  );
  const write = buildCommentCommand({
    template: dependencies.templates.insertData,
    request: input.body,
    minted,
    context,
    topicIri: topic.resourceIri,
    ...(viewpointIri ? { viewpointIri } : {}),
    actorIri: actor.iri,
    now: nowOf(dependencies),
  });
  await dependencies.gateway.submit(write, actor);
  const next = await dependencies.store.reload({ kind: "manual" });
  return reloaded(
    next.commentByGuid.get(commentKey(projectId, topicGuid, minted.guid)),
    "The Comment was committed but is not in the reloaded projection.",
  );
}

/**
 * The reference Asset Space of the project. BCF camera coordinates are
 * defined in it. Without it the pose cannot be placed and would be guesswork.
 */
function referenceSpaceOf(projection: BcfProjection, projectId: string) {
  const iri = projection.projectsById.get(projectId)!.referenceSpaceIri;
  if (!iri) {
    throw new BcfError(
      "The project declares no reference Asset Space, so a camera pose cannot be placed.",
      422,
    );
  }
  return iri;
}

export async function createViewpoint(
  dependencies: WriteDependencies,
  input: WriteInput & { topicGuid: string },
): Promise<BcfViewpoint> {
  const { projectId, topicGuid } = input;
  const mintOptions = { baseIri: dependencies.baseIri };
  const projection = projectionOf(dependencies, projectId);
  const topic = topicOf(projection, projectId, topicGuid);
  const context = writeContextOf(projection, projectId);
  const referenceSpaceIri = referenceSpaceOf(projection, projectId);
  const actor = dependencies.actors.resolve(context, input.requestedUser);
  const minted = mintResource("viewpoint", mintOptions);
  const related = (kind: string) => mintRelated(minted, kind, mintOptions);
  const write = buildViewpointCommand({
    template: dependencies.templates.insertData,
    request: input.body,
    minted,
    cameraIri: related("camera"),
    poseIri: related("pose"),
    appearanceIri: related("appearance"),
    snapshotIri: related("snapshot"),
    snapshotDistributionIri: related("snapshot-distribution"),
    referenceSpaceIri,
    baseIri: dependencies.baseIri,
    context,
    topicIri: topic.resourceIri,
    now: nowOf(dependencies),
  });
  await dependencies.gateway.submit(write, actor);
  const next = await dependencies.store.reload({ kind: "manual" });
  return reloaded(
    next.viewpointByGuid.get(viewpointKey(projectId, topicGuid, minted.guid)),
    "The Viewpoint was committed but is not in the reloaded projection.",
  );
}
