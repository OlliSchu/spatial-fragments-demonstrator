import { ROLE_APPEARANCE, type EntityRole } from "../domain/entityRoles.js";
import {
  isRelationshipAvailable,
  RELATIONSHIP_LABEL,
  requiredParameters,
  unsupportedReason,
  type GeometryMode,
  type SpatialQueryIntent,
  type SpatialQueryScope,
  type SpatialRelationship,
} from "../domain/spatialQueryIntent.js";

/**
 * The compact spatial-query form, rendered into the existing inspector (§6).
 *
 * It edits an intent and nothing else: it never builds a query, never talks to
 * the transport, and never mentions SPARQL, WKT or a predicate name. The
 * caller runs the intent and owns the preview.
 */

/** The roles a user can ask for, in the order the menu lists them. */
const TARGET_ROLES: EntityRole[] = [
  "document",
  "observation",
  "damage",
  "element",
  "space",
  "site",
  "building",
  "storey",
  "model",
];

const RELATIONSHIPS: SpatialRelationship[] = [
  "withinDistance",
  "nearest",
  "inside",
  "contains",
  "intersects",
  "touches",
];

export interface QueryBuilderOptions {
  intent: SpatialQueryIntent;
  /** Names the origin in words the user recognises, e.g. `Room 1.14`. */
  originLabel: string;
  /** The unit the scene declares, shown beside a distance. Never converted. */
  unitLabel: string;
  scopes: Array<{ scope: SpatialQueryScope; label: string }>;
  onPreview: (intent: SpatialQueryIntent) => void;
  onRun: (intent: SpatialQueryIntent) => void;
  onCancel: () => void;
}

/**
 * The form, and the one way to change it from outside.
 *
 * The origin of a picked-point query can be moved by its gizmo in the scene as
 * well as typed into the fields here, and both have to leave the form saying
 * the same thing. The intent lives in the closure, so a drag reaches it through
 * `setOrigin` rather than by re-rendering the form — re-rendering while the
 * user is dragging would rebuild the very fields they are watching.
 */
export interface QueryBuilderHandle {
  element: HTMLElement;
  /**
   * Puts the origin at a new point, as the scene's gizmo reports it.
   *
   * Only the coordinate readouts are rewritten, not the whole form: this
   * arrives continuously during a drag. Ignored for an origin that is not a
   * picked point, which has no position of its own to set.
   */
  setOrigin: (position: [number, number, number]) => void;
}

function field(labelText: string, control: HTMLElement): HTMLElement {
  const wrapper = document.createElement("label");
  wrapper.className = "query-field";
  const name = document.createElement("span");
  name.textContent = labelText;
  wrapper.append(name, control);
  return wrapper;
}

/**
 * Builds the form and returns its root.
 *
 * Every edit re-renders the controls, because which controls belong on screen
 * is itself part of the answer: choosing "Nearest" has to replace the distance
 * field with a count, not add one beside it (§6).
 */
