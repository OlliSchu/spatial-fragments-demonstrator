import type { Server } from "node:http";

import {
  createGraphGatewayApp,
  type CreateGraphGatewayAppOptions,
} from "./http/createGraphGatewayApp.js";

export interface GraphGatewayServerOptions extends CreateGraphGatewayAppOptions {
  host: string;
  port: number;
}

export async function startGraphGatewayServer(
  options: GraphGatewayServerOptions,
): Promise<Server> {
  const { app, state } = await createGraphGatewayApp(options);
  const server = await new Promise<Server>((resolve, reject) => {
    const listener = app.listen(options.port, options.host, () =>
      resolve(listener),
    );
    listener.on("error", reject);
  });

  console.log(
    `Graph gateway loaded ${state.dataset.datasetId} (${state.dataset.store.size} quads) from ${state.dataset.projectDir}`,
  );
  console.log(
    `Graph gateway listening on http://${options.host}:${options.port}/sparql`,
  );
  return server;
}
