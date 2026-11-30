import type {
  BcfCommentDto,
  BcfEventDto,
  BcfTopicDto,
  BcfViewpointDto,
} from "../../domain/bcfDtos.js";
import { topicFormFields } from "../../components/bcf/topicFormFields.js";
import {
  topicFacts,
  topicNotes,
  topicTimeline,
} from "../../components/bcf/topicView.js";
import {
  newTopic,
  topicChanges,
  type TopicFormValues,
} from "../../domain/topicForm.js";
import { buildTopicTimeline } from "../../domain/topicTimeline.js";
import {
  topicLinkedEntityIds,
  viewpointCameraEntity,
} from "../../domain/viewpointActions.js";
import {
  bindSpatialHover,
  clearSpatialHighlight,
} from "../selection/inspector.js";
import { bcfClient } from "../viewer/clients.js";
import { bcfPanel, bcfPanelSection } from "../viewer/layout.js";
import { closeModal, openModal } from "../viewer/modal.js";
import { viewer } from "../viewer/state.js";
import {
  bcfObservationActions,
  captureObservationViewpoint,
  captureViewpoint,
  captureViewpointControl,
  restoreViewpoint,
} from "./viewpoints.js";

/**
 * The BCF actions for a selected Observation, in the Inspector.
 *
 * The same two the context menu offers, put where the picture already is: a
 * user looking at a picture in the Inspector and deciding it is a problem
 * should not have to go back to the viewport and right-click to say so.
 *
 * `undefined` for anything that is not an Observation, which leaves the
 * Inspector unchanged for the rest of the scene.
 */
export function inspectorBcfActions(
  entityId: string,
  label: string,
): HTMLElement | undefined {
  const actions = bcfObservationActions(entityId, label);
  if (actions.length === 0) return undefined;

  const section = document.createElement("section");
  section.className = "inspector-bcf";
  const heading = document.createElement("h4");
  heading.textContent = "BCF";
  section.append(heading);

  for (const action of actions) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = action.label;
    if (action.disabledReason) {
      button.disabled = true;
      button.title = action.disabledReason;
    } else {
      button.addEventListener("click", () => action.run());
    }
    section.append(button);
  }
  return section;
}

export function setBcfError(error: unknown): void {
  clearSpatialHighlight();
  bcfPanel.replaceChildren();
  const message = document.createElement("p");
  message.className = "error";
  message.textContent = error instanceof Error ? error.message : String(error);
  bcfPanel.append(message);
}

/**
 * The BCF panel's default view: the Topic list of the active group's Project.
 *
 * Topics load without being asked for. The panel has one job, and a click that
 * only ever has one answer is not a choice worth offering.
 */
export function renderBcfLanding(): void {
  if (viewer.mode !== "bcf") return;
  // Nothing to render into: a document context does not show the panel, and
  // loading its Topics would be a round trip whose answer nobody sees.
  if (bcfPanelSection.hidden) {
    bcfPanel.replaceChildren();
    return;
  }
  clearSpatialHighlight();
  bcfPanel.replaceChildren();
  if (!viewer.group.projectId) {
    const message = document.createElement("p");
    message.className = "empty";
    message.textContent =
      "This Asset or Document Space is not assigned to a BCF Project.";
    bcfPanel.append(message);
    return;
  }
  void loadTopics();
}

/**
 * The Topic form, shared by create and edit, shown in the modal dialog.
 *
 * Extension-backed fields are offered as the labels the project's schema
 * declares, so a value the graph would refuse cannot be submitted. The service
 * resolves each label back to its SKOS concept.
 *
 * Editing sends only the fields the user actually changed. A BCF update
 * replaces exactly the fields it names, so submitting untouched ones would
 * rewrite them to their current value — harmless in the graph, but it would
 * make every save look like an edit of everything.
 *
 * `observation` names an Entity Space standing for a `sosa:Observation`. When
 * it is given, the Viewpoint written with the new Topic is the camera
 * of the picture rather than the live view, and the form says so — a user who raises an
 * issue from a picture is telling the Topic what to show.
 */
