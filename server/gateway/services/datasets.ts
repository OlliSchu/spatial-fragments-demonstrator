/** Loads a project, and switches the gateway between the projects. */
import {
  listProjectFolders,
  projectFolder,
  readProjectFolder,
} from "../clients/projectFolder.js";
import { buildDataset, type LoadedDataset } from "../domain/dataset.js";
import type { GraphGatewayState } from "./gatewayState.js";
import { SessionLog } from "./sessionLog.js";

/**
 * Loads a project folder as the gateway serves it: the graph files of its
 * `project.json`, then its mutation log in commit order.
 *
 * The start and a project switch both use it. The gateway writes nothing to
 * the folder, so each load gives the authored state.
 */
export async function openDataset(
  projectDir: string,
  publicBaseIri: string,
): Promise<LoadedDataset> {
  const started = performance.now();
  return buildDataset(
    await readProjectFolder(projectDir),
    publicBaseIri,
    started,
  );
}

/** The current project and the projects that the gateway can switch to. */
export async function describeDatasets(
  state: GraphGatewayState,
  dataRoot: string,
) {
  return {
    current: { project: state.dataset.datasetId, title: state.dataset.title },
    datasetId: state.dataset.datasetId,
    projects: await listProjectFolders(dataRoot),
  };
}

/**
 * Replaces the whole loaded dataset with the authored state of a project,
 * and starts a new session. The commits of the old session are gone.
 *
 * The switch waits for any write in progress, so a commit never lands in the
 * project that was swapped in under it. The digest changes with the dataset,
 * which tells the BCF service and the SPOT-Q satellite to reload.
 */
export async function switchDataset(
  state: GraphGatewayState,
  project: string,
  dataRoot: string,
) {
  const folder = await projectFolder(dataRoot, project);
  const loaded = await state.serialize(async () => {
    const opened = await openDataset(folder, state.publicBaseIri);
    state.dataset = opened;
    state.session = new SessionLog();
    return opened;
  });
  console.log(
    `Graph gateway switched to ${loaded.datasetId} (${loaded.store.size} quads) from ${loaded.projectDir}`,
  );
  return {
    current: { project: loaded.datasetId, title: loaded.title },
    datasetId: loaded.datasetId,
    datasetDigest: loaded.datasetDigest,
  };
}
