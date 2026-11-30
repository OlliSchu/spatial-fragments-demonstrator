/**
 * The projects the graph gateway can switch between, as `GET /datasets`
 * lists them. Each project is a folder in `data/`.
 */
/** One project of the data folder, as `GET /datasets` lists it. */
export interface ProjectSummary {
  project: string;
  title: string;
}

/** The answer of `GET /datasets` on the graph gateway. */
export interface ProjectListing {
  current?: ProjectSummary;
  projects: ProjectSummary[];
}

/** The value of a dropdown option that switches the gateway to a project. */
export const PROJECT_OPTION_PREFIX = "project:";

export function projectOptionValue(project: string): string {
  return `${PROJECT_OPTION_PREFIX}${project}`;
}

/** The project a dropdown value switches to, if it names one. */
export function projectOfOption(value: string): string | undefined {
  return value.startsWith(PROJECT_OPTION_PREFIX)
    ? value.slice(PROJECT_OPTION_PREFIX.length)
    : undefined;
}

/**
 * The projects to offer next to the loaded one. The loaded project is shown
 * through its own groups, so it is left out here.
 */
export function otherProjects(
  listing: ProjectListing | undefined,
): ProjectSummary[] {
  if (!listing) return [];
  return listing.projects.filter(
    (item) => item.project !== listing.current?.project,
  );
}
