import type { SpatialOccurrence } from "@spot-demonstrator/spatial-core";
import type { GuideKind } from "../../scene/coordinateFrame.js";
import {
  inspectorToggle,
  outlinerToggle,
  resetViewButton,
  viewOptionsList,
  workspace,
} from "./layout.js";
import { parts, viewer } from "./state.js";
import { emptyViewportState } from "../../domain/viewpointActions.js";
import { clearOccurrenceSelection } from "../selection/inspector.js";

const GUIDE_OPTIONS: ReadonlyArray<{ kind: GuideKind; label: string }> = [
  { kind: "origin", label: "Origin axes" },
  { kind: "grid", label: "Floor grid" },
  { kind: "extent", label: "Context frame" },
  { kind: "gizmo", label: "Orientation (corner)" },
];

const GUIDES_HIDDEN_KEY = "spatial-viewer.hidden-guides";

function storedHiddenGuides(): Set<string> {
  try {
    const raw = localStorage.getItem(GUIDES_HIDDEN_KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

/** Builds the menu of guides and restores what the user hid last time. */
export function setUpViewOptions(): void {
  const hidden = storedHiddenGuides();
  viewOptionsList.replaceChildren(
    ...GUIDE_OPTIONS.map(({ kind, label }) => {
      parts.viewport.setGuideVisible(kind, !hidden.has(kind));
      const item = document.createElement("label");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = parts.viewport.guideVisible(kind);
      checkbox.addEventListener("change", () => {
        parts.viewport.setGuideVisible(kind, checkbox.checked);
        if (checkbox.checked) hidden.delete(kind);
        else hidden.add(kind);
        try {
          localStorage.setItem(GUIDES_HIDDEN_KEY, JSON.stringify([...hidden]));
        } catch {
          // Storage can be blocked; the choice holds for this visit.
        }
      });
      item.append(checkbox, document.createTextNode(label));
      return item;
    }),
  );
}

export const OUTLINER_COLLAPSED_KEY = "spatial-viewer.outliner-collapsed";

export function setOutlinerCollapsed(collapsed: boolean): void {
  workspace.classList.toggle("outliner-collapsed", collapsed);
  const label = collapsed ? "Show the scene panel" : "Hide the scene panel";
  outlinerToggle.setAttribute("aria-expanded", String(!collapsed));
  outlinerToggle.title = label;
  outlinerToggle.setAttribute("aria-label", label);
  try {
    localStorage.setItem(OUTLINER_COLLAPSED_KEY, String(collapsed));
  } catch {
    // Storage can be blocked; the panel still works for this visit.
  }
}

export const INSPECTOR_COLLAPSED_KEY = "spatial-viewer.inspector-collapsed";

export function setInspectorCollapsed(collapsed: boolean): void {
  workspace.classList.toggle("inspector-collapsed", collapsed);
  const label = collapsed
    ? "Show the inspector panel"
    : "Hide the inspector panel";
  inspectorToggle.setAttribute("aria-expanded", String(!collapsed));
  inspectorToggle.title = label;
  inspectorToggle.setAttribute("aria-label", label);
  try {
    localStorage.setItem(INSPECTOR_COLLAPSED_KEY, String(collapsed));
  } catch {
    // Storage can be blocked; the panel still works for this visit.
  }
}

/**
 * A button that puts content of an occurrence into the scene or takes it out.
 * It is disabled while the content loads, and says so when the load fails.
 */
export function viewerToggle(
  occurrence: SpatialOccurrence,
  [showLabel, hideLabel]: [string, string],
  isVisible: () => boolean,
  setVisible: (visible: boolean) => Promise<void>,
): HTMLButtonElement {
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "picture-toggle";
  const label = (): string => (isVisible() ? hideLabel : showLabel);
  toggle.textContent = label();
  toggle.addEventListener("click", () => {
    const nextVisible = !isVisible();
    toggle.disabled = true;
    if (nextVisible) toggle.textContent = "Loading…";
    void (async () => {
      try {
        await setVisible(nextVisible);
        toggle.textContent = label();
      } catch (error) {
        // A silent failure looks the same as content that is simply slow.
        toggle.textContent = "Could not be loaded";
        console.error(
          `Failed to show the content of ${occurrence.entityId}:`,
          error,
        );
      } finally {
        toggle.disabled = false;
      }
    })();
  });
  return toggle;
}

/** Binds the buttons that hide the side panels, and restores their state. */
export function bindPanelToggles(): void {
  outlinerToggle.addEventListener("click", () =>
    setOutlinerCollapsed(!workspace.classList.contains("outliner-collapsed")),
  );

  inspectorToggle.addEventListener("click", () =>
    setInspectorCollapsed(!workspace.classList.contains("inspector-collapsed")),
  );

  try {
    if (localStorage.getItem(OUTLINER_COLLAPSED_KEY) === "true") {
      setOutlinerCollapsed(true);
    }
    if (localStorage.getItem(INSPECTOR_COLLAPSED_KEY) === "true") {
      setInspectorCollapsed(true);
    }
  } catch {
    // Storage can be blocked; start expanded.
  }
}

/** Binds the button that resets the view and the selection. */
export function bindResetViewButton(): void {
  resetViewButton.addEventListener("click", () => {
    viewer.viewportState = emptyViewportState();
    clearOccurrenceSelection();
    parts.viewport.applyState(viewer.viewportState);
  });
}
