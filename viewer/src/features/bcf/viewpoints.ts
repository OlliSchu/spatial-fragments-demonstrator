import type { Matrix4 } from "@spot-demonstrator/spatial-core";

import { resolveGraphFileUrl } from "../../api/endpoints.js";
import { fetchObservationPicture } from "../../api/observationPictures.js";
import type { MenuAction } from "../../components/contextMenu.js";
import type {
  BcfTopicDto,
  BcfViewpointDto,
  CreateViewpointDto,
} from "../../domain/bcfDtos.js";
import {
  type ObservationCapture,
  readObservation,
  snapshotTypeOf,
  viewpointFromObservation,
} from "../../domain/observationViewpoint.js";
import { objectValues } from "../../domain/rdfDataset.js";
import type { SpatialContext } from "../../domain/types.js";
import {
  assertMatchingDigests,
  locateOccurrence,
  viewpointCameraEntity,
  viewpointFromViewport,
  viewportFromViewpoint,
} from "../../domain/viewpointActions.js";
import { DCAT_DOWNLOAD_URL } from "../../domain/vocabulary.js";
import { loadDataset } from "../projects/dataset.js";
import { renderOutliner } from "../outliner/outliner.js";
import { activateContext } from "../plans/planContents.js";
import { option } from "../projects/projects.js";
import { selectOccurrence } from "../selection/inspector.js";
import { bcfClient } from "../viewer/clients.js";
import { closeModal, openModal } from "../viewer/modal.js";
import { parts, viewer } from "../viewer/state.js";
import { canCreate, loadTopic, openTopicForm } from "./topics.js";
import { snapshotOf } from "../../lib/imageEncoding.js";

/**
 * What BCF offers for an Observation, and why it sometimes cannot.
 *
 * Nothing at all for anything that is not an Observation — most of the scene is
 * rooms and walls, and a "make a Viewpoint of this wall" entry on every one of
 * them would be noise. Once it *is* an Observation the entries appear, disabled
 * with the reason when they cannot run (§15): a user who selected a picture
 * and found no BCF action would reasonably conclude the viewer cannot do it,
 * which is the wrong lesson when the real answer is that the panel is in
 * Provenance mode or the Observation states no lens.
 */
export function bcfObservationActions(
  entityId: string,
  label: string,
): MenuAction[] {
  const capture = selectedObservation(entityId);
  if (!capture) return [];

  // What stops both actions alike: the panel, the project, the frame, and
  // whether the Observation says enough to be a camera at all.
  const shared = ((): string | undefined => {
    if (viewer.mode !== "bcf") {
      return "Switch the panel to BCF to raise a Topic.";
    }
    if (!viewer.group.projectId) {
      return "This Space is not assigned to a BCF Project.";
    }
    if (viewer.context.kind === "document") {
      return "Switch to the Project Asset context: BCF camera coordinates are defined there.";
    }
    if (capture.fieldOfView === undefined) {
      return "This Observation states no field of view, so its camera cannot be recorded.";
    }
    if (!locateOccurrence(viewer.context, entityId)) {
      return "This Observation is not placed in the current context, so its camera position is unknown.";
    }
    return undefined;
  })();

  const unsupported = (action: string, name: string): string | undefined =>
    canCreate(action)
      ? undefined
      : `This deployment does not implement ${name}.`;

  const entry = (
    label: string,
    reason: string | undefined,
    run: () => void,
  ): MenuAction => ({
    label,
    run,
    ...(reason ? { disabledReason: reason } : {}),
  });

  return [
    entry(
      "Create BCF Topic from this Observation…",
      shared ?? unsupported("createTopic", "Topic creation"),
      () => openTopicForm(undefined, { entityId, label }),
    ),
    entry(
      "Add as Viewpoint to a Topic…",
      shared ?? unsupported("createViewpoint", "Viewpoint creation"),
      () => openObservationViewpointPicker(entityId, label),
    ),
  ];
}

/**
 * Attaches an Observation to a Topic that already exists.
 *
 * The Topics are fetched when the dialog opens rather than read from whatever
 * the panel last rendered: the list may be stale, and adding a Viewpoint to a
 * Topic that has since been removed would fail after the user had chosen it.
 */
