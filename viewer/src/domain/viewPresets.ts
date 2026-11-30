import type { EntityRole } from "./entityRoles.js";

/**
 * What the Asset Space shows.
 *
 * A first visit used to show every role at once: the model, the rooms, every
 * plan sheet and every picture. A view preset sets a smaller start: the roles to
 * show, and whether only the latest placed model and floor plans stay.
 *
 * "Latest placed" comes from the spatial history: the time at which a space
 * was first placed in the Asset Space. It is not an issue date of the
 * document.
 */
export type ViewPresetId =
  "latest-model" | "latest-plans" | "all-plans" | "everything";

export interface ViewPreset {
  id: ViewPresetId;
  label: string;
  description: string;
  roles: ReadonlySet<EntityRole>;
  latestOnly: boolean;
}

export const VIEW_PRESETS: readonly ViewPreset[] = [
  {
    id: "latest-model",
    label: "Latest model",
    description: "The latest placed model and the damages.",
    roles: new Set<EntityRole>(["model", "damage"]),
    latestOnly: true,
  },
  {
    id: "latest-plans",
    label: "Latest plan per storey",
    description:
      "The latest placed floor plan of each storey, with its pictures and the damages.",
    roles: new Set<EntityRole>(["floorplan", "observation", "damage"]),
    latestOnly: true,
  },
  {
    id: "all-plans",
    label: "All plans",
    description: "Every floor plan and section, with the pictures and damages.",
    roles: new Set<EntityRole>([
      "floorplan",
      "section",
      "observation",
      "damage",
    ]),
    latestOnly: false,
  },
  {
    id: "everything",
    label: "Everything",
    description: "Every role and every version.",
    roles: new Set<EntityRole>([
      "model",
      "space",
      "floorplan",
      "section",
      "damage",
      "observation",
      "document",
      "element",
      "unclassified",
    ]),
    latestOnly: false,
  },
];

export const DEFAULT_VIEW_PRESET: ViewPresetId = "latest-model";

/** The roles that "latest only" reduces to their latest placed versions. */
export const VERSIONED_ROLES: ReadonlySet<EntityRole> = new Set<EntityRole>([
  "model",
  "floorplan",
]);

/**
 * The roles that stay when the plan they were placed on is replaced. A damage
 * describes the building, not the plan on which it was recorded.
 */
export const LASTING_ROLES: ReadonlySet<EntityRole> = new Set<EntityRole>([
  "damage",
]);

export interface AssetViewState {
  /** `custom` after the user changed a role or the latest-only switch. */
  preset: ViewPresetId | "custom";
  roles: Set<EntityRole>;
  latestOnly: boolean;
}

export function viewPreset(id: ViewPresetId): ViewPreset {
  const preset = VIEW_PRESETS.find((candidate) => candidate.id === id);
  if (!preset) throw new Error(`Unknown view preset ${id}.`);
  return preset;
}

export function assetViewFromPreset(id: ViewPresetId): AssetViewState {
  const preset = viewPreset(id);
  return {
    preset: id,
    roles: new Set(preset.roles),
    latestOnly: preset.latestOnly,
  };
}

/**
 * The preset that a hand-made view equals, or `custom`. A user who switches
 * a role off and on again is back on the preset.
 */
export function presetMatching(
  roles: ReadonlySet<EntityRole>,
  latestOnly: boolean,
): ViewPresetId | "custom" {
  return (
    VIEW_PRESETS.find(
      (preset) =>
        preset.latestOnly === latestOnly &&
        preset.roles.size === roles.size &&
        [...preset.roles].every((role) => roles.has(role)),
    )?.id ?? "custom"
  );
}

/**
 * Reads a stored view. An unknown preset or a malformed value gives the
 * default preset, so a stale entry never leaves the scene empty.
 */
export function parseAssetView(
  raw: string | null | undefined,
  knownRoles: ReadonlySet<EntityRole>,
): AssetViewState {
  try {
    const value = raw ? (JSON.parse(raw) as Partial<AssetViewState>) : {};
    if (VIEW_PRESETS.some((preset) => preset.id === value.preset)) {
      return assetViewFromPreset(value.preset as ViewPresetId);
    }
    if (
      value.preset === "custom" &&
      Array.isArray(value.roles) &&
      typeof value.latestOnly === "boolean"
    ) {
      return {
        preset: "custom",
        roles: new Set(
          (value.roles as unknown[]).filter(
            (role): role is EntityRole =>
              typeof role === "string" && knownRoles.has(role as EntityRole),
          ),
        ),
        latestOnly: value.latestOnly,
      };
    }
  } catch {
    // A malformed entry falls through to the default.
  }
  return assetViewFromPreset(DEFAULT_VIEW_PRESET);
}

