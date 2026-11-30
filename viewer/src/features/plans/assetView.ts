import { placementTimes } from "../../domain/history/index.js";
import { type EntityRole, ROLE_APPEARANCE } from "../../domain/entityRoles.js";
import { planSheets } from "../../domain/planScope.js";
import {
  assetViewFromPreset,
  assetViewOccurrenceIds,
  type AssetViewState,
  parseAssetView,
  presetMatching,
  serializeAssetView,
  type VersionInput,
  VIEW_PRESETS,
  viewPreset,
  type ViewPresetId,
} from "../../domain/viewPresets.js";
import {
  ICON_LAYERS,
  planFilter,
  planFilterOptions,
  planFilterSummary,
} from "../viewer/layout.js";
import { viewer } from "../viewer/state.js";
import { discardQueryFilter } from "../spatial-query/queryFilter.js";
import {
  applyPlanContents,
  documentPlanRoles,
  roleOf,
  storeysOfPlans,
} from "./planContents.js";

const ASSET_VIEW_KEY = "spatial-viewer.asset-view";

export function storedAssetView(): AssetViewState {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(ASSET_VIEW_KEY);
  } catch {
    // Storage can be blocked; the default view applies.
  }
  return parseAssetView(
    raw,
    new Set(Object.keys(ROLE_APPEARANCE) as EntityRole[]),
  );
}

function saveAssetView(): void {
  try {
    localStorage.setItem(ASSET_VIEW_KEY, serializeAssetView(viewer.assetView));
  } catch {
    // Storage can be blocked; the choice holds for this visit.
  }
}

/**
 * When each space was placed in the active context, read from the spatial
 * history. In Provenance mode the history stops at the cursor, so the latest
 * plan is the latest plan at that event.
 */
function currentPlacementTimes(): Map<string, string> {
  if (!viewer.placementHistory) return new Map();
  const cursor =
    viewer.mode === "provenance" ? viewer.historyCursor : undefined;
  const key = `${viewer.context.rootEntityId}|${cursor ?? "all"}`;
  if (viewer.placementTimesCache?.key === key)
    return viewer.placementTimesCache.times;
  const times = placementTimes(viewer.placementHistory, {
    placementOf: (appearanceId) =>
      viewer.assertedDataset.scene.placements.get(appearanceId),
    withinEntityIds: new Set([
      viewer.context.rootEntityId,
      ...viewer.context.occurrences.map((occurrence) => occurrence.entityId),
    ]),
    ...(cursor === undefined ? {} : { cursor }),
  });
  viewer.placementTimesCache = { key, times };
  return times;
}

export function versionInput(): VersionInput {
  return {
    occurrences: viewer.context.occurrences,
    roleOf,
    placedAt: currentPlacementTimes(),
    storeysOfPlan: (entityId) => storeysOfPlans.get(entityId),
  };
}

/** Switches the Asset Space to another view and keeps the choice. */
export function setAssetView(next: AssetViewState): void {
  // Like a role edit: the filter's restore point is the state being replaced.
  if (viewer.queryFilter) discardQueryFilter();
  viewer.assetView = next;
  viewer.planFilterRoles = viewer.assetView.roles;
  saveAssetView();
  applyPlanContents();
}

/**
 * What the filter counts in the current context.
 *
 * A document counts its projections: everything a sheet shows travels that
 * path, asserted or derived alike. An asset context has no sheets to project
 * onto, so there the bodies it draws are its own occurrences — counted by
 * entity, because the same room occurring twice is one thing to tick, not two.
 */
function planFilterCounts(): Map<EntityRole, number> {
  const counts = new Map<EntityRole, number>();
  const bump = (entityId: string): void => {
    const role = roleOf(entityId);
    counts.set(role, (counts.get(role) ?? 0) + 1);
  };
  if (viewer.context.kind === "document") {
    for (const content of viewer.planContents) {
      for (const entityId of content.matrices.keys()) bump(entityId);
    }
    return counts;
  }
  for (const entityId of new Set(
    viewer.context.occurrences.map((occurrence) => occurrence.entityId),
  )) {
    bump(entityId);
  }
  return counts;
}

/**
 * The filter over the viewport: one toggle per role actually present.
 *
 * A dropdown rather than a row of checkboxes — the roles vary per context
 * and a growing ribbon would crowd the sheet it sits over.
 *
 * In a document the control stays put once the context has sheets, even
 * before the queries answer. It used to appear only after they did, so it
 * popped in late on exactly the pages that took longest, and vanished again
 * whenever a sheet turned out to show nothing — the control a user reaches
 * for to fix an empty page was the one the empty page removed.
 */
