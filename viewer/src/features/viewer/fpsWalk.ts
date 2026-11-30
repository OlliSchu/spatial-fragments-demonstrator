import { defaultViewDepth } from "../../domain/queryDefaults.js";
import type { SpatialQueryScope } from "../../domain/spatialQueryIntent.js";
import {
  clearOccurrenceSelection,
  coordinate,
} from "../selection/inspector.js";
import {
  fpsCrosshair,
  fpsEnterButton,
  fpsOverlay,
  inspector,
} from "./layout.js";
import { parts, viewer } from "./state.js";
import {
  abandonQueryPreview,
  availableScopes,
  defaultQueryDistance,
  openQueryBuilder,
  openSpatialMenu,
  referenceSpaceId,
  setQueryError,
  unitLabel,
} from "../spatial-query/spatialQuery.js";

/**
 * The walk-through overlay: where the camera is, and what it can ask (§11).
 *
 * The actions are buttons rather than keys, so a query can be started without
 * leaving the mode — pressing one releases pointer lock, which is what makes
 * the form usable, and the camera pose is captured before that happens.
 */
export function renderFpsOverlay(active: boolean): void {
  fpsCrosshair.hidden = !active;
  fpsEnterButton.hidden = active || viewer.context.cameraMode !== "perspective";
  if (!active) {
    fpsOverlay.hidden = true;
    fpsOverlay.replaceChildren();
    return;
  }

  fpsOverlay.replaceChildren();
  const title = document.createElement("strong");
  title.textContent = "FPS";
  const position = document.createElement("p");
  position.className = "fps-position";
  position.id = "fps-position";
  const reference = document.createElement("p");
  reference.className = "fps-reference";
  reference.textContent = `Reference space: ${
    viewer.dataset.labels.get(referenceSpaceId()) ?? referenceSpaceId()
  }`;
  const speed = document.createElement("p");
  speed.className = "fps-reference";
  speed.textContent = `Speed: 2.0 ${unitLabel()}/s · Shift to sprint`;

  const actions = document.createElement("div");
  actions.className = "fps-actions";
  const fromCamera = document.createElement("button");
  fromCamera.type = "button";
  fromCamera.textContent = "Query from camera";
  fromCamera.addEventListener("click", () => queryFromCamera());
  const atCrosshair = document.createElement("button");
  atCrosshair.type = "button";
  atCrosshair.textContent = "Query at crosshair";
  atCrosshair.addEventListener("click", () => queryAtCrosshair());
  const exit = document.createElement("button");
  exit.type = "button";
  exit.textContent = "Exit";
  exit.addEventListener("click", () => parts.viewport.exitFpsMode());
  actions.append(fromCamera, atCrosshair, exit);

  fpsOverlay.append(title, position, reference, speed, actions);
  fpsOverlay.hidden = false;
  updateFpsPosition(parts.viewport.cameraPose().position);
}

/** Writes the walking camera's position into the overlay, once per move. */
export function updateFpsPosition(position: [number, number, number]): void {
  const output = document.querySelector<HTMLParagraphElement>("#fps-position");
  if (!output) return;
  const [x, y, z] = position;
  output.textContent = `Position: X ${coordinate(x)} · Y ${coordinate(y)} · Z ${coordinate(z)}`;
}

/**
 * A query from where the user is standing (§12).
 *
 * The camera position is already in the context root's frame, which is the
 * frame the query names — the same one a picked point uses.
 */
function queryFromCamera(): void {
  const pose = parts.viewport.cameraPose();
  // Captured before the lock is released, because leaving the mode is what
  // makes the form reachable and the camera may drift on the way out.
  parts.viewport.exitFpsMode();
  openQueryBuilder(
    {
      origin: {
        kind: "camera",
        position: pose.position,
        direction: pose.direction,
        referenceSpaceId: referenceSpaceId(),
      },
      targetRoles: [],
      relationship: "withinDistance",
      distance: defaultQueryDistance(),
      scope: availableScopes()[0]?.scope ?? { kind: "project" },
    },
    "FPS camera position",
  );
}

/**
 * A query from what the crosshair is aimed at (§12).
 *
 * A ray that met something offers both origins, exactly as a right click
 * does. A ray that met nothing does not invent a depth: the user is asked for
 * one, and the resulting point is previewed before the query is built.
 */
function queryAtCrosshair(): void {
  const hit = parts.viewport.pickAtCrosshair();
  const scope = availableScopes()[0]?.scope ?? { kind: "project" };
  parts.viewport.exitFpsMode();

  if (!hit.point) {
    openCrosshairDepthPrompt(scope);
    return;
  }

  // The same menu the pointer opens, so the two paths cannot diverge: the
  // crosshair offers both the hit point and the hit occurrence as origins.
  openSpatialMenu({
    clientX: window.innerWidth / 2,
    clientY: window.innerHeight / 2,
    ...(hit.candidate ? { candidate: hit.candidate } : {}),
    point: hit.point,
  });
}

/**
 * Asks how far along the view a crosshair that met nothing should reach.
 *
 * Required rather than guessed (§19.21): a depth invented here would put the
 * query origin somewhere the user never indicated. The point is drawn as the
 * distance is typed, so it is confirmed by sight before it is used.
 */
function openCrosshairDepthPrompt(scope: SpatialQueryScope): void {
  // The point it draws is a query origin being chosen, so it is abandoned by
  // the same things that abandon the form it leads into.
  viewer.queryBuilderOpen = true;
  inspector.className = "";
  inspector.replaceChildren();
  const title = document.createElement("h3");
  title.textContent = "Query at crosshair";
  const note = document.createElement("p");
  note.className = "inspector-note";
  note.textContent =
    "The crosshair met nothing. State how far along the view direction the query origin lies.";

  const control = document.createElement("label");
  control.className = "query-field";
  const name = document.createElement("span");
  name.textContent = `Distance along view (${unitLabel()})`;
  const distance = document.createElement("input");
  distance.type = "number";
  distance.min = "0";
  distance.step = "0.1";
  distance.value = String(defaultViewDepth(viewer.context.bounds));
  control.append(name, distance);

  const preview = (): [number, number, number] => {
    const point = parts.viewport.pointAlongView(Number(distance.value) || 0);
    parts.viewport.showQueryPreview({ point });
    return point;
  };
  distance.addEventListener("input", () => preview());

  const actions = document.createElement("div");
  actions.className = "query-actions";
  const confirm = document.createElement("button");
  confirm.type = "button";
  confirm.className = "query-run";
  confirm.textContent = "Use this point";
  confirm.addEventListener("click", () => {
    const point = preview();
    openQueryBuilder(
      {
        origin: {
          kind: "pickedPoint",
          position: point,
          referenceSpaceId: referenceSpaceId(),
        },
        targetRoles: [],
        relationship: "withinDistance",
        distance: defaultQueryDistance(),
        scope,
      },
      "Point along the view direction",
    );
  });
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = "Cancel";
  cancel.addEventListener("click", () => {
    abandonQueryPreview();
    clearOccurrenceSelection();
  });
  actions.append(confirm, cancel);

  inspector.append(title, note, control, actions);
  preview();
}

/** Binds the button that starts the walk through the model. */
export function bindFpsButton(): void {
  fpsEnterButton.addEventListener("click", () => {
    void parts.viewport
      .enterFpsMode()
      .catch((error: unknown) => setQueryError(error));
  });
}
