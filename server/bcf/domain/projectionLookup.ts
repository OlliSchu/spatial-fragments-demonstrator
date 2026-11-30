/** Finds the resources of a request in the projection, or refuses it. */
import type {
  BcfComment,
  BcfProject,
  BcfTopic,
  BcfViewpoint,
} from "#shared/bcf-projection/index.js";

import { BcfError } from "./bcfError.js";
import {
  commentKey,
  topicKey,
  viewpointKey,
  viewpointKeyBelongsToTopic,
  type BcfProjection,
} from "./projection.js";

function notAvailable(kind: string, id: string): BcfError {
  return new BcfError(`${kind} ${JSON.stringify(id)} is not available.`, 404);
}

export function requireProject(
  projection: BcfProjection,
  projectId: string,
): BcfProject {
  const project = projection.projectsById.get(projectId);
  if (!project) throw notAvailable("Project", projectId);
  return project;
}

export function requireTopic(
  projection: BcfProjection,
  projectId: string,
  topicGuid: string,
): BcfTopic {
  requireProject(projection, projectId);
  const topic = projection.topicByGuid.get(topicKey(projectId, topicGuid));
  if (!topic) throw notAvailable("Topic", topicGuid);
  return topic;
}

/** The Comment must exist. An unknown Comment is a 404. */
export function requireComment(
  projection: BcfProjection,
  projectId: string,
  topicGuid: string,
  commentGuid: string,
): BcfComment {
  const comment = projection.commentByGuid.get(
    commentKey(projectId, topicGuid, commentGuid),
  );
  if (!comment) throw notAvailable("Comment", commentGuid);
  return comment;
}

/** A Viewpoint of the Topic, without the check for a projection failure. */
export function findViewpoint(
  projection: BcfProjection,
  projectId: string,
  topicGuid: string,
  viewpointGuid: string,
): BcfViewpoint {
  const viewpoint = projection.viewpointByGuid.get(
    viewpointKey(projectId, topicGuid, viewpointGuid),
  );
  if (!viewpoint) throw notAvailable("Viewpoint", viewpointGuid);
  return viewpoint;
}

/**
 * A Viewpoint that the service can serve. A Viewpoint that exists but cannot
 * be projected is a 502, not a 404.
 */
export function requireViewpoint(
  projection: BcfProjection,
  projectId: string,
  topicGuid: string,
  viewpointGuid: string,
): BcfViewpoint {
  const failure = projection.invalidViewpoints.get(
    viewpointKey(projectId, topicGuid, viewpointGuid),
  );
  if (failure) {
    throw new BcfError(
      `The BCF service cannot project this Viewpoint: ${failure}`,
      502,
    );
  }
  return findViewpoint(projection, projectId, topicGuid, viewpointGuid);
}

/**
 * The Viewpoints of a Topic. A Topic with an unprojectable Viewpoint fails
 * the whole collection. Returning the healthy subset would silently hide a
 * broken Viewpoint.
 */
export function viewpointsOfTopic(
  projection: BcfProjection,
  projectId: string,
  topicGuid: string,
): readonly BcfViewpoint[] {
  const key = topicKey(projectId, topicGuid);
  const broken = [...projection.invalidViewpoints.entries()].find(
    ([viewpointIdentity]) => viewpointKeyBelongsToTopic(viewpointIdentity, key),
  );
  if (broken) {
    throw new BcfError(
      `The BCF service cannot project a Viewpoint of this Topic: ${broken[1]}`,
      502,
    );
  }
  return projection.viewpointsByTopic.get(key) ?? [];
}