export function openTopicForm(
  existing?: BcfTopicDto,
  observation?: { entityId: string; label: string },
): void {
  const editing = existing !== undefined;
  const form = document.createElement("div");
  form.className = "modal-form";
  const fields = topicFormFields(
    viewer.extensions,
    existing,
    observation?.label,
  );

  const submit = document.createElement("button");
  submit.className = "primary";
  submit.textContent = editing ? "Save changes" : "Create Topic";

  const error = document.createElement("p");
  error.className = "error";
  error.hidden = true;

  const fail = (cause: unknown): void => {
    submit.disabled = false;
    error.hidden = false;
    error.textContent = cause instanceof Error ? cause.message : String(cause);
  };

  submit.addEventListener("click", () => {
    const projectId = viewer.group.projectId;
    if (!projectId) return;
    const values = fields.values();
    if (values.title.trim() === "") {
      fail("A Topic needs a title.");
      return;
    }
    submit.disabled = true;
    error.hidden = true;
    const saved = existing
      ? saveTopicChanges(projectId, existing, values)
      : createTopicWithViewpoint(projectId, values, observation);
    void saved.catch(fail);
  });

  const actions = document.createElement("div");
  actions.className = "modal-actions";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = "Cancel";
  cancel.addEventListener("click", () => closeModal());
  actions.append(cancel, submit);

  // Says which camera the Topic will carry, before it is written. It matters
  // most here, where it is not the view on screen.
  if (!editing && observation) {
    const source = document.createElement("p");
    source.className = "inspector-note";
    source.textContent = `The Viewpoint will record the camera of “${observation.label}”, with its picture as the snapshot.`;
    form.append(source);
  }

  form.append(...fields.elements, error, actions);
  openModal(
    editing
      ? "Edit Topic"
      : observation
        ? "New Topic from Observation"
        : "New Topic",
    form,
  );
  fields.title.focus();
}

/** Sends the changed fields of a Topic. Nothing changed: the form just closes. */
async function saveTopicChanges(
  projectId: string,
  existing: BcfTopicDto,
  values: TopicFormValues,
): Promise<void> {
  const changes = topicChanges(existing, values);
  if (Object.keys(changes).length === 0) {
    closeModal();
    await loadTopic(existing);
    return;
  }
  const updated = await bcfClient.updateTopic(
    projectId,
    existing.guid,
    changes,
  );
  closeModal();
  await loadTopic(updated);
}

/**
 * Creates a Topic, then its Viewpoint.
 *
 * A Topic is raised about something the user looks at, so the view that
 * prompted it is captured with it, or the camera of the picture that it came
 * from. The service reloads its projection before it answers, so the new
 * Topic is readable at once. Only the Viewpoint can fail after the create: a
 * failure then opens the Topic and says so.
 */
async function createTopicWithViewpoint(
  projectId: string,
  values: TopicFormValues,
  observation: { entityId: string; label: string } | undefined,
): Promise<void> {
  const created = await bcfClient.createTopic(projectId, newTopic(values));
  closeModal();
  try {
    if (observation) {
      await captureObservationViewpoint(created.guid, observation.entityId);
    } else {
      await captureViewpoint(created.guid);
    }
  } catch (cause) {
    await loadTopic(created);
    const reason = cause instanceof Error ? cause.message : String(cause);
    const note = document.createElement("p");
    note.className = "error";
    note.textContent = observation
      ? `The Topic was created, but recording the Observation as a Viewpoint failed: ${reason}`
      : `The Topic was created, but capturing the current view as a Viewpoint failed: ${reason}`;
    bcfPanel.append(note);
    return;
  }
  await loadTopic(created);
}

