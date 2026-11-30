import {
  type MenuAction,
  openContextMenu,
} from "../../components/contextMenu.js";
import {
  hiddenWithDescendants,
  visibleOutlinerEntries,
} from "../../domain/outlinerTree.js";
import { filteredOccurrenceIds } from "../../domain/queryFilter.js";
import { roleOf, visibleOccurrenceIds } from "../plans/planContents.js";
import {
  clearSpatialHighlight,
  selectOccurrence,
  selectProjectedEntity,
  showInGraph,
} from "../selection/inspector.js";
import {
  element,
  ICON_PAGE_HIDDEN,
  ICON_PAGE_SHOWN,
  modal,
  outliner,
  viewerMenu,
} from "../viewer/layout.js";
import { parts, viewer } from "../viewer/state.js";
import { isolateOccurrences } from "../spatial-query/queryFilter.js";
import {
  availableScopes,
  openQueryBuilder,
} from "../spatial-query/spatialQuery.js";

export const collapsedContextIds = new Set<string>();

export const collapsedOccurrenceIds = new Set<string>();

/**
 * The rows the user has switched off with the eye in the outliner.
 *
 * Kept apart from the plan and query filters: those decide which rows the
 * outliner lists, and this only takes listed rows off screen, so a hidden row
 * stays in the tree where it can be switched on again. The ids belong to one
 * context, so a context switch clears them.
 */
export const hiddenOccurrenceIds = new Set<string>();

/**
 * Shows `ids` in the viewport, less the rows switched off in the outliner.
 *
 * Every visibility the filters compute goes through here, so a filter that is
 * applied or cleared never brings back a row the user has hidden.
 */
export function showOccurrences(ids: ReadonlySet<string>): void {
  const hidden = hiddenWithDescendants(
    viewer.context.occurrences,
    hiddenOccurrenceIds,
  );
  parts.viewport.setVisibleOccurrenceIds(
    hidden.size === 0 ? ids : new Set([...ids].filter((id) => !hidden.has(id))),
  );
}

/** Switches one outliner row, and every row below it, on or off. */
function toggleOccurrenceHidden(occurrenceId: string): void {
  setOccurrenceHidden(occurrenceId, !hiddenOccurrenceIds.has(occurrenceId));
  refreshHiddenRows();
}

export function setOccurrenceHidden(occurrenceId: string, hide: boolean): void {
  if (hide) hiddenOccurrenceIds.add(occurrenceId);
  else hiddenOccurrenceIds.delete(occurrenceId);
}

/**
 * Brings the viewport and the outliner in line with `hiddenOccurrenceIds`.
 *
 * The rows are updated in place, not rebuilt: an eye drag changes them while
 * the button is still held, and a rebuilt tree would drop the hover highlight
 * and the scroll position under the pointer.
 */
export function refreshHiddenRows(): void {
  applyViewportVisibility();
  const hiddenRows = hiddenWithDescendants(
    viewer.context.occurrences,
    hiddenOccurrenceIds,
  );
  for (const eye of outlinerEyes()) {
    const occurrenceId = eye.dataset.occurrenceId ?? "";
    paintEye(eye, hiddenOccurrenceIds.has(occurrenceId));
    eye
      .closest(".tree-row")
      ?.classList.toggle("tree-hidden", hiddenRows.has(occurrenceId));
  }
}

export function outlinerEyes(): HTMLButtonElement[] {
  return [...outliner.querySelectorAll<HTMLButtonElement>("button.tree-eye")];
}

function paintEye(eye: HTMLButtonElement, hidden: boolean): void {
  eye.setAttribute("aria-pressed", String(!hidden));
  const eyeLabel = `${hidden ? "Show" : "Hide"} ${eye.dataset.label ?? ""}`;
  eye.setAttribute("aria-label", eyeLabel);
  eye.title = eyeLabel;
  eye.innerHTML = hidden ? ICON_PAGE_HIDDEN : ICON_PAGE_SHOWN;
}

