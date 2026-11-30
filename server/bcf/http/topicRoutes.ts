/** The Topics and their Comments. */
import type { Express } from "express";

import {
  toBcfCommentResponse,
  toBcfTopicResponse,
  type ServiceCapabilities,
} from "../domain/bcfResponses.js";
import { topicKey, type ProjectionStore } from "../domain/projection.js";
import {
  requireComment,
  requireProject,
  requireTopic,
} from "../domain/projectionLookup.js";
import { assertVersion, param } from "./bcfRequest.js";

const TOPICS = "/bcf/:version/projects/:projectId/topics";

export function registerTopicRoutes(
  app: Express,
  store: ProjectionStore,
  capabilities: ServiceCapabilities,
): void {
  app.get(TOPICS, (request, response) => {
    assertVersion(request);
    const projection = store.current();
    const projectId = param(request, "projectId");
    requireProject(projection, projectId);
    const topics = projection.topicsByProject.get(projectId) ?? [];
    response.json(
      topics.map((topic) => toBcfTopicResponse(topic, capabilities)),
    );
  });

  app.get(`${TOPICS}/:topicId/comments`, (request, response) => {
    assertVersion(request);
    const projection = store.current();
    const projectId = param(request, "projectId");
    const topicGuid = param(request, "topicId");
    requireTopic(projection, projectId, topicGuid);
    const comments =
      projection.commentsByTopic.get(topicKey(projectId, topicGuid)) ?? [];
    response.json(comments.map(toBcfCommentResponse));
  });

  app.get(`${TOPICS}/:topicId/comments/:commentId`, (request, response) => {
    assertVersion(request);
    const projection = store.current();
    const projectId = param(request, "projectId");
    const topicGuid = param(request, "topicId");
    requireTopic(projection, projectId, topicGuid);
    const comment = requireComment(
      projection,
      projectId,
      topicGuid,
      param(request, "commentId"),
    );
    response.json(toBcfCommentResponse(comment));
  });

  app.get(`${TOPICS}/:topicId`, (request, response) => {
    assertVersion(request);
    const topic = requireTopic(
      store.current(),
      param(request, "projectId"),
      param(request, "topicId"),
    );
    response.json(toBcfTopicResponse(topic, capabilities));
  });
}
