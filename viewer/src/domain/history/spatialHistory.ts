import { DataFactory } from "rdf-data-factory";

import {
  hydrateSpatialSceneWorldData,
  matrixToColumnMajorLiteral,
  parseColumnMajorMatrixLiteral,
  type Matrix4,
  type QuadStore,
  type RdfTerm,
  type SpatialPlacement,
  type SpatialScene,
} from "@spot-demonstrator/spatial-core";

import type {
  SpatialHistory,
  SpatialHistoryActivity,
  SpatialHistoryChange,
  SpatialHistoryState,
} from "./types.js";

const { namedNode } = new DataFactory();
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const RDFS = "http://www.w3.org/2000/01/rdf-schema#";
const PROV = "http://www.w3.org/ns/prov#";
const FOAF = "http://xmlns.com/foaf/0.1/";
const DCTERMS = "http://purl.org/dc/terms/";
const SPOT = "https://w3id.org/spot#";
const GOM = "https://w3id.org/gom#";

const RDF_TYPE = `${RDF}type`;
const RDF_REIFIES = `${RDF}reifies`;
const RDFS_LABEL = `${RDFS}label`;
const DCTERMS_TITLE = `${DCTERMS}title`;
const FOAF_NAME = `${FOAF}name`;
const PROV_GENERATED = `${PROV}wasGeneratedBy`;
const PROV_REVISION = `${PROV}wasRevisionOf`;
const PROV_ENDED = `${PROV}endedAtTime`;
const PROV_AGENT = `${PROV}wasAssociatedWith`;
const MATRIX = `${GOM}hasTransformationMatrix`;
const HAS_APPEARANCE = `${SPOT}hasAppearance`;

function values(
  store: QuadStore,
  subject: string,
  predicate: string,
): RdfTerm[] {
  return store
    .getQuads(namedNode(subject), namedNode(predicate), null, null)
    .map((quad) => quad.object);
}

function iri(
  store: QuadStore,
  subject: string,
  predicate: string,
): string | undefined {
  const terms = values(store, subject, predicate);
  return terms.length === 1 && terms[0]?.termType === "NamedNode"
    ? terms[0].value
    : undefined;
}

function literal(
  store: QuadStore,
  subject: string,
  predicate: string,
): string | undefined {
  const terms = values(store, subject, predicate);
  return terms.length === 1 && terms[0]?.termType === "Literal"
    ? terms[0].value
    : undefined;
}

function label(store: QuadStore, id: string): string | undefined {
  return (
    literal(store, id, RDFS_LABEL) ??
    literal(store, id, DCTERMS_TITLE) ??
    literal(store, id, FOAF_NAME)
  );
}

function isSpaceType(term: RdfTerm): boolean {
  return (
    term.termType === "NamedNode" &&
    term.value.startsWith(SPOT) &&
    term.value.endsWith("Space")
  );
}

/**
 * The activity that generated a resource, with `prov:wasGeneratedBy` on the
 * resource itself, or undefined. A reifier is not a resource of the scene.
 */
function generationOf(store: QuadStore, id: string): string | undefined {
  if (store.getQuads(namedNode(id), namedNode(RDF_REIFIES), null, null).length)
    return undefined;
  return iri(store, id, PROV_GENERATED);
}

/**
 * Reads the SPOT events of the history. BCF reifiers are ignored.
 *
 * A registration is the generation of a space: `prov:wasGeneratedBy` on the
 * space itself, or, in older exports, a reifier of its SPOT type. A
 * placement is a reifier of a matrix statement, or the generation of an
 * appearance by a later activity than the generation of its space, for
 * example a space placed later.
 */
