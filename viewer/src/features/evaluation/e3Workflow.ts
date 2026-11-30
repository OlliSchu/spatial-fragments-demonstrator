import {
  eventsFromRows,
  type SparqlRow,
} from "#shared/evaluation/bcf-events/index.js";

import TOPIC_EVENTS from "../../../../semantic/queries/bcf-api/topic-events.sparql?raw";
import TOPIC_GRAPH from "../../../../semantic/queries/evaluation/e3/topic-graph.rq?raw";
import VIEWPOINTS_GRAPH from "../../../../semantic/queries/evaluation/e3/viewpoints-graph.rq?raw";
import { withValue } from "../../domain/queryParameters.js";
import type {
  BcfEventDto,
  BcfExtensionsDto,
  BcfProjectDto,
  BcfTopicDto,
  BcfViewpointDto,
  CreateViewpointDto,
} from "../../domain/bcfDtos.js";
import {
  type E3Endpoints,
  E3RequestError,
  E3Session,
  nquadsToTurtle,
} from "../../api/e3Requests.js";
import { eventChanges, type E3Exchange } from "../../domain/e3Exchange.js";
import { field, fillSelect, terms } from "../../components/e3/elements.js";
import { eventTables } from "../../components/e3/eventTables.js";
import {
  ExchangeViews,
  renderExchange,
  type GraphOfRead,
} from "../../components/e3/exchangeView.js";
import { localName } from "../../lib/iri.js";
import type { EvaluationScenario } from "../../domain/scenarioManifest.js";
import {
  type PageImage,
  showImageFile,
  showPageImage,
} from "../../components/pageImage.js";
import { button, make } from "../../lib/dom.js";

/**
 * The E3 tab: the BCF workflow, run by hand, one request at a time.
 *
 * Each step sends BCF API requests to the BCF service, as the user that the
 * tab names with `Authorization: Bearer`. The step shows each of its requests.
 * A request shows the JSON of the API, or the graph: the triples that a write
 * added and removed, or the triples that a read comes from. Nothing is checked
 * automatically: the user reads the result, looks through the cameras in the
 * scene, and opens the downloaded `.bcfzip` in BCF software.
 *
 * One step runs at a time. While a step runs, the buttons of all steps are
 * off, so a second click cannot send a request twice.
 *
 * The gateway keeps the writes in memory. A restart of the gateway
 * gives the authored graph again.
 */

export interface E3WorkflowOptions {
  scenario: EvaluationScenario;
  endpoints: E3Endpoints;
  /** The project that the gateway serves. */
  loadedProject: () => string | undefined;
  /** Asks, then switches the gateway. True when the project is loaded. */
  ensureProject: (project: string) => Promise<boolean>;
  showProjectAsset: () => void;
  labelOf: (entityId: string) => string | undefined;
  /** The picture spaces in the Project Asset Space that can give a camera. */
  pictures: () => string[];
  /** The picture of a picture space. */
  imageOf: (entityId: string) => PageImage | undefined;
  /** Puts the camera of the scene on the camera that took a picture. */
  lookThroughPicture: (entityId: string) => void;
  /** Hides each picture of `pictures` in the scene, except `entityId`. */
  showOnlyPicture: (entityId: string, pictures: readonly string[]) => void;
  /** Shows all pictures in the scene again. */
  showAllPictures: () => void;
  pictureViewpoint: (entityId: string) => Promise<CreateViewpointDto>;
  /** Puts the camera of the scene on the camera of a Viewpoint. */
  lookThrough: (viewpoint: BcfViewpointDto) => Promise<void>;
  /** Selects a space in the scene. */
  showEntity: (entityId: string) => void;
  /** Shows or hides the IFC models of the scene. */
  setModelVisible: (visible: boolean) => void;
  /** Reloads the scene after a write. */
  onGraphChanged: () => Promise<void>;
}

export interface E3WorkflowHandle {
  element: HTMLElement;
  /** Loads the project, the users, and the Topics. Call it when the tab opens. */
  activate(): Promise<void>;
  /** Shows all pictures in the scene again. Call it when the tab closes. */
  deactivate(): void;
}

