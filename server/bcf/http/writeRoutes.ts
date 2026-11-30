/** The BCF creation endpoints and the Topic update. */
import type { Express, Request } from "express";

import {
  toBcfCommentResponse,
  toBcfTopicResponse,
  toBcfViewpointResponse,
  type ServiceCapabilities,
} from "../domain/bcfResponses.js";
import { readRequestedUser } from "../services/actors.js";
import {
  createComment,
  createTopic,
  createViewpoint,
  prepareWrites,
  updateTopic,
  type WriteConfiguration,
  type WriteInput,
} from "../services/writes.js";
import { assertVersion, param } from "./bcfRequest.js";

export interface WriteRouteOptions extends WriteConfiguration {
  /**
   * Advertised on created resources, so a create answers with the same
   * actions a read would. Without it a client that just created a Topic
   * would be told it cannot comment on it.
   */
  capabilities: ServiceCapabilities;
}

const TOPICS = "/bcf/:version/projects/:projectId/topics";

/** The project, the user, and the body of a write request. */
function writeInput(request: Request): WriteInput {
  assertVersion(request);
  return {
    projectId: param(request, "projectId"),
    requestedUser: readRequestedUser(request.headers.authorization),
    body: request.body as Record<string, unknown>,
  };
}

function topicWriteInput(request: Request) {
  return { ...writeInput(request), topicGuid: param(request, "topicId") };
}

export function registerWriteRoutes(
  app: Express,
  options: WriteRouteOptions,
): void {
  const writes = prepareWrites(options);
  app.post(TOPICS, async (request, response) => {
    const topic = await createTopic(writes, writeInput(request));
    response.status(201).json(toBcfTopicResponse(topic, options.capabilities));
  });

  // Answers 200, not 201: the resource already existed.
  app.put(`${TOPICS}/:topicId`, async (request, response) => {
    const topic = await updateTopic(writes, topicWriteInput(request));
    response.json(toBcfTopicResponse(topic, options.capabilities));
  });

  app.post(`${TOPICS}/:topicId/comments`, async (request, response) => {
    const comment = await createComment(writes, topicWriteInput(request));
    response.status(201).json(toBcfCommentResponse(comment));
  });

  app.post(`${TOPICS}/:topicId/viewpoints`, async (request, response) => {
    const viewpoint = await createViewpoint(writes, topicWriteInput(request));
    response.status(201).json(toBcfViewpointResponse(viewpoint));
  });
}