export function readSpatialHistory(store: QuadStore): SpatialHistory {
  const warnings: string[] = [];
  const byActivity = new Map<string, SpatialHistoryChange[]>();
  const registeredSpaceIds = new Set<string>();
  const historicalAppearanceIds = new Set<string>();
  const spaceIds = new Set(
    store
      .getQuads(null, namedNode(RDF_TYPE), null, null)
      .filter((quad) => isSpaceType(quad.object))
      .map((quad) => quad.subject.value),
  );

  for (const quad of store.getQuads(null, namedNode(RDF_REIFIES), null, null)) {
    if (
      quad.subject.termType !== "NamedNode" ||
      quad.object.termType !== "Quad"
    )
      continue;
    const assertionId = quad.subject.value;
    const statement = quad.object;
    const isRegistration =
      statement.predicate.value === RDF_TYPE && isSpaceType(statement.object);
    const isPlacement = statement.predicate.value === MATRIX;
    if (!isRegistration && !isPlacement) continue;
    if (statement.subject.termType !== "NamedNode") {
      warnings.push(`Spatial assertion ${assertionId} has no named resource.`);
      continue;
    }
    const activityId = iri(store, assertionId, PROV_GENERATED);
    if (!activityId) {
      warnings.push(
        `Spatial assertion ${assertionId} has no single generation activity.`,
      );
      continue;
    }

    let change: SpatialHistoryChange;
    if (isRegistration) {
      registeredSpaceIds.add(statement.subject.value);
      change = {
        type: "space-registered",
        resourceId: statement.subject.value,
        assertionId,
      };
    } else {
      historicalAppearanceIds.add(statement.subject.value);
      if (statement.object.termType !== "Literal") {
        warnings.push(
          `Placement assertion ${assertionId} has no matrix literal.`,
        );
        continue;
      }
      try {
        change = {
          type: iri(store, assertionId, PROV_REVISION)
            ? "placement-updated"
            : "placement-created",
          resourceId: statement.subject.value,
          appearanceId: statement.subject.value,
          assertionId,
          matrix: parseColumnMajorMatrixLiteral(statement.object.value),
          matrixLiteral: statement.object.value,
        };
      } catch (error) {
        warnings.push(
          `Placement assertion ${assertionId} has an invalid matrix: ${error instanceof Error ? error.message : String(error)}`,
        );
        continue;
      }
    }
    const changes = byActivity.get(activityId) ?? [];
    changes.push(change);
    byActivity.set(activityId, changes);
  }

  // Generation on the resource: the reified variant of the provenance chapter.
  const record = (activityId: string, change: SpatialHistoryChange) => {
    const changes = byActivity.get(activityId) ?? [];
    changes.push(change);
    byActivity.set(activityId, changes);
  };
  for (const spaceId of spaceIds) {
    const activityId = generationOf(store, spaceId);
    if (!activityId || registeredSpaceIds.has(spaceId)) continue;
    registeredSpaceIds.add(spaceId);
    record(activityId, {
      type: "space-registered",
      resourceId: spaceId,
      assertionId: spaceId,
    });
  }
  for (const link of store.getQuads(
    null,
    namedNode(HAS_APPEARANCE),
    null,
    null,
  )) {
    if (
      link.subject.termType !== "NamedNode" ||
      link.object.termType !== "NamedNode"
    )
      continue;
    const appearanceId = link.object.value;
    const activityId = generationOf(store, appearanceId);
    if (!activityId || activityId === generationOf(store, link.subject.value))
      continue;
    // A reifier of the matrix that the same activity generated describes
    // this placement already.
    if (
      (byActivity.get(activityId) ?? []).some(
        (change) => change.appearanceId === appearanceId,
      )
    )
      continue;
    const matrixTerm = values(store, appearanceId, MATRIX)[0];
    if (matrixTerm?.termType !== "Literal") continue;
    try {
      historicalAppearanceIds.add(appearanceId);
      record(activityId, {
        type: "placement-created",
        resourceId: appearanceId,
        appearanceId,
        assertionId: appearanceId,
        matrix: parseColumnMajorMatrixLiteral(matrixTerm.value),
        matrixLiteral: matrixTerm.value,
      });
    } catch (error) {
      warnings.push(
        `Appearance ${appearanceId} has an invalid matrix: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  const activities: SpatialHistoryActivity[] = [];
  for (const [id, changes] of byActivity) {
    const time = literal(store, id, PROV_ENDED);
    if (!time || Number.isNaN(Date.parse(time))) {
      warnings.push(`Spatial activity ${id} has no valid end time.`);
      continue;
    }
    const agentId = iri(store, id, PROV_AGENT);
    if (!agentId) warnings.push(`Spatial activity ${id} has no single agent.`);
    const affectedResourceIds = [
      ...new Set(changes.map((change) => change.resourceId)),
    ].sort();
    activities.push({
      id,
      label: label(store, id) ?? id,
      time,
      ...(agentId
        ? { agentId, agentLabel: label(store, agentId) ?? agentId }
        : {}),
      changes: changes.sort(
        (left, right) =>
          left.resourceId.localeCompare(right.resourceId) ||
          left.type.localeCompare(right.type),
      ),
      affectedResourceIds,
    });
  }
  activities.sort(
    (left, right) =>
      Date.parse(left.time) - Date.parse(right.time) ||
      left.id.localeCompare(right.id),
  );
  return {
    activities,
    registeredSpaceIds,
    spaceIds,
    historicalAppearanceIds,
    warnings,
  };
}

export function spatialStateAt(
  _store: QuadStore,
  history: SpatialHistory,
  cursor: number,
): SpatialHistoryState {
  const boundedCursor = Math.max(
    -1,
    Math.min(cursor, history.activities.length - 1),
  );
  const visibleSpaceIds = new Set(
    [...history.spaceIds].filter((id) => !history.registeredSpaceIds.has(id)),
  );
  const activeMatrices = new Map<string, Matrix4>();
  const activeMatrixLiterals = new Map<string, string>();
  for (const activity of history.activities.slice(0, boundedCursor + 1)) {
    for (const change of activity.changes) {
      if (change.type === "space-registered")
        visibleSpaceIds.add(change.resourceId);
      if (change.appearanceId && change.matrix && change.matrixLiteral) {
        activeMatrices.set(change.appearanceId, [...change.matrix] as Matrix4);
        activeMatrixLiterals.set(change.appearanceId, change.matrixLiteral);
      }
    }
  }
  const currentActivity = history.activities[boundedCursor];
  return {
    cursor: boundedCursor,
    visibleSpaceIds,
    activeMatrices,
    activeMatrixLiterals,
    historicalAppearanceIds: new Set(history.historicalAppearanceIds),
    ...(currentActivity ? { currentActivity } : {}),
    affectedResourceIds: currentActivity?.affectedResourceIds ?? [],
    warnings: [...history.warnings],
  };
}

function clonePlacement(placement: SpatialPlacement): SpatialPlacement {
  return {
    ...placement,
    localMatrix: [...placement.localMatrix] as Matrix4,
    ...(placement.worldMatrix
      ? { worldMatrix: [...placement.worldMatrix] as Matrix4 }
      : {}),
    ...(placement.worldPosition
      ? { worldPosition: { ...placement.worldPosition } }
      : {}),
    ...(placement.worldAabb
      ? {
          worldAabb: {
            min: [...placement.worldAabb.min] as [number, number, number],
            max: [...placement.worldAabb.max] as [number, number, number],
          },
        }
      : {}),
  };
}

/** Rebuilds a scene at one discrete history event, including descendant transforms. */
export function applySpatialHistoryState(
  scene: SpatialScene,
  state: SpatialHistoryState,
): SpatialScene {
  const entities = new Map(
    [...scene.entities]
      .filter(([id]) => state.visibleSpaceIds.has(id))
      .map(([id, entity]) => [id, { ...entity }] as const),
  );
  const placements = new Map<string, SpatialPlacement>();
  for (const [id, source] of scene.placements) {
    if (!entities.has(source.entityId)) continue;
    if (source.parentEntityId && !entities.has(source.parentEntityId)) continue;
    if (state.historicalAppearanceIds.has(id) && !state.activeMatrices.has(id))
      continue;
    const placement = clonePlacement(source);
    const historical = state.activeMatrices.get(id);
    if (historical) {
      placement.localMatrix = [...historical] as Matrix4;
      placement.localMatrixLiteral =
        state.activeMatrixLiterals.get(id) ??
        matrixToColumnMajorLiteral(historical);
    }
    delete placement.worldMatrix;
    delete placement.worldPosition;
    delete placement.worldAabb;
    placements.set(id, placement);
  }

  const entityPlacementIds = new Map(
    [...scene.entityPlacementIds].filter(
      ([entityId, placementId]) =>
        entities.has(entityId) && placements.has(placementId),
    ),
  );
  const entityPlacementIdsByEntityId = new Map<string, string[]>(
    [...scene.entityPlacementIdsByEntityId]
      .filter(([entityId]) => entities.has(entityId))
      .map(
        ([entityId, placementIds]) =>
          [
            entityId,
            placementIds.filter((placementId) => placements.has(placementId)),
          ] as const,
      )
      .filter(([, placementIds]) => placementIds.length > 0),
  );
  const childrenByEntityId = new Map<string, string[]>();
  for (const placement of placements.values()) {
    if (!placement.parentEntityId) continue;
    const children = childrenByEntityId.get(placement.parentEntityId) ?? [];
    children.push(placement.entityId);
    childrenByEntityId.set(placement.parentEntityId, children);
  }
  for (const children of childrenByEntityId.values()) children.sort();
  const result: SpatialScene = {
    entities,
    placements,
    entityPlacementIds,
    entityPlacementIdsByEntityId,
    childrenByEntityId,
    rootEntityIds: [...entities.keys()]
      .filter((id) => !entityPlacementIds.has(id))
      .sort(),
    version: scene.version + 1,
  };
  hydrateSpatialSceneWorldData(result);
  return result;
}
