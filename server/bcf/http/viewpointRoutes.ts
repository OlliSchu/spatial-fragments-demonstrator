/** The Viewpoints of a Topic and their snapshots. */
import type { Express } from "express";

import { toBcfViewpointResponse } from "../domain/bcfResponses.js";
import type { ProjectionStore } from "../domain/projection.js";
import {
  findViewpoint,
  requireTopic,
  requireViewpoint,
  viewpointsOfTopic,
} from "../domain/projectionLookup.js";
import { viewpointSnapshot } from "../services/snapshots.js";
import { assertVersion, param } from "./bcfRequest.js";

const VIEWPOINTS =
  "/bcf/:version/projects/:projectId/topics/:topicId/viewpoints";

export function registerViewpointRoutes(
  app: Express,
  store: ProjectionStore,
  fetchImplementation: typeof globalThis.fetch,
): void {
  app.get(VIEWPOINTS, (request, response) => {
    assertVersion(request);
    const projection = store.current();
    const projectId = param(request, "projectId");
    const topicGuid = param(request, "topicId");
    requireTopic(projection, projectId, topicGuid);
    response.json(
      viewpointsOfTopic(projection, projectId, topicGuid).map(
        toBcfViewpointResponse,
      ),
    );
  });

  app.get(`${VIEWPOINTS}/:viewpointId/snapshot`, async (request, response) => {
    assertVersion(request);
    const projection = store.current();
    const projectId = param(request, "projectId");
    const topicGuid = param(request, "topicId");
    const viewpointGuid = param(request, "viewpointId");
    requireTopic(projection, projectId, topicGuid);
    const viewpoint = findViewpoint(
      projection,
      projectId,
      topicGuid,
      viewpointGuid,
    );
    const snapshot = await viewpointSnapshot(
      viewpoint,
      viewpointGuid,
      fetchImplementation,
    );
    response.type(snapshot.mediaType).send(Buffer.from(snapshot.bytes));
  });

  app.get(`${VIEWPOINTS}/:viewpointId`, (request, response) => {
    assertVersion(request);
    const projection = store.current();
    const projectId = param(request, "projectId");
    const topicGuid = param(request, "topicId");
    requireTopic(projection, projectId, topicGuid);
    const viewpoint = requireViewpoint(
      projection,
      projectId,
      topicGuid,
      param(request, "viewpointId"),
    );
    response.json(toBcfViewpointResponse(viewpoint));
  });
}