function openObservationViewpointPicker(entityId: string, label: string): void {
  const form = document.createElement("div");
  form.className = "modal-form";

  const note = document.createElement("p");
  note.className = "inspector-note";
  note.textContent = `“${label}” will be added as a Viewpoint, recording the camera that took the picture.`;

  const status = document.createElement("p");
  status.className = "empty";
  status.textContent = "Loading Topics…";

  const error = document.createElement("p");
  error.className = "error";
  error.hidden = true;

  const actions = document.createElement("div");
  actions.className = "modal-actions";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = "Cancel";
  cancel.addEventListener("click", () => closeModal());
  const submit = document.createElement("button");
  submit.className = "primary";
  submit.textContent = "Add Viewpoint";
  submit.disabled = true;
  actions.append(cancel, submit);

  const select = document.createElement("select");
  select.className = "bcf-input";
  select.hidden = true;

  form.append(note, status, select, error, actions);
  openModal("Add Observation as Viewpoint", form);

  if (!viewer.group.projectId) return;
  const projectId = viewer.group.projectId;

  void bcfClient
    .topics(projectId)
    .then((topics) => {
      if (topics.length === 0) {
        status.textContent =
          "This Project has no Topics yet. Create one from the Observation instead.";
        return;
      }
      status.hidden = true;
      select.hidden = false;
      for (const topic of topics) {
        select.append(option(topic.guid, topic.title));
      }
      submit.disabled = false;
    })
    .catch((cause: unknown) => {
      status.hidden = true;
      error.hidden = false;
      error.textContent =
        cause instanceof Error ? cause.message : String(cause);
    });

  submit.addEventListener("click", () => {
    submit.disabled = true;
    error.hidden = true;
    void captureObservationViewpoint(select.value, entityId)
      .then(async () => {
        closeModal();
        // Opens the Topic the Viewpoint just joined, so the result is visible
        // rather than merely reported.
        const topics = await bcfClient.topics(projectId);
        const topic = topics.find((item) => item.guid === select.value);
        if (topic) await loadTopic(topic);
      })
      .catch((cause: unknown) => {
        submit.disabled = false;
        error.hidden = false;
        error.textContent =
          cause instanceof Error ? cause.message : String(cause);
      });
  });
}

/**
 * Sends the current view to a Topic as a new Viewpoint.
 *
 * BCF camera coordinates are defined in the Project reference Asset Space, so a
 * capture taken while a Document context is active would record coordinates
 * against the wrong reference system. Playback solves this by switching context
 * first; capture refuses instead, because silently moving the user's view is a
 * worse surprise than declining.
 *
 * The dataset is reloaded afterwards: a Viewpoint adds a camera Entity Space
 * and its point geometry to the graph, and the snapshot in the browser predates
 * that write, so the scene has to be rebuilt before the new Viewpoint can be
 * shown or played.
 */
export async function captureViewpoint(topicGuid: string): Promise<void> {
  if (viewer.mode !== "bcf" || !viewer.group.projectId) return;
  if (viewer.context.kind === "document") {
    throw new Error(
      "Switch to the Project Asset context before capturing: BCF camera coordinates are defined there.",
    );
  }
  // A Viewpoint the user cannot recognise is a row of coordinates. The image is
  // taken before the request is built, so the frame that is sent is the one the
  // camera in the same request describes.
  //
  // A failed capture does not cancel the capture: the camera is what makes a
  // Viewpoint, and losing the view the user asked to keep because a canvas
  // could not be encoded would be the worse answer. The image is left out and
  // the Viewpoint is still written.
  let snapshot: { snapshotType: "png"; base64: string } | undefined;
  try {
    snapshot = parts.viewport.captureSnapshot();
  } catch (cause) {
    console.warn("The view was captured without a snapshot.", cause);
  }
  const request = viewpointFromViewport(parts.viewport.readCamera(), snapshot);
  await bcfClient.createViewpoint(viewer.group.projectId, topicGuid, request);
  await loadDataset(true);
}

/**
 * The Observation a selected Entity Space stands for, if it is one.
 *
 * Answers `undefined` for everything else, which is most of the scene: this is
 * asked on every selection to decide whether the Observation actions are
 * offered at all.
 */
export function selectedObservation(
  entityId: string,
): ObservationCapture | undefined {
  return readObservation(viewer.store.quads, entityId);
}

/**
 * Fetches an Observation's picture as the base64 BCF carries a snapshot in.
 *
 * The bytes come from the gateway's file mount, the same URL the Inspector
 * already shows the picture from, so nothing new is exposed. `undefined` when
 * there is no picture, when it is not a media type BCF defines a snapshot for,
 * or when the fetch fails — a Viewpoint without an image is still a Viewpoint,
 * and the camera is the part that must not be lost.
 */