async function loadTopics(): Promise<void> {
  if (viewer.mode !== "bcf" || !viewer.group.projectId) return;
  clearSpatialHighlight();
  bcfPanel.textContent = "Loading Topics…";
  try {
    // Extensions come along because they carry both the permitted values a
    // create form needs and the actions that say whether creating is offered.
    const [topics, projectExtensions] = await Promise.all([
      bcfClient.topics(viewer.group.projectId),
      bcfClient.extensions(viewer.group.projectId),
    ]);
    if (viewer.mode !== "bcf") return;
    viewer.extensions = projectExtensions;
    renderTopics(topics);
  } catch (error) {
    if (viewer.mode === "bcf") setBcfError(error);
  }
}

/** Whether the service advertises a create action. */
export function canCreate(action: string): boolean {
  return (
    (viewer.extensions?.project_actions ?? []).includes(action) ||
    (viewer.extensions?.topic_actions ?? []).includes(action)
  );
}

/**
 * The Topic list: one create action at the top, then nothing but Topics.
 *
 * The create button stays in place whether or not the project has Topics yet,
 * so an empty project still offers the one action that can change that.
 */
function renderTopics(topics: BcfTopicDto[]): void {
  clearSpatialHighlight();
  bcfPanel.replaceChildren();

  const project = document.createElement("p");
  project.className = "bcf-project";
  project.textContent =
    viewer.projects.find((item) => item.project_id === viewer.group.projectId)
      ?.name ?? viewer.group.label;

  const toolbar = document.createElement("div");
  toolbar.className = "list-toolbar";
  const count = document.createElement("span");
  count.className = "list-count";
  count.textContent = `${topics.length} Topic${topics.length === 1 ? "" : "s"}`;
  toolbar.append(count);
  // Offered only when the service says it implements creation, so a read-only
  // deployment shows no control that would answer 501.
  if (canCreate("createTopic")) {
    const create = document.createElement("button");
    create.className = "primary";
    create.type = "button";
    create.textContent = "New Topic";
    create.addEventListener("click", () => openTopicForm());
    toolbar.append(create);
  }
  bcfPanel.append(project, toolbar);

  if (topics.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "No Topics are available.";
    bcfPanel.append(empty);
    return;
  }

  const list = document.createElement("ul");
  list.className = "topic-list";
  for (const topic of topics) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.className = "topic";
    button.type = "button";
    const title = document.createElement("strong");
    title.textContent = topic.title;
    const meta = document.createElement("span");
    meta.textContent =
      [topic.topic_status, topic.topic_type, topic.priority]
        .filter(Boolean)
        .join(" · ") || "Open Topic";
    button.append(title, meta);
    bindSpatialHover(button, topicLinkedEntityIds(topic.reference_links));
    button.addEventListener("click", () => void loadTopic(topic));
    item.append(button);
    list.append(item);
  }
  bcfPanel.append(list);
}

export async function loadTopic(topic: BcfTopicDto): Promise<void> {
  if (viewer.mode !== "bcf" || !viewer.group.projectId) return;
  clearSpatialHighlight();
  bcfPanel.textContent = "Loading Topic details…";
  try {
    const [comments, viewpoints, topicEvents, commentEvents] =
      await Promise.all([
        bcfClient.comments(viewer.group.projectId, topic.guid),
        bcfClient.viewpoints(viewer.group.projectId, topic.guid),
        // History is derived from provenance, so a deployment whose data was
        // imported rather than written through the pipeline has none. That is
        // an empty timeline, not a failure, and it must not cost the Topic its
        // comments and viewpoints — hence the per-request fallback.
        bcfClient
          .topicEvents(viewer.group.projectId, topic.guid)
          .catch(() => [] as BcfEventDto[]),
        bcfClient
          .commentEvents(viewer.group.projectId)
          .catch(() => [] as BcfEventDto[]),
      ]);
    if (viewer.mode !== "bcf") return;
    renderTopic(topic, comments, viewpoints, topicEvents, commentEvents);
  } catch (error) {
    if (viewer.mode === "bcf") setBcfError(error);
  }
}

