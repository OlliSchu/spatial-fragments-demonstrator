export interface EndpointConfiguration {
  snapshot: string;
  graphHealth: string;
  /** The projects the gateway can switch between, and the switch itself. */
  datasets: string;
  datasetSelect: string;
  /** Rebuilds the BCF projection after the gateway switched projects. */
  bcfReload: string;
  bcfRoot: string;
  bcfHealth: string;
  /** Where the gateway serves the files that the graph references. */
  graphFiles: string;
  /** The commits of the gateway session, with their triples. */
  mutations: string;
  /** The gateway's federated SPARQL endpoint, not the satellite directly. */
  sparql: string;
  /**
   * The SPOT-Q satellite as the gateway reaches it. Queries name it in a
   * SERVICE clause; the browser never calls it.
   */
  spotQService: string;
}

// Vite replaces `import.meta.env` at build time. Under the plain Node test
// runner it is absent, and reading a property of it throws before any test
// runs, so the defaults have to survive its absence.
const environment: Record<string, string | undefined> = import.meta.env ?? {};

export const endpoints: EndpointConfiguration = {
  snapshot: environment.VITE_GRAPH_SNAPSHOT_URL || "/graph/snapshot",
  graphHealth: environment.VITE_GRAPH_HEALTH_URL || "/graph/health",
  datasets: environment.VITE_GRAPH_DATASETS_URL || "/graph/datasets",
  datasetSelect:
    environment.VITE_GRAPH_DATASET_SELECT_URL || "/graph/datasets/select",
  bcfReload: environment.VITE_BCF_RELOAD_URL || "/bcf-api/admin/reload",
  bcfRoot: environment.VITE_BCF_ROOT_URL || "/bcf-api/bcf/3.0",
  bcfHealth: environment.VITE_BCF_HEALTH_URL || "/bcf-api/health",
  graphFiles: environment.VITE_GRAPH_FILES_URL || "/graph",
  mutations: environment.VITE_GRAPH_MUTATIONS_URL || "/graph/mutations",
  sparql: environment.VITE_GRAPH_SPARQL_URL || "/graph/sparql",
  spotQService:
    environment.VITE_SPOT_Q_SERVICE_URL || "http://localhost:4001/fs/spot-q",
};

/** The gateway mounts that hold files rather than descriptions. */
const FILE_MOUNTS = ["/assets/", "/blobs/"];

/**
 * Resolves a `dcat` reference from the graph to a URL this viewer can load.
 *
 * The graphs carry both forms: the NBW graph states an absolute
 * `http://localhost:4000/assets/...` and the Domhof graph states a relative
 * `/assets/...`. Neither is loadable as written — the first points past the dev
 * server at an origin that may not be where the gateway runs, and the second
 * resolves against the viewer. Both are rewritten onto the configured gateway
 * prefix, so one function owns the mapping from a graph identifier to a
 * retrievable URL.
 */
export function resolveGraphFileUrl(reference: string): string | undefined {
  let mountPath: string | undefined;
  try {
    // A relative reference needs a base to parse against. The value is only
    // used to find the mount, never to fetch.
    const parsed = new URL(reference, "http://graph.invalid/");
    mountPath = parsed.pathname + parsed.search;
  } catch {
    return undefined;
  }

  if (!FILE_MOUNTS.some((mount) => mountPath?.startsWith(mount))) {
    // An identifier outside the file mounts is not something the gateway
    // serves as bytes. Returning it unchanged would ask the browser to fetch a
    // description page and decode it as an image.
    return undefined;
  }
  return `${endpoints.graphFiles}${mountPath}`;
}

/**
 * The graph view of the gateway, with one identifier selected and highlighted.
 *
 * It opens at the gateway's own origin, because it is a page of the gateway,
 * not of the viewer: the local IRIs it links to resolve there, and the address
 * bar names the service that the user is browsing. Without a configured
 * origin, the proxy prefix is the fallback; the page uses relative URLs so that
 * it works there too.
 */
export function graphViewUrl(iri: string): string {
  const origin = environment.VITE_GRAPH_VIEW_ORIGIN?.replace(/\/+$/u, "");
  const base = origin || endpoints.graphFiles;
  return `${base}/graph-view?select=${encodeURIComponent(iri)}`;
}
