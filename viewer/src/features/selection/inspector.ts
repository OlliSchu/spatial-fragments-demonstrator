import type {
  SpatialEntity,
  SpatialOccurrence,
} from "@spot-demonstrator/spatial-core";
import { graphViewUrl, resolveGraphFileUrl } from "../../api/endpoints.js";
import { pageImage } from "../../api/pageImages.js";
import { showPageImage } from "../../components/pageImage.js";
import { ROLE_APPEARANCE } from "../../domain/entityRoles.js";
import { worldOrigin } from "../../domain/geometry.js";
import { inspectorBcfActions } from "../bcf/topics.js";
import {
  collapsedContextIds,
  collapsedOccurrenceIds,
  renderOutliner,
} from "../outliner/outliner.js";
import { activateContext, roleOf } from "../plans/planContents.js";
import {
  contextPlanButton,
  ICON_PAGE_HIDDEN,
  ICON_PAGE_SHOWN,
  inspector,
} from "../viewer/layout.js";
import { parts, viewer } from "../viewer/state.js";
import { abandonQueryPreview } from "../spatial-query/spatialQuery.js";
import { viewerToggle } from "../viewer/viewOptions.js";

export function currentOccurrence(id: string) {
  return viewer.context.occurrences.find((occurrence) => occurrence.id === id);
}

