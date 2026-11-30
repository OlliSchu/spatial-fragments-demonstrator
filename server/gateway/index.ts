import { createResourceHandler as resourceRoute } from "./http/resourceRoute.js";
import {
  createResourceReader,
  type ResourceHandlerState,
} from "./services/resourceDescriptions.js";

export {
  createGraphGatewayApp,
  type CreateGraphGatewayAppOptions,
  type GraphGatewayState,
} from "./http/createGraphGatewayApp.js";
export { openDataset } from "./services/datasets.js";
export type { LoadedDataset } from "./domain/dataset.js";
export { listProjectFolders, projectFolder } from "./clients/projectFolder.js";
export {
  startGraphGatewayServer,
  type GraphGatewayServerOptions,
} from "./server.js";
export { resourceIriForPath } from "./http/resourceRoute.js";
export type { ResourceHandlerState } from "./services/resourceDescriptions.js";

export function createResourceHandler(state: ResourceHandlerState) {
  return resourceRoute(createResourceReader(state));
}

export {
  describeResource,
  type ResourceDescription,
} from "./domain/describeResource.js";
export {
  negotiateRepresentation,
  prefersBlobBytes,
  REPRESENTATIONS,
  type Representation,
} from "./http/representations.js";
export { ASSETS_PATH, BLOBS_PATH } from "./domain/paths.js";
export { createBlobRoute, type BlobMount } from "./http/blobRoute.js";
export {
  BlobRejected,
  putBlob,
  resolveBlob,
  type StoredBlob,
} from "./clients/blobStore.js";
export {
  extensionForMediaType,
  isServableMediaType,
  servableMediaTypes,
} from "./domain/mediaTypes.js";
