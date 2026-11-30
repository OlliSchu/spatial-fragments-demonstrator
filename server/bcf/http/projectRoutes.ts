/** The Projects and their extensions. */
import type { Express } from "express";

import {
  toBcfExtensionsResponse,
  toBcfProjectResponse,
  type ServiceCapabilities,
} from "../domain/bcfResponses.js";
import { BcfError } from "../domain/bcfError.js";
import type { ProjectionStore } from "../domain/projection.js";
import { requireProject } from "../domain/projectionLookup.js";
import { assertVersion, param } from "./bcfRequest.js";

export function registerProjectRoutes(
  app: Express,
  store: ProjectionStore,
  capabilities: ServiceCapabilities,
): void {
  app.get("/bcf/:version/projects", (request, response) => {
    assertVersion(request);
    const projection = store.current();
    response.json(
      projection.projectOrder.map((projectId) =>
        toBcfProjectResponse(
          projection.projectsById.get(projectId) as never,
          capabilities,
        ),
      ),
    );
  });

  app.get(
    "/bcf/:version/projects/:projectId/extensions",
    (request, response) => {
      assertVersion(request);
      const projection = store.current();
      const projectId = param(request, "projectId");
      requireProject(projection, projectId);
      const extensions = projection.extensionsByProject.get(projectId);
      if (!extensions) {
        throw new BcfError("The project extensions are not available.", 404);
      }
      response.json(toBcfExtensionsResponse(extensions, capabilities));
    },
  );

  app.get("/bcf/:version/projects/:projectId", (request, response) => {
    assertVersion(request);
    const project = requireProject(
      store.current(),
      param(request, "projectId"),
    );
    response.json(toBcfProjectResponse(project, capabilities));
  });
}
