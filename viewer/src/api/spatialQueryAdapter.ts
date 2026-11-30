import { endpoints } from "./endpoints.js";
import {
  unsupportedReason,
  type SpatialQueryIntent,
  type SpatialRelationship,
} from "../domain/spatialQueryIntent.js";
import type { EntityRole } from "../domain/entityRoles.js";
import { MEDIA_TYPE_IFC } from "../domain/vocabulary.js";

/**
 * Turns a spatial question into the query that answers it.
 *
 * The single place that knows spot-q's predicate names and their operand
 * order. A visual component never builds a query string (§15), so a change in
 * the satellite's contract lands here and nowhere else.
 */

const PREFIXES = `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
PREFIX spot: <https://w3id.org/spot#>
PREFIX bot: <https://w3id.org/bot#>
PREFIX geo: <http://www.opengis.net/ont/geosparql#>
PREFIX sosa: <http://www.w3.org/ns/sosa/>
PREFIX dcat: <http://www.w3.org/ns/dcat#>
PREFIX dot: <https://w3id.org/dot#>
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>`;

/** Candidate/overfetch budget for `nearby`, not the result limit. */
const NEARBY_CANDIDATE_LIMIT = 500;
const RELATION_LIMIT = 500;

/**
 * The referent classes each role is recognised by.
 *
 * The viewer's roles come from `spot:represents` plus the referent's classes
 * (see `domain/entityRoles.ts`); filtering by role in SPARQL means asking the
 * same question of the main store, which is why these patterns live beside the
 * query rather than in the role module.
 */
const ROLE_CLASSES: Partial<Record<EntityRole, string[]>> = {
  site: ["bot:Site"],
  building: ["bot:Building"],
  storey: ["bot:Storey"],
  space: ["bot:Space"],
  element: ["bot:Element"],
  observation: ["sosa:Observation", "sosa:Sample"],
  document: ["dcat:Dataset"],
  damage: ["dot:Damage"],
};

/**
 * How each relation is spelled.
 *
 * The origin is always the bound `spot-q:target` and `?space` is always the
 * free subject, so every one of these enumerates. The orientation §13 asks to
 * be explicit about is carried by the predicate pair rather than by swapping
 * operands: `spot-q:inside` answers "which spaces are inside the origin" and
 * `spot-q:contains` answers "which spaces contain the origin". They are
 * separate property functions in the satellite, not one relation read
 * backwards, which is why "find everything inside this room" and "find what
 * contains this picture" are both a bound target with a free subject.
 */
const RELATION_PREDICATE: Record<
  Exclude<SpatialRelationship, "withinDistance" | "nearest">,
  string
> = {
  inside: "spot-q:inside",
  contains: "spot-q:contains",
  intersects: "spot-q:intersects",
  touches: "spot-q:touches",
};

export class UnsupportedSpatialQuery extends Error {
  override readonly name = "UnsupportedSpatialQuery";
}

function wktPoint(position: readonly [number, number, number]): string {
  // Serialized at full double precision: a picked point is a location in the
  // scene's own units, and rounding it here would move the query origin (§14).
  const [x, y, z] = position.map((value) => String(value));
  return `"POINT Z(${x} ${y} ${z})"^^geo:wktLiteral`;
}

/**
 * Restricts `?space` to the roles the user asked for.
 *
 * Always emits at least one pattern the main store answers, even when no role
 * was chosen. That is not decoration: the gateway federates with Comunica,
 * and a WHERE clause holding nothing but a SERVICE block is delegated to that
 * endpoint whole — modifiers included. The satellite then receives the outer
 * `SELECT DISTINCT` and rejects it, because it evaluates property functions
 * rather than a general SPARQL query. Anchoring `?space` locally keeps the
 * SERVICE block a sub-operation of a query the gateway itself runs.
 *
 * With no role chosen the anchor is `?space a ?spaceClass`, which every Entity
 * Space in the store satisfies. So it constrains nothing, and a space whose
 * referent carries none of the known classes is still returned.
 */
function roleFilter(roles: readonly EntityRole[]): string {
  const classes = [
    ...new Set(roles.flatMap((role) => ROLE_CLASSES[role] ?? [])),
  ];
  // `model` is not a class the way the other roles are: a model and a
  // picture are both a `dcat:Dataset`, told apart only by the media their
  // distribution carries. So it contributes a pattern of its own rather than
  // another entry in the class list.
  const wantsModel = roles.includes("model");
  if (roles.length === 0 || (classes.length === 0 && !wantsModel)) {
    return `  ?space rdf:type ?spaceClass .`;
  }

  const branches: string[] = [];
  if (classes.length > 0) {
    branches.push(`    ?space spot:represents ?referent .
    VALUES ?targetClass { ${classes.join(" ")} }
    ?referent rdf:type ?targetClass .`);
  }
  if (wantsModel) {
    // A model file is either the referent of the space, or a Document Space
    // the space appears in, as the Blender add-on exports it.
    branches.push(
      `    ?space (spot:represents|spot:hasAppearance/spot:appearsIn)/dcat:distribution/dcat:mediaType "${MEDIA_TYPE_IFC}" .`,
    );
  }

  if (branches.length === 1) return branches[0]!;
  return `  {
${branches.join("\n  } UNION {\n")}
  }`;
}

/**
 * Confines the result to a subtree.
 *
 * Expressed as containment in the scope's own space, which is the only sense
 * of "scope" the graph can answer. `project` and `custom` add nothing: the
 * first is the whole store, and the second is resolved by the caller into an
 * explicit occurrence before it gets here.
 */