export function renderQueryBuilder(
  options: QueryBuilderOptions,
): QueryBuilderHandle {
  const root = document.createElement("section");
  root.className = "query-builder";
  let intent = options.intent;
  /** The three coordinate boxes, while a picked point is being edited. */
  let originInputs: HTMLInputElement[] = [];

  const draw = (): void => {
    root.replaceChildren();
    originInputs = [];

    const title = document.createElement("h3");
    title.textContent = "Spatial query";
    root.append(title);

    const origin = document.createElement("p");
    origin.className = "query-origin";
    origin.textContent = options.originLabel;
    root.append(origin);

    // A picked point landed where a ray happened to meet the scene. The gizmo
    // in the viewport places it by hand; these say where it now is, to the
    // number, and let it be set outright when a drag is not precise enough.
    if (intent.origin.kind === "pickedPoint") {
      const coordinates = document.createElement("div");
      coordinates.className = "query-point";
      originInputs = ["X", "Y", "Z"].map((axis, index) => {
        const box = document.createElement("input");
        box.type = "number";
        box.step = "0.01";
        box.setAttribute("aria-label", `Origin ${axis}`);
        box.value = String(round(position(intent)[index] ?? 0));
        box.addEventListener("input", () => {
          if (intent.origin.kind !== "pickedPoint") return;
          const next: [number, number, number] = [...position(intent)];
          next[index] = Number(box.value);
          intent = { ...intent, origin: { ...intent.origin, position: next } };
          options.onPreview(intent);
        });
        const cell = document.createElement("label");
        cell.className = "query-point-axis";
        const name = document.createElement("span");
        name.textContent = axis;
        cell.append(name, box);
        coordinates.append(cell);
        return box;
      });
      root.append(field(`Origin (${options.unitLabel})`, coordinates));
    }

    // Find: which roles come back. Multiple, because "pictures and topics" is
    // one question rather than two.
    const find = document.createElement("div");
    find.className = "query-roles";
    for (const role of TARGET_ROLES) {
      const item = document.createElement("label");
      item.className = "query-role";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = intent.targetRoles.includes(role);
      box.addEventListener("change", () => {
        const roles = new Set(intent.targetRoles);
        if (box.checked) roles.add(role);
        else roles.delete(role);
        intent = { ...intent, targetRoles: [...roles] };
        options.onPreview(intent);
      });
      const name = document.createElement("span");
      name.textContent = ROLE_APPEARANCE[role].label;
      item.append(box, name);
      find.append(item);
    }
    root.append(field("Find", find));

    // Relationship: only the ones this origin can actually answer.
    const relationship = document.createElement("select");
    for (const candidate of RELATIONSHIPS) {
      if (!isRelationshipAvailable(intent.origin.kind, candidate)) continue;
      const option = document.createElement("option");
      option.value = candidate;
      option.textContent = RELATIONSHIP_LABEL[candidate];
      relationship.append(option);
    }
    relationship.value = intent.relationship;
    relationship.addEventListener("change", () => {
      intent = {
        ...intent,
        relationship: relationship.value as SpatialRelationship,
      };
      draw();
      options.onPreview(intent);
    });
    root.append(field("Relationship", relationship));

    const needs = requiredParameters(intent.relationship);
    if (needs.distance) {
      const distance = document.createElement("input");
      distance.type = "number";
      distance.min = "0";
      distance.step = "0.1";
      distance.value = String(intent.distance ?? 2);
      distance.addEventListener("input", () => {
        intent = { ...intent, distance: Number(distance.value) };
        options.onPreview(intent);
      });
      root.append(field(`Distance (${options.unitLabel})`, distance));
    }
    if (needs.count) {
      const count = document.createElement("input");
      count.type = "number";
      count.min = "1";
      count.step = "1";
      count.value = String(intent.nearestCount ?? 10);
      count.addEventListener("input", () => {
        intent = { ...intent, nearestCount: Number(count.value) };
        options.onPreview(intent);
      });
      root.append(field("Results", count));

      const maximum = document.createElement("input");
      maximum.type = "number";
      maximum.min = "0";
      maximum.step = "0.1";
      maximum.placeholder = "Optional";
      maximum.value =
        intent.distance === undefined ? "" : String(intent.distance);
      maximum.addEventListener("input", () => {
        intent = {
          ...intent,
          distance: maximum.value === "" ? undefined : Number(maximum.value),
        };
        options.onPreview(intent);
      });
      root.append(field(`Maximum distance (${options.unitLabel})`, maximum));
    }

    const scope = document.createElement("select");
    for (const [index, entry] of options.scopes.entries()) {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = entry.label;
      scope.append(option);
    }
    scope.value = String(
      Math.max(
        options.scopes.findIndex(
          (entry) => entry.scope.kind === intent.scope.kind,
        ),
        0,
      ),
    );
    scope.addEventListener("change", () => {
      const chosen = options.scopes[Number(scope.value)];
      if (chosen) intent = { ...intent, scope: chosen.scope };
      options.onPreview(intent);
    });
    root.append(field("Scope", scope));

    root.append(
      renderAdvanced(intent, (next) => {
        intent = next;
        draw();
        options.onPreview(intent);
      }),
    );

    // Stated before the buttons, so a refusal explains itself rather than
    // arriving as an empty result list (§15).
    const reason = unsupportedReason(intent);
    if (reason) {
      const note = document.createElement("p");
      note.className = "query-unsupported";
      note.setAttribute("role", "status");
      note.textContent = reason.message;
      root.append(note);
    }

    const actions = document.createElement("div");
    actions.className = "query-actions";
    const run = document.createElement("button");
    run.type = "button";
    run.className = "query-run";
    run.textContent = "Run query";
    run.disabled = Boolean(reason);
    run.addEventListener("click", () => options.onRun(intent));
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "Cancel";
    cancel.addEventListener("click", () => options.onCancel());
    actions.append(run, cancel);
    root.append(actions);
  };

  draw();
  options.onPreview(intent);
  return {
    element: root,
    setOrigin: (next) => {
      if (intent.origin.kind !== "pickedPoint") return;
      intent = { ...intent, origin: { ...intent.origin, position: next } };
      // The boxes are rewritten in place; the form is not redrawn. This runs
      // on every frame of a drag, and replacing the controls under the user
      // would take the focus and the caret with it.
      for (const [index, box] of originInputs.entries()) {
        box.value = String(round(next[index] ?? 0));
      }
      // The buffer is drawn around this point, so it has to be redrawn as the
      // point moves — that is the whole reason to drag it in view of the scene.
      options.onPreview(intent);
    },
  };
}