export function coordinate(value: number): string {
  const rounded = Number(value.toFixed(6));
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function appendInspectorValues(
  description: HTMLElement,
  values: string[],
): void {
  values.forEach((value, index) => {
    if (/^https?:\/\//u.test(value)) {
      const link = document.createElement("a");
      link.href = value;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = value;
      description.append(link);
    } else {
      description.append(value);
    }
    if (index < values.length - 1)
      description.append(document.createElement("br"));
  });
}

/**
 * Opens the graph view of the gateway with the entity highlighted.
 *
 * A new tab, so the viewer keeps its camera and its selection.
 */
export function showInGraph(entityId: string): void {
  window.open(graphViewUrl(entityId), "_blank", "noopener");
}

/** The inspector link to the same place, so it also works with a middle click. */
function inspectorGraphLink(entityId: string): HTMLAnchorElement {
  const link = document.createElement("a");
  link.className = "inspector-graph-link";
  link.href = graphViewUrl(entityId);
  link.target = "_blank";
  link.rel = "noopener";
  link.textContent = "Show in graph";
  return link;
}

/**
 * Builds the content part of the inspector for one occurrence: its image, and
 * the controls that put the image or the IFC model into the scene.
 *
 * The picture belongs here and not in the scene: the viewport shows where a
 * space is, and the browser can show what it holds without a texture upload.
 * Putting an image into the scene stays an explicit request, because a document
 * context can cite the same plan from every region in it. A model is an
 * explicit request too: the browser downloads and parses the whole file.
 */
function inspectorPicture(
  occurrence: SpatialOccurrence,
  entity: SpatialEntity | undefined,
): HTMLElement | undefined {
  const ownImage = pageImage(
    resolveGraphFileUrl(entity?.geometryRef ?? ""),
    entity?.geometryMediaType,
  );
  const canShowInViewer = parts.viewport.hasTexture(occurrence.id);
  const canShowModel = parts.viewport.hasModel(occurrence.id);
  if (!ownImage && !canShowInViewer && !canShowModel) return undefined;

  const section = document.createElement("section");
  section.className = "inspector-picture";
  const heading = document.createElement("h4");
  heading.textContent = "Content";
  section.append(heading);

  if (ownImage) {
    const image = document.createElement("img");
    showPageImage(image, ownImage);
    image.alt = `Content of ${viewer.dataset.labels.get(occurrence.entityId) ?? occurrence.entityId}`;
    image.loading = "lazy";
    image.decoding = "async";
    section.append(image);
  }

  if (canShowInViewer) {
    section.append(
      viewerToggle(
        occurrence,
        ["Show in viewer", "Hide in viewer"],
        () => parts.viewport.isTextureVisible(occurrence.id),
        (visible) => parts.viewport.setTextureVisible(occurrence.id, visible),
      ),
    );
  }
  if (canShowModel) {
    section.append(
      viewerToggle(
        occurrence,
        ["Show model", "Hide model"],
        () => parts.viewport.isModelVisible(occurrence.id),
        (visible) => parts.viewport.setModelVisible(occurrence.id, visible),
      ),
    );
  }

  return section;
}

/**
 * Offers the page of a document context, and nothing else.
 *
 * A document context is a drawing sheet with regions cut out of it. Only the
 * sheet needs the image; every region on it is an outline until the user asks
 * for that one region. The control is hidden where the context has no page.
 */
export function updateContextPlanButton(): void {
  contextPlanButton.hidden = !parts.viewport.hasContextPlan();
  contextPlanButton.disabled = false;
  // The glyph says which way the control goes, so the wording it replaced
  // moves to the accessible name rather than being dropped: an icon-only
  // button still has to be announceable and hoverable.
  const visible = parts.viewport.isContextPlanVisible();
  const label = visible ? "Hide plan" : "Show plan";
  contextPlanButton.innerHTML = visible ? ICON_PAGE_SHOWN : ICON_PAGE_HIDDEN;
  contextPlanButton.setAttribute("aria-label", label);
  contextPlanButton.title = label;
  contextPlanButton.setAttribute("aria-pressed", String(visible));
}

/**
 * States the plan control's transient conditions without losing the glyph.
 *
 * The button carries an icon rather than a sentence now, so a message like
 * "Plan could not be loaded" can no longer be its text — that would leave an
 * unrecognisable control. The message becomes the accessible name and the
 * tooltip instead, which is where an icon-only button says what it means.
 */
export function setContextPlanNotice(message: string, icon: string): void {
  contextPlanButton.innerHTML = icon;
  contextPlanButton.setAttribute("aria-label", message);
  contextPlanButton.title = message;
}

/**
 * The key names each axis by the direction the data declares for it. A
 * DocumentSpace states its own frame — a sheet normally reads X to the right
 * and Y downward — so the key must not fall back to the asset convention of a
 * standing Z. Where nothing is declared the axis stays unlabelled rather than
 * claiming a direction the graph never asserted.
 */
export function updateAxisKey(entityId = viewer.context.rootEntityId): void {
  parts.viewport.setAxisDirections(
    viewer.dataset.scene.entities.get(entityId)?.axisDirections ??
      viewer.context.axisDirections,
  );
}

export function clearSpatialHighlight(): void {
  parts.viewport.highlightEntityIds([]);
}

export function bindSpatialHover(
  target: HTMLElement,
  entityIds: Iterable<string>,
): void {
  const ids = [...entityIds];
  target.addEventListener("pointerenter", () =>
    parts.viewport.highlightEntityIds(ids),
  );
  target.addEventListener("pointerleave", clearSpatialHighlight);
}

/**
 * Expands whatever the selected row is folded inside.
 *
 * The tree must reveal a selection made in the viewport (§4), and a row that
 * sits under a collapsed ancestor is not rendered at all — marking it selected
 * would leave the user looking at an unchanged tree.
 */
function revealOccurrenceInTree(occurrenceId: string): void {
  collapsedContextIds.delete(viewer.context.rootEntityId);
  const parentOf = new Map(
    viewer.context.occurrences.map((occurrence) => [
      occurrence.id,
      occurrence.parentOccurrenceId,
    ]),
  );
  let ancestorId = parentOf.get(occurrenceId);
  while (ancestorId) {
    collapsedOccurrenceIds.delete(ancestorId);
    ancestorId = parentOf.get(ancestorId);
  }
}

export function selectOccurrence(id: string): void {
  const occurrence = currentOccurrence(id);
  if (!occurrence) return;
  // The Inspector is about to show this occurrence, so any query form that was
  // in it is gone and its preview goes with it (§7).
  abandonQueryPreview();
  viewer.viewportState.selectedOccurrenceId = id;
  viewer.selectedProjectedEntityId = undefined;
  revealOccurrenceInTree(id);
  parts.viewport.selectOccurrenceId(id);
  const entity = viewer.dataset.scene.entities.get(occurrence.entityId);
  updateAxisKey(occurrence.entityId);
  inspector.replaceChildren();
  const title = document.createElement("h3");
  title.textContent =
    viewer.dataset.labels.get(occurrence.entityId) ?? occurrence.entityId;
  const [originX, originY, originZ] = worldOrigin(occurrence.worldMatrix);
  const origin = document.createElement("section");
  origin.className = "inspector-origin";
  const originLabel = document.createElement("span");
  originLabel.textContent = "Origin in current context";
  const coordinates = document.createElement("div");
  coordinates.className = "origin-coordinates";
  for (const [axis, value] of [
    ["X", originX],
    ["Y", originY],
    ["Z", originZ],
  ] as const) {
    const item = document.createElement("span");
    const axisLabel = document.createElement("strong");
    axisLabel.className = `axis-${axis.toLowerCase()}`;
    axisLabel.textContent = axis;
    const coordinateValue = document.createElement("output");
    coordinateValue.textContent = coordinate(value);
    item.append(axisLabel, coordinateValue);
    coordinates.append(item);
  }
  origin.append(originLabel, coordinates);
  const details = document.createElement("dl");
  details.className = "inspector-details";
  const fields: Array<[string, string[]]> = [
    ["EntitySpace", [occurrence.entityId]],
    ["Appearance", [occurrence.appearanceId]],
    ["Occurrence", [occurrence.id]],
    ["Classes", entity?.types ?? ["—"]],
    ["Unit", [entity?.lengthUnitId ?? viewer.context.unitId ?? "Not declared"]],
  ];
  if (viewer.mode === "provenance") {
    const activity = viewer.spatialHistory.activities[viewer.historyCursor];
    const placement = viewer.dataset.scene.placements.get(
      occurrence.appearanceId,
    );
    fields.push([
      "Historical placement matrix",
      [
        (placement?.localMatrix ?? occurrence.worldMatrix)
          .map(coordinate)
          .join(", "),
      ],
    ]);
    if (activity) fields.push(["Activity", [activity.label]]);
  }
  for (const [name, values] of fields) {
    const term = document.createElement("dt");
    term.textContent = name;
    const description = document.createElement("dd");
    appendInspectorValues(description, values);
    details.append(term, description);
  }
  inspector.append(
    title,
    origin,
    details,
    inspectorGraphLink(occurrence.entityId),
  );
  const picture = inspectorPicture(occurrence, entity);
  if (picture) inspector.append(picture);
  const bcfActions = inspectorBcfActions(
    occurrence.entityId,
    viewer.dataset.labels.get(occurrence.entityId) ?? occurrence.entityId,
  );
  if (bcfActions) inspector.append(bcfActions);
  renderOutliner();
}

/**
 * Describes a space that is drawn on this page but asserted elsewhere.
 *
 * It has no occurrence here, so there is no appearance or occurrence id to
 * show and nothing for the outliner to select. What the Inspector can say is
 * what it is, which sheet it was found through, and where it really lives —
 * with a way to go there.
 */
export function selectProjectedEntity(entityId: string): void {
  abandonQueryPreview();
  viewer.viewportState.selectedOccurrenceId = undefined;
  // Not `highlightEntityIds`: that walks this context's occurrences, and a
  // projected space has none here by definition, so it drew nothing at all.
  parts.viewport.selectProjectedEntityId(entityId);
  viewer.selectedProjectedEntityId = entityId;

  const entity = viewer.dataset.scene.entities.get(entityId);
  const sheet = viewer.planContents.find((content) =>
    content.matrices.has(entityId),
  )?.sheet;

  inspector.className = "";
  inspector.replaceChildren();
  const title = document.createElement("h3");
  title.textContent = viewer.dataset.labels.get(entityId) ?? entityId;
  const note = document.createElement("p");
  note.className = "inspector-note";
  note.textContent = sheet
    ? `Shown on ${viewer.dataset.labels.get(sheet.sheetEntityId) ?? "this sheet"} because it is ${
        sheet.kind === "storey"
          ? "part of the storey this plan cuts"
          : "cut by this section"
      }. It is not placed on this page.`
    : "Shown on this page, but not placed on it.";

  const details = document.createElement("dl");
  details.className = "inspector-details";
  for (const [name, values] of [
    ["EntitySpace", [entityId]],
    ["Role", [ROLE_APPEARANCE[roleOf(entityId)].label]],
    ["Classes", entity?.types ?? ["—"]],
    ["Unit", [entity?.lengthUnitId ?? "Not declared"]],
  ] as Array<[string, string[]]>) {
    const term = document.createElement("dt");
    term.textContent = name;
    const description = document.createElement("dd");
    appendInspectorValues(description, values);
    details.append(term, description);
  }
  inspector.append(title, note, details, inspectorGraphLink(entityId));

  const assetContext = viewer.group.contexts.find(
    (item) => item.kind === "asset",
  );
  const occurrence = assetContext?.occurrences.find(
    (candidate) => candidate.entityId === entityId,
  );
  if (assetContext && occurrence) {
    const jump = document.createElement("button");
    jump.type = "button";
    jump.className = "inspector-jump";
    jump.textContent = `Show in ${assetContext.label}`;
    jump.addEventListener("click", () => {
      activateContext(assetContext, true);
      selectOccurrence(occurrence.id);
    });
    inspector.append(jump);
  }
  renderOutliner();
}

export function clearOccurrenceSelection(): void {
  abandonQueryPreview();
  viewer.viewportState.selectedOccurrenceId = undefined;
  viewer.selectedProjectedEntityId = undefined;
  parts.viewport.selectOccurrenceId(undefined);
  parts.viewport.highlightEntityIds([]);
  updateAxisKey();
  inspector.className = "empty";
  inspector.textContent = "Select an occurrence.";
  renderOutliner();
}

/** Binds the button that shows the plan of a document context. */
export function bindContextPlanButton(): void {
  contextPlanButton.addEventListener("click", () => {
    const nextVisible = !parts.viewport.isContextPlanVisible();
    contextPlanButton.disabled = true;
    void (async () => {
      try {
        await parts.viewport.setContextPlanVisible(nextVisible);
        updateContextPlanButton();
      } catch (error) {
        setContextPlanNotice("Plan could not be loaded", ICON_PAGE_HIDDEN);
        contextPlanButton.disabled = false;
        console.error("Failed to show the plan of the context:", error);
      }
    })();
  });
}
