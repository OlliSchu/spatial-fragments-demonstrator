/**
 * The BCF XML export and its spatial frames.
 *
 * These paths are not in the buildingSMART contract. They are local
 * extensions, described in `contracts/bcf-api/overlay.yaml`, because the
 * standard REST API has no way to ask for a whole Project as a `.bcfzip`,
 * and that file is what every other BCF tool reads.
 */
import type { SpatialFrame } from "#shared/bcf-projection/index.js";
import type { Express } from "express";

import type { ServiceCapabilities } from "../domain/bcfResponses.js";
import { resolveExportFrame, usableFrames } from "../domain/exportFrame.js";
import type { ProjectionStore } from "../domain/projection.js";
import { requireProject } from "../domain/projectionLookup.js";
import { buildProjectExport } from "../services/projectExport.js";
import { assertVersion, param } from "./bcfRequest.js";

const PROJECT = "/bcf/:version/projects/:projectId";

function toFrameResponse(frame: SpatialFrame): Record<string, unknown> {
  return {
    space_iri: frame.spaceIri,
    types: frame.types,
    ...(frame.label ? { label: frame.label } : {}),
  };
}

/**
 * A download name for an exported Project.
 *
 * A Project id comes from the graph and can hold anything a
 * `dcterms:identifier` can. Everything outside a conservative set is
 * replaced, so the name cannot carry a quote, a path separator, or a header
 * break into `Content-Disposition`.
 */
function exportFilename(projectId: string): string {
  const safe = projectId.replace(/[^A-Za-z0-9._-]/gu, "_");
  return `${safe || "project"}.bcfzip`;
}

export function registerExportRoutes(
  app: Express,
  store: ProjectionStore,
  capabilities: ServiceCapabilities,
  fetchImplementation: typeof globalThis.fetch,
): void {
  // Without this path a caller has no way to learn a valid `?frame=` value
  // except by querying the graph directly.
  app.get(`${PROJECT}/frames`, (request, response) => {
    assertVersion(request);
    const projection = store.current();
    const projectId = param(request, "projectId");
    requireProject(projection, projectId);
    response.json(usableFrames(projection, projectId).map(toFrameResponse));
  });

  app.get(`${PROJECT}/bcfzip`, async (request, response) => {
    assertVersion(request);
    const projection = store.current();
    const projectId = param(request, "projectId");
    requireProject(projection, projectId);
    const inverseWorldMatrix = resolveExportFrame(
      projection,
      projectId,
      request.query.frame,
    );
    const archive = await buildProjectExport(
      projection,
      projectId,
      capabilities,
      fetchImplementation,
      (message) => console.warn(message),
      inverseWorldMatrix ? { inverseWorldMatrix } : undefined,
    );
    response
      .type("application/octet-stream")
      .set(
        "content-disposition",
        `attachment; filename="${exportFilename(projectId)}"`,
      )
      .send(Buffer.from(archive));
  });
}