/**
 * Trims a dragged coordinate to something a number box can show.
 *
 * A gizmo produces full float precision, which spills out of the field and
 * reads as noise. Two decimals is finer than anything that can be pointed at
 * on screen, and the value is only ever narrowed here for display — the intent
 * keeps whatever was typed.
 */
function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** The position of a picked-point origin; the zero point for any other. */
function position(intent: SpatialQueryIntent): [number, number, number] {
  return intent.origin.kind === "pickedPoint"
    ? intent.origin.position
    : [0, 0, 0];
}

/**
 * The controls a reader does not need to see to ask an ordinary question.
 *
 * Geometry mode is offered even though only two of its values are answerable,
 * because the third explains what the service cannot do rather than pretending
 * the choice is absent.
 */
function renderAdvanced(
  intent: SpatialQueryIntent,
  onChange: (next: SpatialQueryIntent) => void,
): HTMLElement {
  const advanced = document.createElement("details");
  advanced.className = "query-advanced";
  const summary = document.createElement("summary");
  summary.textContent = "Advanced";
  advanced.append(summary);

  if (intent.origin.kind === "occurrence") {
    const geometry = document.createElement("select");
    for (const [value, label] of [
      ["auto", "Automatic"],
      ["boundingBox", "Bounding box"],
      ["centroid", "Centroid"],
      ["actual", "Actual geometry (not available)"],
    ] as Array<[GeometryMode, string]>) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      geometry.append(option);
    }
    geometry.value = intent.origin.geometryMode;
    geometry.addEventListener("change", () => {
      if (intent.origin.kind !== "occurrence") return;
      onChange({
        ...intent,
        origin: {
          ...intent.origin,
          geometryMode: geometry.value as GeometryMode,
        },
      });
    });
    advanced.append(field("Source geometry", geometry));
  }

  const touching = document.createElement("input");
  touching.type = "checkbox";
  touching.checked = intent.includeTouching ?? false;
  touching.addEventListener("change", () =>
    onChange({ ...intent, includeTouching: touching.checked }),
  );
  advanced.append(field("Include touching boundary", touching));

  const hidden = document.createElement("input");
  hidden.type = "checkbox";
  hidden.checked = intent.includeHidden ?? false;
  hidden.addEventListener("change", () =>
    onChange({ ...intent, includeHidden: hidden.checked }),
  );
  advanced.append(field("Include hidden occurrences", hidden));

  return advanced;
}