function scopeFilter(intent: SpatialQueryIntent): string {
  const { scope } = intent;
  if (scope.kind !== "storey" && scope.kind !== "asset") return "";
  return `    ?space spot-q:inside [ spot-q:target <${scope.occurrenceId}> ; spot-q:limit ${RELATION_LIMIT} ] .`;
}

export interface SpatialQueryRequest {
  query: string;
  /** Applied after the query, where the relation cannot express it. */
  resultLimit?: number;
  /** Dropped from the answer: a space trivially relates to itself. */
  excludeEntityId?: string;
}

/**
 * Builds the SPARQL for an intent, or throws when the satellite cannot answer.
 *
 * Refusing here rather than returning an empty result is what keeps "nothing
 * matched" distinguishable from "this cannot be asked" (§15).
 */
export function buildSpatialQuery(
  intent: SpatialQueryIntent,
  spotQServiceUrl: string = endpoints.spotQService,
): SpatialQueryRequest {
  const reason = unsupportedReason(intent);
  if (reason) throw new UnsupportedSpatialQuery(reason.message);

  const roles = roleFilter(intent.targetRoles);
  const scope = scopeFilter(intent);

  if (
    intent.relationship === "withinDistance" ||
    intent.relationship === "nearest"
  ) {
    return buildNearbyQuery(intent, roles, scope, spotQServiceUrl);
  }
  return buildRelationQuery(intent, roles, scope, spotQServiceUrl);
}

/**
 * The distance questions, which are the only ones a point can be asked.
 *
 * `spot-q:nearby` is used for both: "within distance" is a radius with no
 * result cap, and "nearest" is a generous radius with an outer LIMIT. The
 * satellite orders by distance already, but the ORDER BY is restated outside
 * the SERVICE because the host is free to reorder a federated result.
 */
function buildNearbyQuery(
  intent: SpatialQueryIntent,
  roles: string,
  scope: string,
  spotQServiceUrl: string,
): SpatialQueryRequest {
  const { origin } = intent;
  const center =
    origin.kind === "occurrence"
      ? `<${origin.entityId}>`
      : wktPoint(origin.position);

  // A "nearest" search has no radius of its own. The distance the user gave,
  // when they gave one, is a maximum; without one the search still needs a
  // bound, and the scene's own extent is the only honest one available — so
  // an explicit large radius is used and the count does the limiting.
  const radius =
    intent.relationship === "withinDistance"
      ? intent.distance!
      : (intent.distance ?? 1e9);

  // The frame every candidate and the centre are resolved in. A point is only
  // meaningful in the frame it was picked in, and two sheets can share a
  // page's coordinates at different scales, so this is not optional (§14).
  const root =
    origin.kind === "occurrence"
      ? ""
      : ` ;\n      spot-q:root <${origin.referenceSpaceId}>`;

  const limit =
    intent.relationship === "nearest" ? `\nLIMIT ${intent.nearestCount}` : "";

  const query = `${PREFIXES}
SELECT DISTINCT ?space ?distance WHERE {
${roles}
  SERVICE <${spotQServiceUrl}> {
    ?space spot-q:nearby [
      spot-q:center ${center} ;
      spot-q:radius ${radius} ;
      spot-q:limit ${NEARBY_CANDIDATE_LIMIT} ;
      spot-q:value ?distance${root}
    ] .
${scope}
  }
}
ORDER BY ?distance${limit}`;

  return {
    query,
    resultLimit:
      intent.relationship === "nearest" ? intent.nearestCount : undefined,
  };
}

/**
 * The containment and contact questions, which need two spaces.
 *
 * The unbound-subject form is what makes these useful: with `?space` free and
 * the origin bound as the target, the satellite enumerates every space in the
 * relation instead of testing one pair.
 */
function buildRelationQuery(
  intent: SpatialQueryIntent,
  roles: string,
  scope: string,
  spotQServiceUrl: string,
): SpatialQueryRequest {
  const origin = intent.origin;
  if (origin.kind !== "occurrence") {
    // Unreachable: `unsupportedReason` rejects this combination above. Stated
    // so the narrowing is explicit rather than assumed.
    throw new UnsupportedSpatialQuery(
      "This relation needs an occurrence as its origin.",
    );
  }

  const predicate =
    RELATION_PREDICATE[intent.relationship as keyof typeof RELATION_PREDICATE];

  const query = `${PREFIXES}
SELECT DISTINCT ?space WHERE {
${roles}
  SERVICE <${spotQServiceUrl}> {
    ?space ${predicate} [ spot-q:target <${origin.entityId}> ; spot-q:limit ${RELATION_LIMIT} ] .
${scope}
  }
}
LIMIT ${RELATION_LIMIT}`;

  // Dropped from the answer rather than from the query.
  //
  // A space is inside itself, contains itself, and intersects itself, so the
  // satellite returns the origin for three of the four relations — the same
  // trivial answer `spacesOfStoreyCutBy` already strips for storeys. It is
  // noise, and it makes the origin both origin and result, which the viewer
  // draws as two different things (§16).
  //
  // A FILTER cannot do it: Comunica rewrites the `[ ... ]` descriptor into a
  // variable and reorders the group around the filter, which separates the
  // descriptor triples from their pattern. The satellite then sees a bare
  // variable and rejects the block. Excluding it here needs no planner
  // cooperation.
  return { query, excludeEntityId: origin.entityId };
}
