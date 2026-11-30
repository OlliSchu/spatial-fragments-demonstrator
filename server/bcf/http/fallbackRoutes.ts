/** The paths that this service does not serve. */
import type { Express } from "express";

import { assertVersion } from "./bcfRequest.js";

/**
 * Contract paths this service does not serve from the projection.
 *
 * They answer 501, not 404. The path exists in the pinned contract; the service
 * simply does not implement it yet. A 404 would claim the resource is unknown,
 * which is a different and wrong statement.
 */
const UNIMPLEMENTED_PATHS: ReadonlyArray<[path: string, reason: string]> = [
  [
    "/bcf/:version/projects/:projectId/topics/:topicId/viewpoints/:viewpointId/selection",
    "Viewpoint components are not modelled yet.",
  ],
  [
    "/bcf/:version/projects/:projectId/topics/:topicId/viewpoints/:viewpointId/coloring",
    "Viewpoint components are not modelled yet.",
  ],
  [
    "/bcf/:version/projects/:projectId/topics/:topicId/viewpoints/:viewpointId/visibility",
    "Viewpoint components are not modelled yet.",
  ],
  [
    "/bcf/:version/projects/:projectId/topics/:topicId/viewpoints/:viewpointId/bitmaps/:bitmapId",
    "Binary bitmap data is not served by this service.",
  ],
  [
    "/bcf/:version/projects/:projectId/topics/:topicId/snippet",
    "Topic snippets are not modelled yet.",
  ],
  [
    "/bcf/:version/projects/:projectId/files_information",
    "File information is not modelled yet.",
  ],
  [
    "/bcf/:version/projects/:projectId/topics/:topicId/files",
    "Topic files are not modelled yet.",
  ],
  [
    "/bcf/:version/projects/:projectId/topics/:topicId/related_topics",
    "Related topics are not modelled yet.",
  ],
  [
    "/bcf/:version/projects/:projectId/topics/:topicId/document_references",
    "Document references are not modelled yet.",
  ],
  [
    "/bcf/:version/projects/:projectId/topics/:topicId/document_references/:documentReferenceId",
    "Document references are not modelled yet.",
  ],
  [
    "/bcf/:version/projects/:projectId/topics/:topicId/documents",
    "Documents are not modelled yet.",
  ],
  [
    "/bcf/:version/projects/:projectId/documents/:documentId",
    "Documents are not modelled yet.",
  ],
];

/** Register these routes after the served routes, so a served path wins. */
export function registerFallbackRoutes(app: Express): void {
  for (const [path, reason] of UNIMPLEMENTED_PATHS) {
    app.all(path, (request, response) => {
      assertVersion(request);
      response.status(501).json({ message: reason });
    });
  }

  // Every other write is out of scope for this service. It never writes to a
  // store directly.
  app.all(/^\/bcf\/.*/u, (request, response) => {
    if (request.method === "GET") {
      response
        .status(404)
        .json({ message: "This BCF resource is not available." });
      return;
    }
    response.status(501).json({
      message:
        "This service serves reads only. Writes must go through the governed mutation pipeline.",
    });
  });
}
