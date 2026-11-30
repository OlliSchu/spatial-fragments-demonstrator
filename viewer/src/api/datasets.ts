import type { ProjectListing } from "../domain/projects.js";
import { endpoints } from "./endpoints.js";

export async function fetchDatasetSnapshot(): Promise<string> {
  const response = await fetch(endpoints.snapshot, {
    headers: { accept: "application/n-quads" },
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(`Snapshot request failed with status ${response.status}.`);
  }
  return response.text();
}

export async function fetchProjectListing(): Promise<
  ProjectListing | undefined
> {
  try {
    const response = await fetch(endpoints.datasets, { cache: "no-store" });
    if (!response.ok) return undefined;
    return (await response.json()) as ProjectListing;
  } catch {
    return undefined;
  }
}

export async function selectDatasetProject(project: string): Promise<void> {
  const response = await fetch(endpoints.datasetSelect, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ project }),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    throw new Error(
      body.error ??
        `Switching to ${project} failed with status ${response.status}.`,
    );
  }
}
