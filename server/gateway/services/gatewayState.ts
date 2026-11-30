/** The state of one gateway process: the dataset, profiles, and shapes. */
import { createSessionBlobsDir } from "../clients/blobStore.js";
import { loadProfiles } from "../clients/profiles.js";
import { readShapeSources } from "../clients/shapes.js";
import {
  validatePublicBaseIri,
  type LoadedDataset,
} from "../domain/dataset.js";
import type { LoadedProfiles } from "../domain/profiles.js";
import { repositoryPath } from "../domain/repository.js";
import { openDataset } from "./datasets.js";
import { createShapesGraph, type ShapesGraph } from "./mutations/index.js";
import { createWriteLock, SessionLog } from "./sessionLog.js";

export interface CreateGraphGatewayAppOptions {
  /** The project folder to load first. It has a `project.json`. */
  projectDir: string;
  publicBaseIri?: string;
  /** Overrides the profile directory. Tests use it to isolate the fixtures. */
  profilesDir?: string;
  /** Overrides the shapes used to validate mutations. Tests isolate these. */
  shapesPath?: string;
  ontologyPath?: string;
  /**
   * Overrides the content-addressed blob directory served at `/blobs`. A
   * blob belongs to a commit of the session, so this defaults to a temporary
   * directory of the process, which the gateway removes when it exits.
   */
  blobsDir?: string;
  /**
   * The data folder with the projects that the gateway can switch between.
   * When set, `GET /datasets` lists them and `POST /datasets/select` loads
   * one in place.
   */
  dataRoot?: string;
}

export interface GraphGatewayState {
  dataset: LoadedDataset;
  publicBaseIri: string;
  profiles: LoadedProfiles;
  shapes: ShapesGraph;
  /** Where a committed mutation writes the blobs it carries. */
  blobsDir: string;
  /** The commits of the session. A project switch starts a new one. */
  session: SessionLog;
  /** Serializes the writes, and a project switch with them. */
  serialize: <T>(work: () => Promise<T>) => Promise<T>;
}

/**
 * Loads the shapes once. Reparsing the shapes per write would dominate the
 * cost of a mutation.
 */
async function loadShapes(options: CreateGraphGatewayAppOptions) {
  return createShapesGraph(
    await readShapeSources({
      shapesPath:
        options.shapesPath ??
        repositoryPath("vendor/bcf-shapes/shapes/bcf-shapes.ttl"),
      ontologyPath:
        options.ontologyPath ??
        repositoryPath("vendor/bcfOWL/ontology/bcfOWL.ttl"),
    }),
  );
}

export async function createGatewayState(
  options: CreateGraphGatewayAppOptions,
): Promise<GraphGatewayState> {
  const publicBaseIri = validatePublicBaseIri(
    options.publicBaseIri ?? "http://localhost:4000/",
  );
  return {
    dataset: await openDataset(options.projectDir, publicBaseIri),
    publicBaseIri,
    profiles: await loadProfiles(publicBaseIri, options.profilesDir),
    shapes: await loadShapes(options),
    blobsDir: options.blobsDir ?? createSessionBlobsDir(),
    session: new SessionLog(),
    serialize: createWriteLock(),
  };
}