function startEyeDrag(event: PointerEvent, eye: HTMLButtonElement): void {
  if (event.button !== 0) return;
  // No focus ring and no text selection across the rows being dragged over.
  event.preventDefault();
  // A touch press captures the pointer to the eye, and then the rows below
  // the finger would never be found.
  if (eye.hasPointerCapture(event.pointerId)) {
    eye.releasePointerCapture(event.pointerId);
  }
  const occurrenceId = eye.dataset.occurrenceId ?? "";
  const hide = !hiddenOccurrenceIds.has(occurrenceId);
  viewer.eyeDrag = { hide, lastIndex: outlinerEyes().indexOf(eye) };
  setOccurrenceHidden(occurrenceId, hide);
  refreshHiddenRows();
}

export const endEyeDrag = (): void => {
  viewer.eyeDrag = undefined;
};

/**
 * Puts the right visibility on the viewport, filter or not.
 *
 * The query filter is a layer above the plan filter (§10), so anything that
 * would otherwise reapply the plan filter has to come through here — a rebuilt
 * page must not quietly reveal what a query is hiding.
 */
export function applyViewportVisibility(): void {
  showOccurrences(
    viewer.queryFilter
      ? filteredOccurrenceIds(viewer.queryFilter)
      : visibleOccurrenceIds(),
  );
}

export function isTextEntry(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement)
  );
}

/**
 * The scene tree's own context menu (§4).
 *
 * The same actions the viewport offers, reached from the row rather than from
 * the geometry — which is the only way to act on something too small or too
 * enclosed to click in 3D.
 */
function bindTreeContextMenu(
  row: HTMLElement,
  entityId: string,
  occurrenceId: string | undefined,
): void {
  row.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    viewer.closeViewerMenu?.();
    const label = viewer.dataset.labels.get(entityId) ?? entityId;
    const scopes = availableScopes();
    const defaultScope = scopes[0]?.scope ?? { kind: "project" };
    const actions: MenuAction[] = [
      {
        label: "Focus in viewer",
        run: () => {
          if (occurrenceId) selectOccurrence(occurrenceId);
          else selectProjectedEntity(entityId);
        },
      },
      { label: "Isolate", run: () => isolateOccurrences([entityId], label) },
      {
        label: "Spatial query from this occurrence…",
        run: () =>
          openQueryBuilder(
            {
              origin: {
                kind: "occurrence",
                occurrenceId: occurrenceId ?? entityId,
                entityId,
                geometryMode: "auto",
              },
              targetRoles: [],
              relationship: "inside",
              scope: defaultScope,
            },
            label,
          ),
      },
      {
        label: "Show in graph",
        run: () => showInGraph(entityId),
      },
      {
        label: "Copy identifier",
        run: () => void navigator.clipboard?.writeText(entityId),
      },
    ];
    if (occurrenceId) {
      actions.splice(1, 0, {
        label: hiddenOccurrenceIds.has(occurrenceId) ? "Show" : "Hide",
        run: () => toggleOccurrenceHidden(occurrenceId),
      });
    }
    viewer.closeViewerMenu = openContextMenu({
      host: element("#viewport"),
      menu: viewerMenu,
      clientX: event.clientX,
      clientY: event.clientY,
      sections: [{ title: label, actions }],
    });
  });
}

/**
 * Holds the place of the eye on a row that has none, so every label in the
 * tree starts at the same indent for its depth.
 */
function eyeSpacer(): HTMLElement {
  const spacer = document.createElement("span");
  spacer.className = "tree-eye";
  spacer.setAttribute("aria-hidden", "true");
  return spacer;
}

