/**
 * The Event Service.
 *
 * Every event is derived from the append-only statement provenance the
 * mutation pipeline writes, and materialized with the rest of the
 * projection. Nothing here reads the graph directly.
 *
 * Register these routes before the Topic routes. `/topics/events` must match
 * before `/topics/:topicId`, or Express reads "events" as a Topic id and
 * answers 404 for a path the contract defines.
 */
import type { Express } from "express";

import {
  toBcfCommentEventResponse,
  toBcfTopicEventResponse,
} from "../domain/bcfResponses.js";
import {
  commentKey,
  topicKey,
  type ProjectionStore,
} from "../domain/projection.js";
import {
  requireComment,
  requireProject,
  requireTopic,
} from "../domain/projectionLookup.js";
import { assertVersion, page, param } from "./bcfRequest.js";

const PROJECT = "/bcf/:version/projects/:projectId";

export function registerEventRoutes(
  app: Express,
  store: ProjectionStore,
): void {
  app.get(`${PROJECT}/topics/comments/events`, (request, response) => {
    assertVersion(request);
    const projection = store.current();
    const projectId = param(request, "projectId");
    requireProject(projection, projectId);
    const events = projection.commentEventsByProject.get(projectId) ?? [];
    response.json(page(events, request).map(toBcfCommentEventResponse));
  });

  app.get(`${PROJECT}/topics/events`, (request, response) => {
    assertVersion(request);
    const projection = store.current();
    const projectId = param(request, "projectId");
    requireProject(projection, projectId);
    const events = projection.topicEventsByProject.get(projectId) ?? [];
    response.json(page(events, request).map(toBcfTopicEventResponse));
  });

  app.get(`${PROJECT}/topics/:topicId/events`, (request, response) => {
    assertVersion(request);
    const projection = store.current();
    const projectId = param(request, "projectId");
    const topicGuid = param(request, "topicId");
    requireTopic(projection, projectId, topicGuid);
    const events =
      projection.topicEventsByTopic.get(topicKey(projectId, topicGuid)) ?? [];
    response.json(page(events, request).map(toBcfTopicEventResponse));
  });

  // An unknown Comment is a 404, not an empty history: a Comment with no
  // recorded provenance is a different and legitimate answer, and the two
  // must stay distinguishable.
  app.get(
    `${PROJECT}/topics/:topicId/comments/:commentId/events`,
    (request, response) => {
      assertVersion(request);
      const projection = store.current();
      const projectId = param(request, "projectId");
      const topicGuid = param(request, "topicId");
      const commentGuid = param(request, "commentId");
      requireTopic(projection, projectId, topicGuid);
      requireComment(projection, projectId, topicGuid, commentGuid);
      const key = commentKey(projectId, topicGuid, commentGuid);
      const events = projection.commentEventsByComment.get(key) ?? [];
      response.json(page(events, request).map(toBcfCommentEventResponse));
    },
  );
}
