/** `/graph-view`: the page, the data, and the scripts of the graph view. */
import type { Express } from "express";

import { buildGraphView } from "../domain/graphView.js";
import {
  GRAPH_VIEW_DATA_HREF,
  GRAPH_VIEW_DATA_PATH,
  GRAPH_VIEW_LAYOUT_PATH,
  GRAPH_VIEW_PATH,
  GRAPH_VIEW_RENDER_PATH,
  GRAPH_VIEW_SCRIPT_HREF,
  GRAPH_VIEW_SCRIPT_PATH,
} from "../domain/paths.js";
import type { GraphGatewayState } from "../services/gatewayState.js";
import {
  graphViewLayoutScript,
  graphViewRenderScript,
  graphViewScript,
} from "./graphViewAssets.js";
import { renderGraphViewHtml } from "./html/graphViewPage.js";

export async function registerGraphViewRoutes(
  app: Express,
  state: GraphGatewayState,
): Promise<void> {
  // The graph view reads the live store on every request, because a committed
  // update changes the graph while the gateway runs.
  app.get(GRAPH_VIEW_PATH, (request, response) => {
    // Express also routes `/graph-view/` here. The relative URLs of the page
    // would then resolve one level too deep, so the slash goes.
    if (request.path.endsWith("/")) {
      const start = request.originalUrl.indexOf("?");
      const query = start === -1 ? "" : request.originalUrl.slice(start);
      response.redirect(301, `../graph-view${query}`);
      return;
    }
    response.type("text/html").send(
      renderGraphViewHtml({
        datasetId: state.dataset.datasetId,
        dataPath: GRAPH_VIEW_DATA_HREF,
        scriptPath: GRAPH_VIEW_SCRIPT_HREF,
      }),
    );
  });

  app.get(GRAPH_VIEW_DATA_PATH, (_request, response) => {
    response.json(
      buildGraphView(
        state.dataset.store,
        state.dataset.prefixes,
        state.publicBaseIri,
      ),
    );
  });

  const script = await graphViewScript();
  app.get(GRAPH_VIEW_SCRIPT_PATH, (_request, response) => {
    response.type("text/javascript").send(script);
  });
  const layoutScript = await graphViewLayoutScript();
  app.get(GRAPH_VIEW_LAYOUT_PATH, (_request, response) => {
    response.type("text/javascript").send(layoutScript);
  });
  const renderScript = await graphViewRenderScript();
  app.get(GRAPH_VIEW_RENDER_PATH, (_request, response) => {
    response.type("text/javascript").send(renderScript);
  });
}
