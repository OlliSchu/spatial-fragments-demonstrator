import { colors, mixColors } from "#shared/tokens/index.js";
import type { Quad } from "@rdfjs/types";

import { objectValues } from "./rdfDataset.js";
import {
  BCF_HAS_ORTHOGONAL_CAMERA,
  BCF_HAS_PERSPECTIVE_CAMERA,
  BOT_BUILDING,
  BOT_ELEMENT,
  BOT_SITE,
  BOT_SPACE,
  BOT_STOREY,
  DCAT_DATASET,
  DCAT_DISTRIBUTION,
  DCAT_MEDIA_TYPE,
  DOT_DAMAGE,
  MEDIA_TYPE_IFC,
  RDF_TYPE,
  SOSA_OBSERVATION,
  SOSA_SAMPLE,
  SPOT_HORIZONTAL_AREA_SPACE,
  SPOT_REPRESENTS,
  SPOT_VERTICAL_AREA_SPACE,
} from "./vocabulary.js";

/**
 * What an Entity Space stands for, rather than how it is shaped.
 *
 * Most roles are read from `spot:represents`, so they follow the meaning the
 * graph asserts instead of the geometry the viewer happens to draw. The two
 * plan roles are the exception: a `spot:HorizontalAreaSpace` or
 * `spot:VerticalAreaSpace` is 2D drawing content — a floor plan or a section —
 * regardless of what BOT thing it represents, so those are read from the
 * space's own SPOT class and take precedence over its referent. `site`,
 * `building` and `storey` are kept apart rather than folded into one
 * `structure` role, since they sit at different levels of the BOT hierarchy
 * and a filter over one should not have to take the others with it.
 */
export type EntityRole =
  | "site"
  | "building"
  | "storey"
  | "space"
  | "floorplan"
  | "section"
  | "element"
  | "observation"
  | "document"
  | "model"
  | "damage"
  | "unclassified";

export interface RoleAppearance {
  /** Line and marker colour. */
  color: number;
  /** Fill opacity for the roles that are drawn as a solid body. */
  fillOpacity: number;
  /** Shown in the outliner and in the legend. */
  label: string;
}

const { red, blue, green, yellow, neutral } = {
  red: colors.accent.red.strong,
  blue: colors.accent.blue.strong,
  green: colors.accent.green.strong,
  yellow: colors.accent.yellow.strong,
  neutral: colors.accent.neutral.strong,
};
/** Moves a colour toward the page background, for a paler shade. */
const tint = (color: number, percent: number) =>
  mixColors(color, colors.background, percent);
/** Moves a colour toward the ink, for a darker shade. */
const shade = (color: number, percent: number) =>
  mixColors(color, colors.ink, percent);

/**
 * Every role colour comes from the shared palette. Damage is red, captured
 * observations are yellow, the structural roles are shades of blue, and the
 * rooms are green. Elements and models are the warm neutral.
 */
export const ROLE_APPEARANCE: Record<EntityRole, RoleAppearance> = {
  site: { color: tint(blue, 40), fillOpacity: 0, label: "Site" },
  building: { color: tint(blue, 20), fillOpacity: 0, label: "Building" },
  storey: { color: blue, fillOpacity: 0, label: "Storey" },
  space: { color: green, fillOpacity: 0, label: "Space" },
  floorplan: { color: shade(blue, 35), fillOpacity: 0, label: "Floor plan" },
  section: { color: tint(blue, 55), fillOpacity: 0, label: "Section" },
  element: { color: neutral, fillOpacity: 0, label: "Element" },
  observation: { color: yellow, fillOpacity: 0.14, label: "Observation" },
  document: { color: tint(blue, 30), fillOpacity: 0.12, label: "Document" },
  model: { color: shade(neutral, 30), fillOpacity: 0.08, label: "Model" },
  damage: { color: red, fillOpacity: 0.18, label: "Damage" },
  unclassified: { color: green, fillOpacity: 0.14, label: "Unclassified" },
};

const ROLE_BY_TYPE = new Map<string, EntityRole>([
  [DOT_DAMAGE, "damage"],
  [SOSA_OBSERVATION, "observation"],
  [SOSA_SAMPLE, "observation"],
  [DCAT_DATASET, "document"],
  [BOT_SITE, "site"],
  [BOT_BUILDING, "building"],
  [BOT_STOREY, "storey"],
  [BOT_SPACE, "space"],
  [BOT_ELEMENT, "element"],
]);

/**
 * Most specific first. A referent typed as both `bot:Building` and `bot:Space`
 * is a building; one typed as both an observation and a `prov:Activity` is an
 * observation. `damage` leads: a `dot:Damage` is never anything else, and a
 * space standing for one represents no `bot:Space` beside it.
 */
const ROLE_PRECEDENCE: EntityRole[] = [
  "damage",
  "model",
  "observation",
  "document",
  "site",
  "building",
  "storey",
  "element",
  "space",
];

/** The BOT hierarchy roles a plan-shape override is allowed to refine. */
const BOT_HIERARCHY_ROLES: EntityRole[] = [
  "site",
  "building",
  "storey",
  "space",
];