export function renderOutliner(): void {
  parts.viewport.highlightOccurrenceIds([]);
  outliner.replaceChildren();
  if (!viewer.dataset.scene.entities.has(viewer.context.rootEntityId)) {
    outliner.textContent = "No spaces are visible at this event.";
    return;
  }
  const rootCollapsed = collapsedContextIds.has(viewer.context.rootEntityId);
  const rootRow = document.createElement("div");
  rootRow.className = "tree-row tree-root";
  const rootToggle = document.createElement("button");
  rootToggle.className = "tree-toggle";
  rootToggle.type = "button";
  rootToggle.setAttribute("aria-expanded", String(!rootCollapsed));
  const rootToggleLabel = `${rootCollapsed ? "Expand" : "Collapse"} ${viewer.context.label}`;
  rootToggle.setAttribute("aria-label", rootToggleLabel);
  rootToggle.title = rootToggleLabel;
  rootToggle.textContent = rootCollapsed ? "▸" : "▾";
  rootToggle.addEventListener("click", () => {
    if (rootCollapsed) collapsedContextIds.delete(viewer.context.rootEntityId);
    else collapsedContextIds.add(viewer.context.rootEntityId);
    renderOutliner();
  });
  const rootLabel = document.createElement("button");
  rootLabel.className = "tree-label";
  rootLabel.type = "button";
  rootLabel.textContent = viewer.context.label;
  rootLabel.title = viewer.context.rootEntityId;
  rootLabel.addEventListener("click", () => rootToggle.click());
  rootRow.append(eyeSpacer(), rootToggle, rootLabel);
  outliner.append(rootRow);
  if (rootCollapsed) return;

  // The outliner lists what is on screen, so it follows the same filter as
  // the viewport rather than showing rows for hidden things. Rows switched
  // off with the eye stay listed, dimmed, so they can be switched on again.
  const hiddenRows = hiddenWithDescendants(
    viewer.context.occurrences,
    hiddenOccurrenceIds,
  );
  for (const { occurrence, depth, hasChildren } of visibleOutlinerEntries(
    viewer.context.occurrences,
    collapsedOccurrenceIds,
    visibleOccurrenceIds(),
  )) {
    const row = document.createElement("div");
    row.className = "tree-row";
    if (viewer.viewportState.selectedOccurrenceId === occurrence.id) {
      row.classList.add("selected");
      // A selection made in the viewport has to become visible in the tree,
      // not merely marked: the row can be far down a long scene (§4).
      queueMicrotask(() => row.scrollIntoView({ block: "nearest" }));
    }
    row.style.paddingLeft = `${depth * 14}px`;
    row.addEventListener("pointerenter", () =>
      parts.viewport.highlightOccurrenceIds([occurrence.id]),
    );
    row.addEventListener("pointerleave", clearSpatialHighlight);
    const toggle = document.createElement("button");
    toggle.className = "tree-toggle";
    toggle.type = "button";
    if (hasChildren) {
      const collapsed = collapsedOccurrenceIds.has(occurrence.id);
      toggle.setAttribute("aria-expanded", String(!collapsed));
      const toggleLabel = `${collapsed ? "Expand" : "Collapse"} ${viewer.dataset.labels.get(occurrence.entityId) ?? occurrence.entityId}`;
      toggle.setAttribute("aria-label", toggleLabel);
      toggle.title = toggleLabel;
      toggle.textContent = collapsed ? "▸" : "▾";
      toggle.addEventListener("click", () => {
        if (collapsed) collapsedOccurrenceIds.delete(occurrence.id);
        else collapsedOccurrenceIds.add(occurrence.id);
        renderOutliner();
      });
    } else {
      toggle.disabled = true;
      toggle.setAttribute("aria-hidden", "true");
    }
    const rowLabel =
      viewer.dataset.labels.get(occurrence.entityId) ?? occurrence.entityId;
    if (hiddenRows.has(occurrence.id)) row.classList.add("tree-hidden");
    const eye = document.createElement("button");
    eye.className = "tree-eye";
    eye.type = "button";
    eye.dataset.occurrenceId = occurrence.id;
    eye.dataset.label = rowLabel;
    paintEye(eye, hiddenOccurrenceIds.has(occurrence.id));
    // The pointer works through the drag; the click is left to the keyboard
    // (Enter, Space), which reports no pointer press (`detail` 0).
    eye.addEventListener("pointerdown", (event) => startEyeDrag(event, eye));
    eye.addEventListener("click", (event) => {
      if (event.detail === 0) toggleOccurrenceHidden(occurrence.id);
    });
    const label = document.createElement("button");
    label.className = "tree-label";
    label.type = "button";
    label.textContent = rowLabel;
    label.title = occurrence.appearanceId;
    label.addEventListener("click", () => selectOccurrence(occurrence.id));
    bindTreeContextMenu(row, occurrence.entityId, occurrence.id);
    row.append(eye, toggle, label);
    outliner.append(row);
    appendProjectedRows(occurrence.entityId, depth + 1);
  }
}

