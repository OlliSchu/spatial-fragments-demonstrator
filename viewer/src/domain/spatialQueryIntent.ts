import type { EntityRole } from "./entityRoles.js";

/**
 * What a spatial question is, before anything decides how to ask it.
 *
 * The viewer produces one of these and never a query string: the adapter in
 * `transport/spatialQueryAdapter.ts` is the only thing that knows spot-q
 * exists (§15). Keeping the two apart is what lets an operation the satellite
 * cannot answer still be represented here, and refused in one place.
 */

/** How much of an occurrence's shape a query should use. */
export type GeometryMode = "auto" | "actual" | "boundingBox" | "centroid";

export type SpatialQueryOrigin =
  | {
      kind: "occurrence";
      occurrenceId: string;
      entityId: string;
      geometryMode: GeometryMode;
    }
  | {
      kind: "pickedPoint";
      /** In the reference space named by `referenceSpaceId`, not viewer world. */
      position: [number, number, number];
      hitOccurrenceId?: string;
      hitEntityId?: string;
      referenceSpaceId: string;
    }
  | {
      kind: "camera";
      position: [number, number, number];
      direction: [number, number, number];
      referenceSpaceId: string;
    };

/**
 * The orientation is in the name, never inferred from a predicate (§13).
 *
 * `inside` means "find things inside the origin"; `contains` means "find the
 * things the origin is inside of". They are not each other's spelling — they
 * differ in which operand the origin is.
 */
export type SpatialRelationship =
  | "withinDistance"
  | "nearest"
  | "inside"
  | "contains"
  | "intersects"
  | "touches";

export type SpatialQueryScope =
  | { kind: "storey"; occurrenceId: string }
  | { kind: "asset"; occurrenceId: string }
  | { kind: "project" }
  | { kind: "custom" };

export interface SpatialQueryIntent {
  origin: SpatialQueryOrigin;
  /** Entity roles to return. Empty means every role. */
  targetRoles: EntityRole[];
  relationship: SpatialRelationship;
  distance?: number;
  nearestCount?: number;
  scope: SpatialQueryScope;
  includeHidden?: boolean;
  /** Counts boundary contact as a hit, where the relation distinguishes. */
  includeTouching?: boolean;
}

/**
 * Why an intent cannot be executed, or `undefined` when it can.
 *
 * The satellite's own limits, checked before a query is built rather than
 * discovered as an empty result set. Every message names the capability that
 * is missing, so a reader can tell "nothing is there" from "this cannot be
 * asked" (§15).
 */
export interface UnsupportedReason {
  code:
    | "pointRelation"
    | "actualGeometry"
    | "missingDistance"
    | "missingCount"
    | "cameraRelation";
  message: string;
}

/**
 * The relations spot-q can evaluate against a bare point.
 *
 * `spot-q:distance` and `spot-q:nearby` parse a `geo:wktLiteral` operand; every
 * RCC-style relation calls `parseSpaceId`, which returns null for a literal, so
 * a point can only ever be asked a distance question. A sphere buffer around a
 * picked point is therefore not intersectable — `nearby` with that radius is
 * the equivalent under the runtime's AABB semantics, and is what the menu
 * offers instead.
 */
const POINT_RELATIONSHIPS = new Set<SpatialRelationship>([
  "withinDistance",
  "nearest",
]);

export function unsupportedReason(
  intent: SpatialQueryIntent,
): UnsupportedReason | undefined {
  const { origin, relationship } = intent;

  if (origin.kind !== "occurrence" && !POINT_RELATIONSHIPS.has(relationship)) {
    return {
      code: origin.kind === "camera" ? "cameraRelation" : "pointRelation",
      message:
        "The spatial service compares a point only by distance. Containment and intersection need an occurrence as the origin.",
    };
  }

  // Every extent in the runtime is an axis-aligned bounding box, so a query
  // cannot be measured against a mesh even where one is drawn.
  if (origin.kind === "occurrence" && origin.geometryMode === "actual") {
    return {
      code: "actualGeometry",
      message:
        "The spatial service stores axis-aligned bounds only. Choose bounding box or centroid.",
    };
  }

  if (relationship === "withinDistance" && !(intent.distance! > 0)) {
    return {
      code: "missingDistance",
      message: "Enter a distance greater than zero.",
    };
  }

  if (relationship === "nearest" && !(intent.nearestCount! > 0)) {
    return {
      code: "missingCount",
      message: "Enter how many results to return.",
    };
  }

  return undefined;
}

/** Whether the menu should offer this relation for this origin at all. */
export function isRelationshipAvailable(
  originKind: SpatialQueryOrigin["kind"],
  relationship: SpatialRelationship,
): boolean {
  return originKind === "occurrence" || POINT_RELATIONSHIPS.has(relationship);
}

/** The controls a relation actually needs, so the builder can hide the rest. */
export function requiredParameters(relationship: SpatialRelationship): {
  distance: boolean;
  count: boolean;
} {
  return {
    distance: relationship === "withinDistance",
    count: relationship === "nearest",
  };
}

/** Stable UI wording, independent of the predicate the adapter picks (§5). */
export const RELATIONSHIP_LABEL: Record<SpatialRelationship, string> = {
  withinDistance: "Within distance",
  nearest: "Nearest",
  inside: "Inside selected object",
  contains: "Containing selected object",
  intersects: "Intersecting selected object",
  touches: "Touching selected object",
};

export interface SpatialQueryResult {
  entityId: string;
  /** Present when the relation returned one; `nearby` always does. */
  distance?: number;
}