export async function observationSnapshot(
  capture: ObservationCapture,
): Promise<{ snapshotType: "png" | "jpg"; base64: string } | undefined> {
  const snapshotType = snapshotTypeOf(capture.pictureMediaType);
  if (!capture.pictureDistributionId || !snapshotType) return undefined;
  const downloadUrl = objectValues(
    viewer.store.quads,
    capture.pictureDistributionId,
    DCAT_DOWNLOAD_URL,
  )[0];
  const url = resolveGraphFileUrl(downloadUrl ?? "");
  if (!url) return undefined;

  try {
    const buffer = await fetchObservationPicture(url);
    return await snapshotOf(
      buffer,
      snapshotType,
      capture.pictureMediaType ?? "image/jpeg",
    );
  } catch (cause) {
    console.warn(
      "The Viewpoint was made without the Observation's picture.",
      cause,
    );
    return undefined;
  }
}

/**
 * Records an existing Observation as a Topic's Viewpoint.
 *
 * The camera is the one that took the picture — read from the pose that locates
 * the capture and the optics the capture states — not the one the user happens
 * to be looking through. That is the whole point: the Viewpoint has to show
 * what the picture shows.
 *
 * The pose is taken from the occurrence's world matrix in the current context,
 * so this requires the Project Asset context for the same reason
 * `captureViewpoint` does: BCF camera coordinates are defined in that frame,
 * and a matrix resolved against a Document Space would place the camera in the
 * wrong reference system.
 */
export async function captureObservationViewpoint(
  topicGuid: string,
  entityId: string,
): Promise<void> {
  if (viewer.mode !== "bcf" || !viewer.group.projectId) return;
  if (viewer.context.kind === "document") {
    throw new Error(
      "Switch to the Project Asset context before making a Viewpoint from an Observation: BCF camera coordinates are defined there.",
    );
  }
  const request = await observationViewpointRequest(entityId);
  await bcfClient.createViewpoint(viewer.group.projectId, topicGuid, request);
  await loadDataset(true);
}

/**
 * The picture spaces that a context places and that can give a BCF camera:
 * each one has an image file and represents an Observation with a field of
 * view. The cameras of Viewpoints are also Observations, but they have no
 * image file, so the list leaves them out.
 */
export function cameraPictures(context = viewer.context): string[] {
  const entityIds = new Set(context.occurrences.map((item) => item.entityId));
  return [...entityIds].filter(isCameraPicture);
}

function isCameraPicture(entityId: string): boolean {
  const entity = viewer.dataset.scene.entities.get(entityId);
  if (!snapshotTypeOf(entity?.geometryMediaType)) return false;
  return selectedObservation(entityId)?.fieldOfView !== undefined;
}

/** Builds a BCF Viewpoint from a picture in the Project Asset context. */
export async function observationViewpointRequest(
  entityId: string,
  context = viewer.context,
): Promise<CreateViewpointDto> {
  const { capture, worldMatrix } = placedObservation(entityId, context);
  return viewpointFromObservation(
    capture,
    worldMatrix,
    await observationSnapshot(capture),
  );
}

/** The Observation of a picture and the pose of the picture in an Asset context. */
function placedObservation(
  entityId: string,
  context: SpatialContext,
): { capture: ObservationCapture; worldMatrix: Matrix4 } {
  if (context.kind !== "asset") {
    throw new Error("Open the Project Asset Space to use the picture camera.");
  }
  const capture = selectedObservation(entityId);
  if (!capture) {
    throw new Error("This object is not an Observation.");
  }
  const occurrence = context.occurrences.find(
    (item) => item.entityId === entityId,
  );
  if (!occurrence) {
    throw new Error(
      "This Observation is not placed in the current context, so its camera position is unknown.",
    );
  }
  return { capture, worldMatrix: occurrence.worldMatrix };
}

/** The manual capture control on an open Topic. */
export function captureViewpointControl(topic: BcfTopicDto): HTMLElement {
  const row = document.createElement("div");
  row.className = "viewpoint-row";

  const capture = document.createElement("button");
  capture.textContent = "Capture current view";

  const error = document.createElement("p");
  error.className = "error";
  error.hidden = true;

  capture.addEventListener("click", () => {
    capture.disabled = true;
    error.hidden = true;
    void captureViewpoint(topic.guid)
      .then(() => loadTopic(topic))
      .catch((cause: unknown) => {
        capture.disabled = false;
        error.hidden = false;
        error.textContent =
          cause instanceof Error ? cause.message : String(cause);
      });
  });

  row.append(capture, error);
  return row;
}