/**
 * The spaces this sheet shows that the document tree does not assert.
 *
 * They come from the asset tree, so they are set apart rather than shown as
 * ordinary rows: the graph does not claim they appear on this page, only
 * that they are geometrically part of what the sheet cuts.
 */
function appendProjectedRows(sheetEntityId: string, depth: number): void {
  const content = viewer.planContents.find(
    (candidate) => candidate.sheet.sheetEntityId === sheetEntityId,
  );
  if (!content) return;

  for (const entityId of [...content.matrices.keys()].sort((left, right) =>
    (viewer.dataset.labels.get(left) ?? left).localeCompare(
      viewer.dataset.labels.get(right) ?? right,
    ),
  )) {
    if (!viewer.planFilterRoles.has(roleOf(entityId))) continue;
    const row = document.createElement("div");
    row.className = "tree-row tree-projected";
    if (viewer.selectedProjectedEntityId === entityId) {
      row.classList.add("selected");
      queueMicrotask(() => row.scrollIntoView({ block: "nearest" }));
    }
    row.style.paddingLeft = `${depth * 14}px`;
    row.addEventListener("pointerenter", () =>
      parts.viewport.highlightEntityIds([entityId]),
    );
    row.addEventListener("pointerleave", clearSpatialHighlight);
    const spacer = document.createElement("button");
    spacer.className = "tree-toggle";
    spacer.type = "button";
    spacer.disabled = true;
    spacer.setAttribute("aria-hidden", "true");
    const label = document.createElement("button");
    label.className = "tree-label";
    label.type = "button";
    label.textContent = viewer.dataset.labels.get(entityId) ?? entityId;
    label.title = `${entityId} — shown on this sheet, asserted in the asset tree`;
    label.addEventListener("click", () => selectProjectedEntity(entityId));
    bindTreeContextMenu(row, entityId, undefined);
    row.append(eyeSpacer(), spacer, label);
    outliner.append(row);
  }
}

/**
 * Binds the drag over the eyes of the outliner rows.
 *
 * The pointer is matched by row, not by eye, so a drag that drifts off the
 * narrow eye column still reaches the rows it passes.
 */
export function bindEyeDrag(): void {
  document.addEventListener("pointermove", (event) => {
    if (!viewer.eyeDrag) return;
    const row = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest(".tree-row");
    const eye = row?.querySelector<HTMLButtonElement>("button.tree-eye");
    if (!eye) return;
    const eyes = outlinerEyes();
    const index = eyes.indexOf(eye);
    if (index < 0 || index === viewer.eyeDrag.lastIndex) return;
    const step = index > viewer.eyeDrag.lastIndex ? 1 : -1;
    for (
      let at = viewer.eyeDrag.lastIndex + step;
      at !== index + step;
      at += step
    ) {
      setOccurrenceHidden(
        eyes[at]?.dataset.occurrenceId ?? "",
        viewer.eyeDrag.hide,
      );
    }
    viewer.eyeDrag.lastIndex = index;
    refreshHiddenRows();
  });

  document.addEventListener("pointerup", endEyeDrag);

  document.addEventListener("pointercancel", endEyeDrag);
}

/**
 * H hides or shows the selected occurrence, as the eye in its row does, and
 * Alt+H shows every hidden row again, as in Blender.
 *
 * Matched by physical key: Alt changes `event.key` on macOS (Alt+H gives
 * "˙"), but not `event.code`.
 */
export function bindHideKey(): void {
  document.addEventListener("keydown", (event) => {
    if (event.code !== "KeyH" || event.ctrlKey || event.metaKey) return;
    if (event.repeat || modal.open || !viewerMenu.hidden) return;
    if (isTextEntry(event.target)) return;
    if (event.altKey) {
      if (hiddenOccurrenceIds.size === 0) return;
      hiddenOccurrenceIds.clear();
    } else {
      const occurrenceId = viewer.viewportState.selectedOccurrenceId;
      if (!occurrenceId) return;
      setOccurrenceHidden(occurrenceId, !hiddenOccurrenceIds.has(occurrenceId));
    }
    event.preventDefault();
    refreshHiddenRows();
  });
}
