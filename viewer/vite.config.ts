import { readFileSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vite";

interface ServicesFile {
  gateway: { port: number };
  spotQ: { port: number; path: string };
  bcf: { port: number };
  viewer: { port: number };
}

const ROOT = path.resolve(import.meta.dirname, "..");

/** The fixed ports of the services. `npm start` reads the same file. */
function readServices(): ServicesFile {
  return JSON.parse(
    readFileSync(path.join(ROOT, "services.json"), "utf8"),
  ) as ServicesFile;
}

export default defineConfig(() => {
  const services = readServices();
  const graphOrigin = `http://localhost:${services.gateway.port}`;
  const bcfOrigin = `http://localhost:${services.bcf.port}`;
  // The gateway, not the browser, calls the satellite in a SERVICE clause, so
  // the viewer only needs to name the URL in its queries.
  process.env.VITE_SPOT_Q_SERVICE_URL = `http://localhost:${services.spotQ.port}${services.spotQ.path}`;
  // The graph view opens in its own tab at the origin of the gateway, not
  // behind the proxy prefix.
  process.env.VITE_GRAPH_VIEW_ORIGIN = graphOrigin;

  return {
    root: import.meta.dirname,
    base: "./",
    build: { outDir: "dist", emptyOutDir: true },
    server: {
      port: services.viewer.port,
      strictPort: true,
      fs: { allow: [ROOT] },
      proxy: {
        // `/graph` covers the file mounts of the gateway too, so
        // `/graph/assets/...` and `/graph/blobs/...` reach them.
        "/graph": { target: graphOrigin, rewrite: (url) => url.slice(6) },
        "/bcf-api": { target: bcfOrigin, rewrite: (url) => url.slice(8) },
      },
    },
  };
});