export function renderPlanFilter(): void {
  const counts = planFilterCounts();
  const asset = viewer.context.kind !== "document";
  // In the Asset Space, "latest only" leaves fewer models and floor plans
  // than the context has, and the pictures on an older plan go with it. The
  // list says how many of each role show.
  let shownCounts = counts;
  if (asset && viewer.assetView.latestOnly) {
    const occurrenceById = new Map(
      viewer.context.occurrences.map((occurrence) => [
        occurrence.id,
        occurrence,
      ]),
    );
    const entityIds = new Set(
      [
        ...assetViewOccurrenceIds({
          ...versionInput(),
          roles: new Set(counts.keys()),
          latestOnly: true,
        }),
      ].flatMap((id) => occurrenceById.get(id)?.entityId ?? []),
    );
    shownCounts = new Map();
    for (const entityId of entityIds) {
      const role = roleOf(entityId);
      shownCounts.set(role, (shownCounts.get(role) ?? 0) + 1);
    }
  }

  const available = [...counts.keys()].sort((left, right) =>
    ROLE_APPEARANCE[left].label.localeCompare(ROLE_APPEARANCE[right].label),
  );
  planFilter.hidden =
    available.length === 0 &&
    !(
      viewer.context.kind === "document" &&
      planSheets(viewer.dataset, viewer.context).length > 0
    );
  if (planFilter.hidden) {
    planFilterOptions.replaceChildren();
    return;
  }

  const shown = available.filter((role) => viewer.planFilterRoles.has(role));
  const total = shown.reduce(
    (sum, role) => sum + (shownCounts.get(role) ?? 0),
    0,
  );
  // The roles a context carries made this trigger grow a sentence across the
  // page it sits over. What the reading told the user is still there, but as
  // the tooltip and accessible name; on screen the control is the icon and a
  // count, and the roles themselves are one click away in the list below.
  const lead = asset
    ? `View: ${viewer.assetView.preset === "custom" ? "Custom" : viewPreset(viewer.assetView.preset).label}`
    : "Show on plan";
  const description =
    available.length === 0
      ? `${lead} — nothing on this page`
      : shown.length === 0
        ? `${lead} — nothing`
        : `${lead} — ${shown
            .map((role) => ROLE_APPEARANCE[role].label)
            .join(", ")} (${total})`;
  planFilterSummary.setAttribute("aria-label", description);
  planFilterSummary.title = description;
  planFilterSummary.innerHTML =
    shown.length === 0
      ? ICON_LAYERS
      : `${ICON_LAYERS}<span class="sheet-tool-count">${total}</span>`;

  if (available.length === 0) {
    // The control is present because the context has sheets, but nothing has
    // been found to put on them — either the queries are still out or the
    // sheets cut nothing. Saying so beats an empty popup that looks broken.
    const empty = document.createElement("p");
    empty.className = "plan-filter-empty";
    empty.textContent = "Nothing found on this page yet.";
    planFilterOptions.replaceChildren(empty);
    return;
  }

  const roleItems = available.map((role) => {
    const item = document.createElement("label");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = viewer.planFilterRoles.has(role);
    checkbox.addEventListener("change", () => {
      // Editing the visibility configuration by hand ends the temporary
      // layer over it: the filter's own restore point is the state being
      // edited, so keeping it would put the old roles back on clear and
      // discard the change the user just made.
      if (viewer.queryFilter) discardQueryFilter();
      if (checkbox.checked) viewer.planFilterRoles.add(role);
      else viewer.planFilterRoles.delete(role);
      if (asset) {
        viewer.assetView.preset = presetMatching(
          viewer.assetView.roles,
          viewer.assetView.latestOnly,
        );
        saveAssetView();
      }
      applyPlanContents();
    });
    const swatch = document.createElement("span");
    swatch.className = "plan-filter-swatch";
    swatch.style.background = `#${ROLE_APPEARANCE[role].color
      .toString(16)
      .padStart(6, "0")}`;
    const all = counts.get(role) ?? 0;
    const visible = shownCounts.get(role) ?? 0;
    item.append(
      checkbox,
      swatch,
      document.createTextNode(
        `${ROLE_APPEARANCE[role].label} (${visible === all ? all : `${visible} of ${all}`})`,
      ),
    );
    return item;
  });

  if (!asset) {
    planFilterOptions.replaceChildren(...roleItems);
    return;
  }
  planFilterOptions.replaceChildren(
    ...assetViewItems(),
    rule(),
    heading("Show"),
    ...roleItems,
  );
}

function heading(text: string): HTMLElement {
  const element = document.createElement("p");
  element.className = "plan-filter-heading";
  element.textContent = text;
  return element;
}

function rule(): HTMLElement {
  const element = document.createElement("hr");
  element.className = "plan-filter-rule";
  return element;
}

/**
 * The view presets of the Asset Space and the latest-only switch. "Custom"
 * shows only while the roles match no preset.
 */
function assetViewItems(): HTMLElement[] {
  const radio = (
    value: ViewPresetId | "custom",
    label: string,
    description: string,
  ): HTMLElement => {
    const item = document.createElement("label");
    item.title = description;
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "asset-view";
    input.value = value;
    input.checked = viewer.assetView.preset === value;
    if (value === "custom") input.disabled = true;
    else
      input.addEventListener("change", () =>
        setAssetView(assetViewFromPreset(value)),
      );
    item.append(input, document.createTextNode(label));
    return item;
  };
  const items = [
    heading("View"),
    ...VIEW_PRESETS.map((preset) =>
      radio(preset.id, preset.label, preset.description),
    ),
  ];
  if (viewer.assetView.preset === "custom") {
    items.push(radio("custom", "Custom", "Roles that you selected by hand."));
  }
  const latest = document.createElement("label");
  latest.className = "plan-filter-switch";
  latest.title =
    "Show only the latest placed model, and the latest placed floor plan of each storey. The time comes from the spatial history.";
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.checked = viewer.assetView.latestOnly;
  checkbox.addEventListener("change", () => {
    const roles = new Set(viewer.assetView.roles);
    setAssetView({
      preset: presetMatching(roles, checkbox.checked),
      roles,
      latestOnly: checkbox.checked,
    });
  });
  latest.append(checkbox, document.createTextNode("Latest placed only"));
  items.push(latest);
  return items;
}

/** Sets the first Asset Space view and the first roles of the plan filter. */
export function initializeAssetView(): void {
  /**
   * What the Asset Space shows: a view preset, or the roles and the
   * latest-only switch that the user set by hand. It starts with the latest
   * placed model, so a first visit does not open on every space at once.
   */
  viewer.assetView = storedAssetView();

  /**
   * The roles the plan filter shows in the active context. It is the role set
   * of the Asset Space view or of the documents, so an edit of the filter
   * changes the set of the context it was made in. Change it in place.
   */
  viewer.planFilterRoles = documentPlanRoles;
}