function roleOfReferent(quads: Quad[], referentId: string): EntityRole[] {
  return objectValues(quads, referentId, RDF_TYPE).flatMap((type) => {
    const role = ROLE_BY_TYPE.get(type);
    return role ? [role] : [];
  });
}

/**
 * A `spot:HorizontalAreaSpace` is a floor plan and a `spot:VerticalAreaSpace`
 * is a section, whatever they represent — a plan sheet drawn over a
 * `bot:Space` is still 2D drawing content, not a room. Read from the space's
 * own type rather than the referent's, so it only refines what would
 * otherwise fall into the BOT hierarchy (`site`, `building`, `storey`,
 * `space`) or nothing at all — an observation pinned to a plan, or a plan
 * filed as a `dcat:Dataset` document, keeps the role that already says more
 * about it.
 */
function planShapeOf(quads: Quad[], spaceId: string): EntityRole | undefined {
  const types = objectValues(quads, spaceId, RDF_TYPE);
  if (types.includes(SPOT_HORIZONTAL_AREA_SPACE)) return "floorplan";
  if (types.includes(SPOT_VERTICAL_AREA_SPACE)) return "section";
  return undefined;
}

function isCamera(quads: Quad[], referentId: string): boolean {
  return quads.some(
    (quad) =>
      quad.object.value === referentId &&
      (quad.predicate.value === BCF_HAS_PERSPECTIVE_CAMERA ||
        quad.predicate.value === BCF_HAS_ORTHOGONAL_CAMERA),
  );
}

/**
 * Whether a referent is a 3D model rather than any other kind of dataset.
 *
 * A model and a picture are both a `dcat:Dataset`, so the class alone
 * cannot tell them apart. What separates them is the media the dataset
 * distributes: an IFC model carries the STEP media type, a picture an
 * image one. Read from the distribution rather than from a file extension,
 * so it follows what the graph asserts about the bytes.
 */
function isModel(quads: Quad[], referentId: string): boolean {
  return objectValues(quads, referentId, DCAT_DISTRIBUTION).some(
    (distributionId) =>
      objectValues(quads, distributionId, DCAT_MEDIA_TYPE).includes(
        MEDIA_TYPE_IFC,
      ),
  );
}

/**
 * Assigns a role to every Entity Space that `spot:represents` something, and
 * the model role to every space in `modelSpaceIds`.
 *
 * A space that shows an IFC file exported as a Document Space has no
 * referent, so its role cannot come from `spot:represents`. The caller finds
 * these spaces with the model files (see `domain/modelFiles.ts`).
 *
 * A plan sheet without a referent is still a floor plan or a section: that
 * role comes from the space's own SPOT class, not from a referent.
 *
 * Other spaces without a referent are left out rather than guessed at, so a
 * caller falls back to the neutral appearance for them.
 */
export function buildEntityRoles(
  quads: Quad[],
  modelSpaceIds: ReadonlySet<string> = new Set(),
): Map<string, EntityRole> {
  // Candidates are gathered across every referent of a space before precedence
  // is applied, rather than resolved one `spot:represents` at a time. A space
  // may stand for more than one thing, and deciding per quad would let the last
  // one seen win instead of the most specific one.
  const candidatesBySpace = new Map<string, EntityRole[]>();
  for (const quad of quads) {
    if (quad.predicate.value !== SPOT_REPRESENTS) continue;
    const spaceId = quad.subject.value;
    const referentId = quad.object.value;
    const candidates = candidatesBySpace.get(spaceId) ?? [];
    candidates.push(...roleOfReferent(quads, referentId));
    if (isCamera(quads, referentId)) candidates.push("observation");
    if (isModel(quads, referentId)) candidates.push("model");
    candidatesBySpace.set(spaceId, candidates);
  }
  for (const spaceId of modelSpaceIds) {
    const candidates = candidatesBySpace.get(spaceId) ?? [];
    candidates.push("model");
    candidatesBySpace.set(spaceId, candidates);
  }

  const roles = new Map<string, EntityRole>();
  for (const [spaceId, candidates] of candidatesBySpace) {
    const role = ROLE_PRECEDENCE.find((candidate) =>
      candidates.includes(candidate),
    );
    const planShape =
      (!role || BOT_HIERARCHY_ROLES.includes(role)) &&
      planShapeOf(quads, spaceId);
    if (planShape) roles.set(spaceId, planShape);
    else if (role) roles.set(spaceId, role);
  }
  for (const quad of quads) {
    if (quad.predicate.value !== RDF_TYPE) continue;
    const spaceId = quad.subject.value;
    if (candidatesBySpace.has(spaceId)) continue;
    if (quad.object.value === SPOT_HORIZONTAL_AREA_SPACE)
      roles.set(spaceId, "floorplan");
    else if (
      quad.object.value === SPOT_VERTICAL_AREA_SPACE &&
      !roles.has(spaceId)
    )
      roles.set(spaceId, "section");
  }
  return roles;
}
