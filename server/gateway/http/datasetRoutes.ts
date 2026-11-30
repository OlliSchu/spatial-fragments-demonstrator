/** `GET /datasets` and `POST /datasets/select`: the project switch. */
import type { Express } from "express";

import { UnknownProject } from "../domain/project.js";
import { describeDatasets, switchDataset } from "../services/datasets.js";
import type { GraphGatewayState } from "../services/gatewayState.js";

export function registerDatasetRoutes(
  app: Express,
  state: GraphGatewayState,
  dataRoot: string,
): void {
  app.get("/datasets", async (_request, response) => {
    response.json(await describeDatasets(state, dataRoot));
  });

  app.post("/datasets/select", async (request, response) => {
    const project = (request.body as { project?: unknown } | undefined)
      ?.project;
    if (typeof project !== "string" || project.length === 0) {
      response.status(400).json({ error: "Name the project to load" });
      return;
    }
    try {
      response.json(await switchDataset(state, project, dataRoot));
    } catch (error) {
      if (!(error instanceof UnknownProject)) throw error;
      response.status(404).json({ error: error.message });
    }
  });
}