interface FrameDto {
  space_iri: string;
  label?: string;
  types: string[];
}

export function renderE3Workflow(options: E3WorkflowOptions): E3WorkflowHandle {
  const { scenario } = options;
  const session = new E3Session(options.endpoints);
  const element = make("div", "e3-workflow");

  const notice = make("p", "e3-notice");
  const status = make("p", "e3-status");
  status.setAttribute("role", "status");

  // Settings: who sends the requests. The Topic of steps 2 to 4 has its own
  // select after step 1, because step 1 always creates a new Topic.
  const userSelect = make("select");
  const topicSelect = make("select");
  const pictureSelect = make("select");
  const lookButton = button(
    "Look through the picture",
    "Put the camera of the scene on the camera that took the picture",
  );
  lookButton.addEventListener("click", lookThroughPicture);
  const modelBox = make("input");
  modelBox.type = "checkbox";
  modelBox.checked = true;
  const modelLabel = make("label", "e3-check");
  modelLabel.append(modelBox, " Show the IFC model");
  modelBox.addEventListener("change", () =>
    options.setModelVisible(modelBox.checked),
  );
  const settings = make("div", "e3-settings");
  settings.append(field("Act as", userSelect), modelLabel);

  const steps = make("ol", "e3-steps");

  element.append(notice, settings, status, steps);

  let projectId: string | undefined;
  let extensions: BcfExtensionsDto | undefined;
  let frames: FrameDto[] = [];
  let pendingTopic: BcfTopicDto | undefined;
  /** The view of every request. A switch in one request changes all. */
  const views = new ExchangeViews();
  /** The buttons that send requests. They are off while a step runs. */
  const actions = new Map<HTMLButtonElement, boolean>();
  let busy = false;
  let ready = false;

  const currentTopic = (): string | undefined => topicSelect.value || undefined;
  const user = (): string | undefined => userSelect.value || undefined;
  const topicsPath = () =>
    `/projects/${encodeURIComponent(projectId ?? "")}/topics`;

  function setStatus(text: string, error = false): void {
    status.textContent = text;
    status.classList.toggle("error", error);
  }

  function action(text: string, needsTopic = false): HTMLButtonElement {
    const item = button(text);
    item.classList.add("e3-action");
    item.disabled = true;
    actions.set(item, needsTopic);
    return item;
  }

  function updateActions(): void {
    for (const [item, needsTopic] of actions) {
      item.disabled = busy || !ready || (needsTopic && !currentTopic());
    }
    topicSelect.disabled = busy || !ready;
    pictureSelect.disabled = busy || !ready;
    lookButton.disabled = busy || !ready || !pictureSelect.value;
    userSelect.disabled = busy || !ready;
  }

  topicSelect.addEventListener("change", updateActions);
  updateActions();

  /** The graph of a read: a CONSTRUCT query with the GUID of the Topic. */
  function graphOfTopic(
    query: string,
    fileName: string,
    topicGuid: string,
  ): GraphOfRead {
    const turtle = session
      .construct(withValue(query, "topicGuid", JSON.stringify(topicGuid)))
      .then(nquadsToTurtle);
    // The step shows the error when the user opens the graph.
    turtle.catch(() => undefined);
    return { query: fileName, turtle };
  }

  /**
   * Runs one step: turns the buttons off, sends, and shows the requests and
   * an error in the step.
   */
  async function run(
    trigger: HTMLButtonElement,
    output: HTMLElement,
    work: () => Promise<void>,
  ): Promise<void> {
    if (busy) return;
    busy = true;
    updateActions();
    trigger.classList.add("e3-busy");
    trigger.setAttribute("aria-busy", "true");
    output.replaceChildren();
    setStatus("Sending…");
    try {
      await work();
      setStatus("");
    } catch (error) {
      if (error instanceof E3RequestError && error.exchange) {
        output.append(renderExchange(error.exchange, views));
      }
      const message = error instanceof Error ? error.message : String(error);
      output.append(make("p", "evaluation-error", message));
      setStatus("The request failed.", true);
    } finally {
      busy = false;
      updateActions();
      trigger.classList.remove("e3-busy");
      trigger.removeAttribute("aria-busy");
    }
  }

  /**
   * Sends one request and shows it in the output of the step. `graph` gives
   * the triples of a read.
   */
  async function send(
    output: HTMLElement,
    method: E3Exchange["method"],
    path: string,
    request: {
      body?: unknown;
      asUser?: boolean;
      graph?: () => GraphOfRead;
    } = {},
  ): Promise<E3Exchange> {
    const exchange = await session.send(method, path, {
      ...(request.asUser && user() ? { user: user()! } : {}),
      ...(request.body === undefined ? {} : { body: request.body }),
    });
    output.append(renderExchange(exchange, views, request.graph?.()));
    if (exchange.commits.length > 0) {
      await options.onGraphChanged();
      showOnlySelectedPicture();
    }
    return exchange;
  }

  /**
   * A read that the tab needs for its own controls, for example the list of
   * Topics. It is not one of the steps, so the list of requests leaves it out.
   */
  async function read<T>(path: string): Promise<T> {
    return (await session.send("GET", path)).responseBody as T;
  }

  async function reloadTopics(selected = currentTopic()): Promise<void> {
    const topics = await read<BcfTopicDto[]>(topicsPath());
    fillSelect(topicSelect, [
      { value: "", label: "Select a Topic" },
      ...topics.map((topic) => ({
        value: topic.guid,
        label: `${topic.title} (${topic.topic_status ?? "no status"})`,
      })),
    ]);
    topicSelect.value = topics.some((topic) => topic.guid === selected)
      ? (selected ?? "")
      : "";
    if (
      pendingTopic &&
      !topics.some((topic) => topic.guid === pendingTopic?.guid)
    ) {
      pendingTopic = undefined;
      createButton.textContent = "Create Topic from picture";
    }
  }

  function step(
    title: string,
    description: string,
    controls: HTMLElement[],
    output: HTMLElement,
  ): void {
    const item = make("li", "e3-step");
    const row = make("div", "e3-controls");
    row.append(...controls);
    item.append(
      make("h3", undefined, title),
      make("p", "evaluation-description", description),
      row,
      output,
    );
    steps.append(item);
  }

  /** The Topic that steps 2 to 4 read and change. */
  function topicBar(): HTMLElement {
    const item = make("li", "e3-topic");
    item.append(
      field("Topic of steps 2 to 4", topicSelect),
      make(
        "p",
        "evaluation-description",
        "Step 1 selects the Topic that it creates. You can select a different Topic of the project.",
      ),
    );
    return item;
  }

  // Step 1: create a Topic with the camera and snapshot of the picture.
  const createOutput = make("div", "e3-output");
  const picturePreview = make("img", "e3-picture-preview");
  /** The title that the tab made from the picture. The user can change it. */
  let pictureTitle = "";
  pictureSelect.addEventListener("change", showPicture);
  const titleInput = make("input");
  const typeSelect = make("select");
  const createButton = action("Create Topic from picture");
  createButton.addEventListener("click", () =>
    run(createButton, createOutput, async () => {
      const picture = pictureSelect.value;
      if (!picture) throw new Error("Select a picture first.");
      if (!typeSelect.value) throw new Error("The project has no Topic type.");
      const viewpoint = await options.pictureViewpoint(picture);
      if (!viewpoint.snapshot)
        throw new Error("The picture could not be loaded.");
      if (!pendingTopic) {
        pendingTopic = (
          await send(createOutput, "POST", topicsPath(), {
            body: {
              title: titleInput.value,
              topic_status: extensions?.topic_status.find(
                (item) => item.toLowerCase() === "open",
              ),
              topic_type: typeSelect.value,
              reference_links: [picture],
            },
            asUser: true,
          })
        ).responseBody as BcfTopicDto;
      }
      const created = pendingTopic;
      createButton.textContent = "Retry adding the Viewpoint";
      await send(
        createOutput,
        "POST",
        `${topicsPath()}/${created.guid}/viewpoints`,
        {
          body: viewpoint,
          asUser: true,
        },
      );
      pendingTopic = undefined;
      createButton.textContent = "Create Topic from picture";
      await reloadTopics(created.guid);
      createOutput.append(
        make(
          "p",
          "evaluation-note",
          `The Topic “${created.title}” is selected.`,
        ),
      );
    }),
  );
  step(
    "1 · Create a Topic",
    "Select a picture. The new Topic has a link to the picture. Its Viewpoint uses the picture as its snapshot and the camera that took it.",
    [
      field("Picture", pictureSelect),
      lookButton,
      picturePreview,
      field("Title", titleInput),
      field("Type", typeSelect),
      createButton,
    ],
    createOutput,
  );
  steps.append(topicBar());

  // Step 2: read a Topic, its Viewpoints, and their cameras in the graph.
  const readOutput = make("div", "e3-output");
  const readButton = action("Read the Topic", true);
  readButton.addEventListener("click", () =>
    run(readButton, readOutput, async () => {
      const guid = currentTopic();
      if (!guid) throw new Error("Select a Topic first.");
      await send(readOutput, "GET", `${topicsPath()}/${guid}`, {
        graph: () => graphOfTopic(TOPIC_GRAPH, "topic-graph.rq", guid),
      });
      const viewpoints = (
        await send(readOutput, "GET", `${topicsPath()}/${guid}/viewpoints`, {
          graph: () =>
            graphOfTopic(VIEWPOINTS_GRAPH, "viewpoints-graph.rq", guid),
        })
      ).responseBody as BcfViewpointDto[];
      if (viewpoints.length === 0) {
        readOutput.append(
          make("p", "evaluation-note", "The Topic has no Viewpoint."),
        );
      }
      for (const viewpoint of viewpoints) {
        readOutput.append(await viewpointCard(guid, viewpoint));
      }
    }),
  );
  step(
    "2 · Read the Topic",
    "Read the Topic and its Viewpoints. Open a request to see the JSON or the triples in the graph. Use the Viewpoint to look through the camera.",
    [readButton],
    readOutput,
  );

  async function viewpointCard(
    topicGuid: string,
    viewpoint: BcfViewpointDto,
  ): Promise<HTMLElement> {
    const card = make("div", "e3-viewpoint");
    card.append(make("h4", undefined, `Viewpoint ${viewpoint.guid}`));
    const rows = await session.select(
      withValue(
        scenario.variants[0]!.text,
        "viewpointGuid",
        JSON.stringify(viewpoint.guid),
      ),
    );
    card.append(
      make("p", "evaluation-note", "In the graph (viewpoint-camera.rq):"),
      ...rows.map((row) =>
        terms(
          Object.fromEntries(
            ["camera", "isObservation", "pose", "snapshot"].map((name) => [
              name,
              row[name]?.value ?? "—",
            ]),
          ),
        ),
      ),
    );
    const actions = make("div", "e3-controls");
    const look = button(
      "Look through the camera",
      "Put the camera of the scene on the camera of this Viewpoint",
    );
    look.addEventListener("click", () => void options.lookThrough(viewpoint));
    actions.append(look);
    const pose = rows[0]?.pose?.value;
    if (pose) {
      const show = button("Select the camera space");
      show.addEventListener("click", () => options.showEntity(pose));
      actions.append(show);
    }
    card.append(actions);
    if (viewpoint.snapshot) {
      const image = make("img", "e3-snapshot");
      image.alt = `Snapshot of Viewpoint ${viewpoint.guid}`;
      showImageFile(
        image,
        `${options.endpoints.bcfRoot}${topicsPath()}/${topicGuid}/viewpoints/${viewpoint.guid}/snapshot`,
      );
      card.append(image);
    }
    return card;
  }

  // Step 3: change the status.
  const statusOutput = make("div", "e3-output");
  const statusSelect = make("select");
  const statusButton = action("Change the status", true);
  statusButton.addEventListener("click", () =>
    run(statusButton, statusOutput, async () => {
      const guid = currentTopic();
      if (!guid) throw new Error("Select a Topic first.");
      await send(statusOutput, "PUT", `${topicsPath()}/${guid}`, {
        body: { topic_status: statusSelect.value },
        asUser: true,
      });
      await reloadTopics(guid);
    }),
  );
  step(
    "3 · Change the status",
    "PUT the new status, as the user in “Act as”. Change the user between the changes to have two people in the history.",
    [field("Status", statusSelect), statusButton],
    statusOutput,
  );

  // Step 4: the event log, next to the derivation from provenance.
  const eventsOutput = make("div", "e3-output");
  const eventsButton = action("Read the event log", true);
  eventsButton.addEventListener("click", () =>
    run(eventsButton, eventsOutput, async () => {
      const guid = currentTopic();
      if (!guid) throw new Error("Select a Topic first.");
      const events = (
        await send(eventsOutput, "GET", `${topicsPath()}/${guid}/events`, {
          graph: () => graphOfTopic(TOPIC_GRAPH, "topic-graph.rq", guid),
        })
      ).responseBody as BcfEventDto[];
      const derived = eventsFromRows(
        (await session.select(TOPIC_EVENTS)) as unknown as SparqlRow[],
        guid,
      );
      eventsOutput.append(
        ...eventTables(
          events.map((event) => ({
            date: event.date,
            author: event.author,
            changes: eventChanges(event.events),
          })),
          derived.map((event) => ({
            date: event.date,
            author: event.author,
            changes: eventChanges(event.actions),
          })),
        ),
      );
    }),
  );
  step(
    "4 · Read the event log",
    "GET the events of the Topic. The graph stores no event: the second table derives the events from the reifiers and the activities in the graph. Compare the time, the author, and the value of each event with your requests.",
    [eventsButton],
    eventsOutput,
  );

  // Step 5: the BCF XML export.
  const exportOutput = make("div", "e3-output");
  const frameSelect = make("select");
  const frameNote = make("p", "evaluation-note e3-frame-note");
  const exportButton = action("Download the .bcfzip");
  exportButton.addEventListener("click", () =>
    run(exportButton, exportOutput, async () => {
      const frame = frameSelect.value;
      const path = `/projects/${encodeURIComponent(projectId ?? "")}/bcfzip${
        frame ? `?frame=${encodeURIComponent(frame)}` : ""
      }`;
      const archive = await session.bytes(path);
      const name = `${scenario.project}-e3.bcfzip`;
      const link = make("a");
      link.href = URL.createObjectURL(archive);
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 0);
      exportOutput.append(
        make(
          "p",
          "evaluation-note",
          `Downloaded ${name} (${Math.round(archive.size / 1024)} KB). It has every Topic of the project, also the Topics of this session.`,
        ),
      );
    }),
  );
  step(
    "5 · Download the BCF XML",
    "GET the project as a .bcfzip. Check the file with `npm run eval:e3:bcfzip -- <file>`, then open it with the IFC model in BIMcollab Zoom or other BCF software.",
    [field("Frame", frameSelect), exportButton, frameNote],
    exportOutput,
  );

  function fillExtensions(): void {
    const values = (items: readonly string[] = []) =>
      items.map((item) => ({ value: item, label: item }));
    fillSelect(userSelect, values(extensions?.users));
    // BCF XML requires a non-empty TopicType, so a Topic of E3 always has one.
    fillSelect(typeSelect, values(extensions?.topic_type));
    const defect = extensions?.topic_type.find(
      (item) => item.toLowerCase() === "defect",
    );
    if (defect) typeSelect.value = defect;
    fillSelect(statusSelect, values(extensions?.topic_status));
  }

  function pictureLabel(entityId: string): string {
    return options.labelOf(entityId) ?? localName(entityId);
  }

  /** Shows the selected picture, and gives the title its name. */
  function showPicture(): void {
    const picture = pictureSelect.value;
    const image = picture ? options.imageOf(picture) : undefined;
    picturePreview.hidden = !image;
    if (image) {
      picturePreview.alt = `Picture ${pictureLabel(picture)}`;
      showPageImage(picturePreview, image);
    }
    const title = picture ? `Inspect ${pictureLabel(picture)}` : "";
    if (titleInput.value === pictureTitle) titleInput.value = title;
    pictureTitle = title;
    showOnlySelectedPicture();
  }

  /** Hides the other pictures in the scene, so the user sees which one is selected. */
  function showOnlySelectedPicture(): void {
    const picture = pictureSelect.value;
    if (!picture) return;
    const pictures = [...pictureSelect.options].map((item) => item.value);
    options.showOnlyPicture(picture, pictures);
  }

  function lookThroughPicture(): void {
    try {
      options.lookThroughPicture(pictureSelect.value);
      showOnlySelectedPicture();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error), true);
    }
  }

  /** Fills the pictures, and selects the picture of the scenario. */
  function fillPictures(): void {
    const items = options
      .pictures()
      .map((entityId) => ({ value: entityId, label: pictureLabel(entityId) }))
      .sort((left, right) =>
        left.label.localeCompare(right.label, undefined, { numeric: true }),
      );
    if (items.length === 0) {
      throw new Error("The Project Asset Space has no picture with a camera.");
    }
    fillSelect(pictureSelect, items);
    if (items.some((item) => item.value === scenario.pictureSpace)) {
      pictureSelect.value = scenario.pictureSpace!;
    }
    showPicture();
  }

  /**
   * Fills the two frames that BCF software needs: the volume space of the IFC
   * model, from the manifest, and the reference space of the project.
   */
  function fillFrames(): void {
    const ifcFrame = frames.find(
      (frame) => frame.space_iri === scenario.exportFrame,
    );
    const ifcLabel = ifcFrame
      ? (ifcFrame.label ?? localName(ifcFrame.space_iri))
      : undefined;
    fillSelect(frameSelect, [
      ...(ifcFrame
        ? [
            {
              value: ifcFrame.space_iri,
              label: `${ifcLabel} · volume space of the IFC model`,
            },
          ]
        : []),
      { value: "", label: "Project Asset Space · reference space" },
    ]);
    // BCF software opens the IFC model, so its frame is the default.
    frameSelect.value = ifcFrame?.space_iri ?? "";
    frameNote.hidden = !ifcFrame;
    frameNote.textContent = ifcFrame
      ? `The volume space “${ifcLabel}” is the space of the IFC model. Its name does not show this. In this frame, BCF software places the cameras on the IFC model. In the Project Asset Space, the cameras have the coordinates of the project. These coordinates do not agree with the coordinates of the IFC model.`
      : "";
  }

  return {
    element,
    deactivate: () => options.showAllPictures(),
    async activate() {
      ready = false;
      updateActions();
      const project = scenario.project;
      notice.textContent = `E3 uses the project ${project}. The graph gateway keeps the writes in memory: restart it to get the authored graph again.`;
      if (options.loadedProject() !== project) {
        if (!(await options.ensureProject(project))) {
          setStatus(
            `E3 needs the project ${project}. The gateway serves ${options.loadedProject() ?? "another project"}.`,
            true,
          );
          return;
        }
      }
      try {
        options.showProjectAsset();
        options.setModelVisible(modelBox.checked);
        fillPictures();
        const earlier = await session.sync();
        const projects = await read<BcfProjectDto[]>("/projects");
        projectId = projects[0]?.project_id;
        if (!projectId) throw new Error("The BCF service has no project.");
        extensions = await read<BcfExtensionsDto>(
          `/projects/${projectId}/extensions`,
        );
        frames = await read<FrameDto[]>(`/projects/${projectId}/frames`);
        fillExtensions();
        fillFrames();
        await reloadTopics();
        ready = true;
        setStatus(
          earlier === 0
            ? "The graph is in its authored state."
            : `The gateway session has ${earlier} earlier commit(s). Restart the gateway for the authored state.`,
        );
      } catch (error) {
        setStatus(error instanceof Error ? error.message : String(error), true);
      } finally {
        updateActions();
      }
    },
  };
}