export function serializeAssetView(state: AssetViewState): string {
  return JSON.stringify(
    state.preset === "custom"
      ? {
          preset: "custom",
          roles: [...state.roles],
          latestOnly: state.latestOnly,
        }
      : { preset: state.preset },
  );
}

/**
 * The entities with the latest placement time. An entity without a time is
 * older than every entity with one. When several entities share the latest
 * time, all of them stay: the history does not say which one is newer.
 */
export function latestPlaced(
  entityIds: Iterable<string>,
  placedAt: ReadonlyMap<string, string>,
): Set<string> {
  const ids = [...entityIds];
  let latest = Number.NEGATIVE_INFINITY;
  for (const id of ids) {
    const time = Date.parse(placedAt.get(id) ?? "");
    if (!Number.isNaN(time) && time > latest) latest = time;
  }
  if (latest === Number.NEGATIVE_INFINITY) return new Set(ids);
  return new Set(
    ids.filter((id) => Date.parse(placedAt.get(id) ?? "") === latest),
  );
}

export interface VersionInput {
  occurrences: ReadonlyArray<{
    id: string;
    entityId: string;
    parentOccurrenceId?: string;
  }>;
  roleOf: (entityId: string) => EntityRole;
  placedAt: ReadonlyMap<string, string>;
  /**
   * The storeys a floor plan belongs to. `undefined` means that the storeys
   * are not known yet: the plan is then hidden, so an older plan does not
   * show for the time that the storey query takes. An empty list means that
   * the plan is in no storey (see `supersededEntityIds`).
   */
  storeysOfPlan: (entityId: string) => readonly string[] | undefined;
}

/**
 * The models and floor plans that a later placement replaces.
 *
 * The models form one group. The floor plans form one group per storey. In
 * each group, only the latest placed entities stay. A plan that belongs to
 * several storeys stays when it is the latest in one of them. A plan whose
 * storeys are not known yet counts as replaced.
 *
 * A plan in no storey, for example a detail of the roof, is not a plan of a
 * storey, so it counts as replaced when other plans have a storey. When no
 * plan has a storey, as in a bridge, all plans form one group.
 */
export function supersededEntityIds(input: VersionInput): Set<string> {
  const groups = new Map<string, Set<string>>();
  const add = (key: string, entityId: string) => {
    const group = groups.get(key) ?? new Set<string>();
    group.add(entityId);
    groups.set(key, group);
  };
  const versioned = new Set<string>();
  const withoutStorey: string[] = [];
  for (const { entityId } of input.occurrences) {
    const role = input.roleOf(entityId);
    if (!VERSIONED_ROLES.has(role) || versioned.has(entityId)) continue;
    versioned.add(entityId);
    if (role === "model") {
      add("model", entityId);
      continue;
    }
    const storeys = input.storeysOfPlan(entityId);
    // Not in a group, so not kept: hidden until the storeys are known.
    if (!storeys) continue;
    if (storeys.length === 0) withoutStorey.push(entityId);
    for (const storey of storeys) add(`floorplan:${storey}`, entityId);
  }
  if (![...groups.keys()].some((key) => key.startsWith("floorplan:"))) {
    for (const entityId of withoutStorey) add("floorplan:", entityId);
  }
  const kept = new Set<string>();
  for (const group of groups.values()) {
    for (const entityId of latestPlaced(group, input.placedAt))
      kept.add(entityId);
  }
  return new Set([...versioned].filter((entityId) => !kept.has(entityId)));
}

/**
 * The occurrences an Asset Space view shows.
 *
 * An occurrence shows when its role is on and, with `latestOnly`, when it is
 * not a replaced version and does not sit on one. The pictures on an older plan
 * therefore go with the plan. A damage stays (`LASTING_ROLES`).
 */
export function assetViewOccurrenceIds(
  input: VersionInput & {
    roles: ReadonlySet<EntityRole>;
    latestOnly: boolean;
  },
): Set<string> {
  const superseded = input.latestOnly
    ? supersededEntityIds(input)
    : new Set<string>();
  const byId = new Map(
    input.occurrences.map((occurrence) => [occurrence.id, occurrence]),
  );
  const onSuperseded = (occurrenceId: string): boolean => {
    let current = byId.get(occurrenceId);
    if (current && LASTING_ROLES.has(input.roleOf(current.entityId)))
      return false;
    while (current) {
      if (superseded.has(current.entityId)) return true;
      current = current.parentOccurrenceId
        ? byId.get(current.parentOccurrenceId)
        : undefined;
    }
    return false;
  };
  return new Set(
    input.occurrences
      .filter(
        (occurrence) =>
          input.roles.has(input.roleOf(occurrence.entityId)) &&
          !onSuperseded(occurrence.id),
      )
      .map((occurrence) => occurrence.id),
  );
}