function renderTopic(
  topic: BcfTopicDto,
  comments: BcfCommentDto[],
  viewpoints: BcfViewpointDto[],
  topicEvents: BcfEventDto[] = [],
  commentEvents: BcfEventDto[] = [],
): void {
  clearSpatialHighlight();
  bcfPanel.replaceChildren();
  const back = document.createElement("button");
  back.textContent = "← Topics";
  back.addEventListener("click", () => void loadTopics());
  const title = document.createElement("h3");
  title.textContent = topic.title;
  bindSpatialHover(title, topicLinkedEntityIds(topic.reference_links));
  bcfPanel.append(back, title);

  bcfPanel.append(topicFacts(topic), ...topicNotes(topic));

  if ((topic.authorization?.topic_actions ?? []).includes("update")) {
    const edit = document.createElement("button");
    edit.textContent = "Edit Topic";
    edit.addEventListener("click", () => openTopicForm(topic));
    bcfPanel.append(edit);
  }
  for (const item of viewpoints) {
    const row = document.createElement("div");
    row.className = "viewpoint-row";
    const cameraEntityId = viewpointCameraEntity(viewer.store.quads, item.guid);
    bindSpatialHover(
      row,
      cameraEntityId
        ? [cameraEntityId]
        : topicLinkedEntityIds(topic.reference_links),
    );
    // The snapshot is what makes a Viewpoint recognisable. Without it the row
    // was a button over a set of coordinates nobody can picture, and the image
    // the service already stores was never shown anywhere. A thumbnail is
    // enough to tell two Viewpoints apart, which is all the row needs it for.
    if (item.snapshot && viewer.group.projectId) {
      const snapshot = document.createElement("img");
      snapshot.className = "viewpoint-snapshot";
      snapshot.loading = "lazy";
      snapshot.src = bcfClient.snapshotUrl(
        viewer.group.projectId,
        topic.guid,
        item.guid,
      );
      snapshot.alt = `Snapshot of the Viewpoint recorded for ${topic.title}`;
      // A Viewpoint whose image cannot be fetched still restores its camera.
      // Leaving a broken-image icon in the row would say the Viewpoint itself
      // is damaged, which it is not.
      snapshot.addEventListener("error", () => snapshot.remove());
      // The image is the obvious thing to click to go to the view it shows.
      snapshot.addEventListener(
        "click",
        () => void restoreViewpoint(item, row),
      );
      row.append(snapshot);
    }
    const restore = document.createElement("button");
    restore.className = "primary";
    // Not "Play": a Viewpoint is a recorded camera, not something with a
    // duration to play through. Pressing this moves the view to it.
    restore.textContent = "Go to Viewpoint";
    restore.addEventListener("click", () => void restoreViewpoint(item, row));
    row.append(restore);
    bcfPanel.append(row);
  }
  if (canCreate("createViewpoint")) {
    bcfPanel.append(captureViewpointControl(topic));
  }

  bcfPanel.append(
    ...topicTimeline(
      buildTopicTimeline({
        comments,
        topicEvents,
        commentEvents,
        topicGuid: topic.guid,
      }),
    ),
  );

  if (canCreate("createComment")) {
    bcfPanel.append(addCommentControl(topic));
  }
}

function addCommentControl(topic: BcfTopicDto): HTMLElement {
  const row = document.createElement("div");
  row.className = "comment-form";

  const text = document.createElement("textarea");
  text.placeholder = "Add a comment";
  text.className = "bcf-input";

  const submit = document.createElement("button");
  submit.className = "primary";
  submit.textContent = "Add comment";

  const error = document.createElement("p");
  error.className = "error";
  error.hidden = true;

  submit.addEventListener("click", () => {
    if (!viewer.group.projectId) return;
    if (text.value.trim() === "") {
      error.hidden = false;
      error.textContent = "A comment needs text.";
      return;
    }
    submit.disabled = true;
    error.hidden = true;
    void bcfClient
      .createComment(viewer.group.projectId, topic.guid, {
        comment: text.value.trim(),
      })
      .then(() => loadTopic(topic))
      .catch((cause: unknown) => {
        submit.disabled = false;
        error.hidden = false;
        error.textContent =
          cause instanceof Error ? cause.message : String(cause);
      });
  });

  row.append(text, submit, error);
  return row;
}