/**
 * Moves the view to the camera a Viewpoint recorded.
 *
 * Not "playing": a Viewpoint is one recorded pose, not a sequence with a
 * duration. The provenance timeline is the thing in this viewer that is played,
 * and naming both the same way suggested this one also ran on its own.
 */
/**
 * Puts the camera of the scene on the camera of a Viewpoint, in the Project
 * Asset context, and selects the space of the camera.
 */
export function applyViewpointCamera(
  item: BcfViewpointDto,
  assetContext = viewer.group.contexts.find(
    (candidate) => candidate.rootEntityId === viewer.group.assetSpaceId,
  ),
): void {
  if (!assetContext)
    throw new Error("The Project Asset Space is not available.");
  viewer.activeCameraEntityId = viewpointCameraEntity(
    viewer.store.quads,
    item.guid,
  );
  if (viewer.context.kind === "document") activateContext(assetContext, true);
  viewer.viewportState = viewportFromViewpoint(
    item,
    viewer.activeCameraEntityId,
  );
  if (viewer.activeCameraEntityId) {
    viewer.viewportState.selectedOccurrenceId = locateOccurrence(
      viewer.context,
      viewer.activeCameraEntityId,
    );
  }
  showViewportState();
}

/**
 * Puts the camera of the scene on the camera that took a picture, and selects
 * the picture. It writes nothing to the graph.
 */
export function lookThroughPicture(
  entityId: string,
  assetContext: SpatialContext,
): void {
  const { capture, worldMatrix } = placedObservation(entityId, assetContext);
  if (viewer.context !== assetContext) activateContext(assetContext, true);
  viewer.activeCameraEntityId = entityId;
  viewer.viewportState = viewportFromViewpoint(
    viewpointFromObservation(capture, worldMatrix),
    entityId,
  );
  viewer.viewportState.selectedOccurrenceId = locateOccurrence(
    viewer.context,
    entityId,
  );
  showViewportState();
}

/** Puts the viewport of the viewer state into the scene and the outliner. */
function showViewportState(): void {
  parts.viewport.selectOccurrenceId(viewer.viewportState.selectedOccurrenceId);
  parts.viewport.applyState(viewer.viewportState);
  renderOutliner();
}

export async function restoreViewpoint(
  item: BcfViewpointDto,
  row: HTMLElement,
): Promise<void> {
  if (viewer.mode !== "bcf" || !viewer.group.assetSpaceId) return;
  try {
    const [graphHealth, bcfHealth] = await Promise.all([
      bcfClient.graphHealth(),
      bcfClient.bcfHealth(),
    ]);
    assertMatchingDigests(graphHealth, bcfHealth);
    const assetContext = viewer.group.contexts.find(
      (candidate) => candidate.rootEntityId === viewer.group.assetSpaceId,
    );
    if (!assetContext)
      throw new Error("The Project Asset Space is not available.");
    applyViewpointCamera(item, assetContext);
    row.querySelector(".playback-note")?.remove();
    row.querySelector(".locate-document")?.remove();
    const note = document.createElement("p");
    note.className = "playback-note";
    note.textContent = `${viewer.viewportState.bitmaps.length} bitmap marker(s). Binary content is metadata-only when unavailable.`;
    row.append(note);
    const documentContext = viewer.group.contexts.find(
      (candidate) =>
        candidate.kind === "document" &&
        viewer.activeCameraEntityId &&
        locateOccurrence(candidate, viewer.activeCameraEntityId),
    );
    if (documentContext && viewer.activeCameraEntityId) {
      const locate = document.createElement("button");
      locate.className = "locate-document";
      locate.textContent = "Locate in document";
      locate.addEventListener("click", () => {
        activateContext(documentContext);
        const occurrenceId = locateOccurrence(
          documentContext,
          viewer.activeCameraEntityId as string,
        );
        if (occurrenceId) selectOccurrence(occurrenceId);
      });
      row.append(locate);
    }
  } catch (error) {
    const note = document.createElement("p");
    note.className = "error";
    note.textContent = error instanceof Error ? error.message : String(error);
    row.append(note);
  }
}
