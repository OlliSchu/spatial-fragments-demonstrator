import { selectDatasetProject } from "../../api/datasets.js";
import {
  otherProjects,
  type ProjectListing,
  projectOfOption,
  projectOptionValue,
} from "../../domain/projects.js";
import type { ContextGroup } from "../../domain/types.js";
import { loadDataset } from "./dataset.js";
import { activateContext } from "../plans/planContents.js";
import { bcfClient } from "../viewer/clients.js";
import {
  contextSelect,
  groupSelect,
  reloadButton,
  status,
} from "../viewer/layout.js";
import { viewer } from "../viewer/state.js";

export function option(value: string, label: string): HTMLOptionElement {
  const item = document.createElement("option");
  item.value = value;
  item.textContent = label;
  return item;
}

/**
 * Fills the dropdown with the groups of the loaded dataset and, below them,
 * the other projects the gateway can switch to.
 */
export function fillGroupSelect(listing: ProjectListing | undefined): void {
  const groups = viewer.dataset.groups.map((item) =>
    option(item.id, item.label),
  );
  const others = otherProjects(listing);
  if (others.length === 0) {
    groupSelect.replaceChildren(...groups);
    return;
  }
  const loaded = document.createElement("optgroup");
  loaded.label = listing?.current?.title ?? "Loaded dataset";
  loaded.append(...groups);
  const switchable = document.createElement("optgroup");
  switchable.label = "Other projects";
  switchable.append(
    ...others.map((item) =>
      option(projectOptionValue(item.project), item.title),
    ),
  );
  groupSelect.replaceChildren(loaded, switchable);
}

/**
 * Switches the gateway to another project, then
 * rebuilds the BCF projection and reloads the viewer from it. The SPOT-Q
 * satellite follows the gateway on its own once the dataset digest changes.
 */
export async function switchProject(project: string): Promise<void> {
  const previousGroupId = viewer.group?.id;
  groupSelect.disabled = true;
  reloadButton.disabled = true;
  status.classList.remove("error");
  status.textContent = `Loading project ${project}…`;
  try {
    await selectDatasetProject(project);
    await bcfClient.reloadProjection();
    await loadDataset();
  } catch (error) {
    status.classList.add("error");
    status.textContent = error instanceof Error ? error.message : String(error);
    if (previousGroupId) groupSelect.value = previousGroupId;
  } finally {
    groupSelect.disabled = false;
    reloadButton.disabled = false;
  }
}

export function activateGroup(
  next: ContextGroup,
  preserveBcfPanel = false,
): void {
  viewer.group = next;
  groupSelect.value = viewer.group.id;
  contextSelect.replaceChildren(
    ...viewer.group.contexts.map((item) =>
      option(
        item.rootEntityId,
        `${item.kind === "asset" ? "Asset" : "Document"} · ${item.label}`,
      ),
    ),
  );
  const first = viewer.group.contexts[0];
  if (first) activateContext(first, preserveBcfPanel);
}

/** Binds the selects of the project or asset and of the context. */
export function bindProjectSelects(): void {
  groupSelect.addEventListener("change", () => {
    const project = projectOfOption(groupSelect.value);
    if (project) {
      void switchProject(project);
      return;
    }
    const next = viewer.dataset.groups.find(
      (item) => item.id === groupSelect.value,
    );
    if (next) activateGroup(next);
  });

  contextSelect.addEventListener("change", () => {
    const next = viewer.group.contexts.find(
      (item) => item.rootEntityId === contextSelect.value,
    );
    if (next) activateContext(next);
  });
}
