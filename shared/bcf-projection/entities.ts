import type { Matrix4, QuadStore } from "@spot-demonstrator/spatial-core";

import {
  indexAssertionsByPredicate,
  indexCommentTextAssertions,
  resolveCommentModification,
  TOPIC_MUTABLE_PREDICATES,
} from "./comments.js";
import {
  agentLabel,
  instancesOf,
  literalValues,
  namedNode,
  objectIris,
  objectLiterals,
  objectResources,
  objectValues,
  parseDouble,
  parseInteger,
  parseMediaType,
  parsePositiveDouble,
  pathLocalizedValues,
  requireLiteral,
  requireResourceLiteral,
  resourceIri,
  resourceLiterals,
  selectLocalized,
  singleIri,
  singleLiteral,
  singleLiteralValue,
  unique,
  type LiteralTerm,
} from "./graph.js";
import {
  cameraFromWorldMatrix,
  cameraOfViewpoint,
  projectViewpointGeometry,
} from "./resolve.js";
import {
  BcfProjectionError,
  type BcfCamera,
  type BcfComment,
  type BcfExtensions,
  type BcfPoint,
  type BcfProject,
  type BcfTopic,
  type BcfViewpoint,
  type BcfViewpointReframeSource,
  type RawViewpointGeometry,
  type ResolvedPose,
} from "./types.js";
import {
  BCF_COMMENT,
  BCF_HAS_ASPECT_RATIO,
  BCF_HAS_ASSIGNED_TO,
  BCF_HAS_BITMAP,
  BCF_HAS_BITMAP_IMAGE,
  BCF_HAS_CLIPPING_PLANE,
  BCF_HAS_COMMENT_TEXT,
  BCF_HAS_DIRECTION,
  BCF_HAS_DUE_DATE,
  BCF_HAS_END_POINT,
  BCF_HAS_EXTENSION_SCHEMA,
  BCF_HAS_FIELD_OF_VIEW,
  BCF_HAS_HEIGHT,
  BCF_HAS_INDEX,
  BCF_HAS_LABELS,
  BCF_HAS_LABEL_SCHEME,
  BCF_HAS_LINE,
  BCF_HAS_LOCATION,
  BCF_HAS_NORMAL,
  BCF_HAS_PRIORITY,
  BCF_HAS_PRIORITY_SCHEME,
  BCF_HAS_PROJECT,
  BCF_HAS_REFERENCE_LINK,
  BCF_HAS_SNAPSHOT,
  BCF_HAS_STAGE,
  BCF_HAS_STAGE_SCHEME,
  BCF_HAS_START_POINT,
  BCF_HAS_STATUS_SCHEME,
  BCF_HAS_TOPIC,
  BCF_HAS_TOPIC_STATUS,
  BCF_HAS_TOPIC_TYPE,
  BCF_HAS_TYPE_SCHEME,
  BCF_HAS_UP_VECTOR,
  BCF_HAS_USER,
  BCF_HAS_VIEWPOINT,
  BCF_HAS_VIEW_TO_WORLD_SCALE,
  BCF_POINT_3D,
  BCF_PROJECT,
  BCF_REFERENCE_SPACE,
  BCF_TOPIC,
  BCF_VECTOR_3D,
  BCF_VIEWPOINT,
  DCAT_ACCESS_URL,
  DCAT_DISTRIBUTION,
  DCAT_DOWNLOAD_URL,
  DCAT_MEDIA_TYPE,
  DCTERMS_CREATED,
  DCTERMS_CREATOR,
  DCTERMS_DESCRIPTION,
  DCTERMS_IDENTIFIER,
  DCTERMS_TITLE,
  SKOS_IN_SCHEME,
  SKOS_PREF_LABEL,
} from "./vocabulary.js";

/**
 * Parses a bcfOWL coordinate literal.
 *
 * The datatype is checked, not guessed. A vector arriving where a point is
 * expected would silently change the geometry.
 */
function parseCoordinates(
  term: LiteralTerm,
  description: string,
  datatype: string,
): BcfPoint {
  if (term.datatype !== datatype) {
    throw new BcfProjectionError(`${description} has an invalid RDF datatype.`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(term.value);
  } catch (cause) {
    throw new BcfProjectionError(
      `${description} has invalid JSON coordinates.`,
      {
        cause,
      },
    );
  }
  if (
    !Array.isArray(parsed) ||
    parsed.length !== 3 ||
    !parsed.every(
      (value) => typeof value === "number" && Number.isFinite(value),
    )
  ) {
    throw new BcfProjectionError(
      `${description} requires three finite coordinates.`,
    );
  }
  const [x, y, z] = parsed as [number, number, number];
  return { x, y, z };
}

/**
 * The URL of the image bytes behind a `dcat:Dataset`.
 *
 * `dcat:downloadURL` names the file itself, which is what an image endpoint
 * needs. A dataset that only states `dcat:accessURL` describes where to
 * negotiate for it, and that is a landing page as often as it is a file, so it
 * is used only as a fallback.
 */
function downloadUrlOf(store: QuadStore, imageIri: string): string | undefined {
  const distributions = objectIris(store, imageIri, DCAT_DISTRIBUTION);
  const urls = unique(
    distributions.flatMap((distribution) =>
      objectIris(store, distribution, DCAT_DOWNLOAD_URL),
    ),
  );
  if (urls.length > 0) {
    return urls[0];
  }
  return unique(
    distributions.flatMap((distribution) =>
      objectIris(store, distribution, DCAT_ACCESS_URL),
    ),
  )[0];
}

function mediaTypeOf(
  store: QuadStore,
  imageIri: string,
  description: string,
): "jpg" | "png" {
  const mediaTypes = unique(
    objectIris(store, imageIri, DCAT_DISTRIBUTION).flatMap((distribution) =>
      literalValues(store, distribution, DCAT_MEDIA_TYPE),
    ),
  );
  if (mediaTypes.length === 0) {
    throw new BcfProjectionError(`${description} has no media type.`);
  }
  const parsed = unique(
    mediaTypes.map((value) => parseMediaType(value, description)),
  );
  if (parsed.length > 1) {
    throw new BcfProjectionError(`${description} has conflicting media types.`);
  }
  return parsed[0] as "jpg" | "png";
}

export function readProjects(store: QuadStore): BcfProject[] {
  const projects: BcfProject[] = [];
  for (const resourceIri of instancesOf(store, BCF_PROJECT)) {
    const projectId = singleLiteralValue(
      store,
      resourceIri,
      DCTERMS_IDENTIFIER,
    );
    const name = selectLocalized(
      objectLiterals(store, resourceIri, DCTERMS_TITLE),
    );
    // A Project without an identifier or title cannot be addressed by the API.
    if (!projectId || name === undefined) continue;
    const referenceSpaceIri = singleIri(
      store,
      resourceIri,
      BCF_REFERENCE_SPACE,
    );
    projects.push({
      resourceIri,
      projectId,
      name,
      ...(referenceSpaceIri ? { referenceSpaceIri } : {}),
    });
  }
  // Matches `ORDER BY LCASE(STR(?name)) STR(?projectId)` in projects.sparql.
  return projects.sort(
    (left, right) =>
      left.name.toLowerCase().localeCompare(right.name.toLowerCase()) ||
      left.projectId.localeCompare(right.projectId),
  );
}

export function readTopics(store: QuadStore): BcfTopic[] {
  const topics: BcfTopic[] = [];
  // Built once for the whole store. Reifiers cannot be looked up by subject,
  // so resolving per Topic would rescan the store for every Topic.
  const assertionIndex = indexAssertionsByPredicate(
    store,
    TOPIC_MUTABLE_PREDICATES,
  );
  for (const resourceIri of instancesOf(store, BCF_TOPIC)) {
    const projectIri = singleIri(store, resourceIri, BCF_HAS_PROJECT);
    if (!projectIri) continue;
    const projectId = singleLiteralValue(store, projectIri, DCTERMS_IDENTIFIER);
    const guid = singleLiteralValue(store, resourceIri, DCTERMS_IDENTIFIER);
    // Title and description may exist in several languages; pick exactly one.
    const title = selectLocalized(
      objectLiterals(store, resourceIri, DCTERMS_TITLE),
    );
    const creationDate = singleLiteralValue(
      store,
      resourceIri,
      DCTERMS_CREATED,
    );
    const creatorIri = singleIri(store, resourceIri, DCTERMS_CREATOR);
    if (!projectId || !guid || title === undefined || !creationDate) continue;

    const indexTerm = singleLiteral(store, resourceIri, BCF_HAS_INDEX);
    const assigneeIri = singleIri(store, resourceIri, BCF_HAS_ASSIGNED_TO);

    const modification = resolveCommentModification(
      store,
      resourceIri,
      assertionIndex,
    );

    topics.push({
      resourceIri,
      projectId,
      guid,
      title,
      creationDate,
      creationAuthor: creatorIri ? agentLabel(store, creatorIri) : "",
      ...modification,
      // A reference link is an IRI in these datasets, not a literal.
      referenceLinks: unique(
        objectValues(store, resourceIri, BCF_HAS_REFERENCE_LINK),
      ).sort(),
      labels: unique(
        pathLocalizedValues(
          store,
          resourceIri,
          BCF_HAS_LABELS,
          SKOS_PREF_LABEL,
        ),
      ).sort(),
      ...(indexTerm
        ? { index: parseInteger(indexTerm, `Topic ${guid} index`) }
        : {}),
      ...optionalField(
        "topicType",
        pathLocalizedValues(
          store,
          resourceIri,
          BCF_HAS_TOPIC_TYPE,
          SKOS_PREF_LABEL,
        )[0],
      ),
      ...optionalField(
        "topicStatus",
        pathLocalizedValues(
          store,
          resourceIri,
          BCF_HAS_TOPIC_STATUS,
          SKOS_PREF_LABEL,
        )[0],
      ),
      ...optionalField(
        "priority",
        pathLocalizedValues(
          store,
          resourceIri,
          BCF_HAS_PRIORITY,
          SKOS_PREF_LABEL,
        )[0],
      ),
      ...optionalField(
        "stage",
        pathLocalizedValues(
          store,
          resourceIri,
          BCF_HAS_STAGE,
          SKOS_PREF_LABEL,
        )[0],
      ),
      ...optionalField(
        "assignedTo",
        assigneeIri ? agentLabel(store, assigneeIri) : undefined,
      ),
      ...optionalField(
        "description",
        selectLocalized(
          objectLiterals(store, resourceIri, DCTERMS_DESCRIPTION),
        ),
      ),
      ...optionalField(
        "dueDate",
        singleLiteralValue(store, resourceIri, BCF_HAS_DUE_DATE),
      ),
    });
  }
  // Matches `ORDER BY ?creationDate ?guid` in topics.sparql.
  return topics.sort(
    (left, right) =>
      left.creationDate.localeCompare(right.creationDate) ||
      left.guid.localeCompare(right.guid),
  );
}

function optionalField<K extends string, V>(
  key: K,
  value: V | undefined,
): Record<K, V> | Record<string, never> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, V>);
}

export function readComments(store: QuadStore): BcfComment[] {
  const comments: BcfComment[] = [];
  // Built once for the whole store. Reifiers cannot be looked up by subject,
  // so a per-Comment scan would be quadratic.
  const assertionIndex = indexCommentTextAssertions(store);
  for (const resourceIri of instancesOf(store, BCF_COMMENT)) {
    const projectIri = singleIri(store, resourceIri, BCF_HAS_PROJECT);
    const topicIri = singleIri(store, resourceIri, BCF_HAS_TOPIC);
    if (!projectIri || !topicIri) continue;
    const projectId = singleLiteralValue(store, projectIri, DCTERMS_IDENTIFIER);
    const topicGuid = singleLiteralValue(store, topicIri, DCTERMS_IDENTIFIER);
    const guid = singleLiteralValue(store, resourceIri, DCTERMS_IDENTIFIER);
    const date = singleLiteralValue(store, resourceIri, DCTERMS_CREATED);
    const creatorIri = singleIri(store, resourceIri, DCTERMS_CREATOR);
    const text = singleLiteralValue(store, resourceIri, BCF_HAS_COMMENT_TEXT);
    if (!projectId || !topicGuid || !guid || !date || text === undefined) {
      continue;
    }

    const viewpointIri = singleIri(store, resourceIri, BCF_HAS_VIEWPOINT);
    const viewpointGuid = viewpointIri
      ? singleLiteralValue(store, viewpointIri, DCTERMS_IDENTIFIER)
      : undefined;

    comments.push({
      resourceIri,
      projectId,
      topicGuid,
      guid,
      date,
      author: creatorIri ? agentLabel(store, creatorIri) : "",
      comment: text,
      ...optionalField("viewpointGuid", viewpointGuid),
      ...resolveCommentModification(store, resourceIri, assertionIndex),
    });
  }
  // Matches `ORDER BY ?date ?guid` in comments.sparql.
  return comments.sort(
    (left, right) =>
      left.date.localeCompare(right.date) ||
      left.guid.localeCompare(right.guid),
  );
}

function readCamera(
  store: QuadStore,
  viewpointIri: string,
  pose: ResolvedPose,
  projection: "perspective" | "orthogonal",
  cameraIri: string,
): BcfCamera {
  const description = `Viewpoint ${JSON.stringify(viewpointIri)} camera`;
  const aspectRatio = parsePositiveDouble(
    requireLiteral(
      store,
      cameraIri,
      BCF_HAS_ASPECT_RATIO,
      `${description} aspect ratio`,
    ),
    `${description} aspect ratio`,
  );
  const vectors = cameraFromWorldMatrix(pose.worldMatrix);

  const fieldOfViewTerm = singleLiteral(
    store,
    cameraIri,
    BCF_HAS_FIELD_OF_VIEW,
  );
  const viewToWorldScaleTerm = singleLiteral(
    store,
    cameraIri,
    BCF_HAS_VIEW_TO_WORLD_SCALE,
  );

  if (projection === "perspective") {
    if (viewToWorldScaleTerm) {
      throw new BcfProjectionError(
        `${description} declares conflicting projection parameters.`,
      );
    }
    if (!fieldOfViewTerm) {
      throw new BcfProjectionError(`${description} has no field of view.`);
    }
    const fieldOfView = parsePositiveDouble(
      fieldOfViewTerm,
      `${description} field of view`,
    );
    if (fieldOfView >= 180) {
      throw new BcfProjectionError(
        `${description} requires a field of view below 180 degrees.`,
      );
    }
    return { projection, ...vectors, fieldOfView, aspectRatio };
  }

  if (fieldOfViewTerm) {
    throw new BcfProjectionError(
      `${description} declares conflicting projection parameters.`,
    );
  }
  if (!viewToWorldScaleTerm) {
    throw new BcfProjectionError(`${description} has no view-to-world scale.`);
  }
  return {
    projection,
    ...vectors,
    viewToWorldScale: parsePositiveDouble(
      viewToWorldScaleTerm,
      `${description} view-to-world scale`,
    ),
    aspectRatio,
  };
}

function readRawGeometry(
  store: QuadStore,
  viewpointIri: string,
): RawViewpointGeometry {
  const description = `Viewpoint ${JSON.stringify(viewpointIri)}`;

  // Geometry is commonly authored with blank nodes, so every traversal here
  // must accept them.
  const lines = objectResources(store, viewpointIri, BCF_HAS_LINE).map(
    (line) => ({
      key: line.value,
      startPoint: parseCoordinates(
        requireResourceLiteral(
          store,
          line,
          BCF_HAS_START_POINT,
          `${description} line start`,
        ),
        `${description} line start`,
        BCF_POINT_3D,
      ),
      endPoint: parseCoordinates(
        requireResourceLiteral(
          store,
          line,
          BCF_HAS_END_POINT,
          `${description} line end`,
        ),
        `${description} line end`,
        BCF_POINT_3D,
      ),
    }),
  );

  const clippingPlanes = objectResources(
    store,
    viewpointIri,
    BCF_HAS_CLIPPING_PLANE,
  ).map((plane) => ({
    key: plane.value,
    location: parseCoordinates(
      requireResourceLiteral(
        store,
        plane,
        BCF_HAS_LOCATION,
        `${description} clipping location`,
      ),
      `${description} clipping location`,
      BCF_POINT_3D,
    ),
    direction: parseCoordinates(
      requireResourceLiteral(
        store,
        plane,
        BCF_HAS_DIRECTION,
        `${description} clipping direction`,
      ),
      `${description} clipping direction`,
      BCF_VECTOR_3D,
    ),
  }));

  const bitmaps = objectResources(store, viewpointIri, BCF_HAS_BITMAP).map(
    (bitmap) => {
      const imageIri = resourceIri(store, bitmap, BCF_HAS_BITMAP_IMAGE);
      if (!imageIri) {
        throw new BcfProjectionError(`${description} bitmap has no image.`);
      }
      const guid = resourceLiterals(store, bitmap, DCTERMS_IDENTIFIER)[0]
        ?.value;
      return {
        key: bitmap.value,
        bitmapType: mediaTypeOf(store, imageIri, `${description} bitmap`),
        location: parseCoordinates(
          requireResourceLiteral(
            store,
            bitmap,
            BCF_HAS_LOCATION,
            `${description} bitmap location`,
          ),
          `${description} bitmap location`,
          BCF_POINT_3D,
        ),
        normal: parseCoordinates(
          requireResourceLiteral(
            store,
            bitmap,
            BCF_HAS_NORMAL,
            `${description} bitmap normal`,
          ),
          `${description} bitmap normal`,
          BCF_VECTOR_3D,
        ),
        up: parseCoordinates(
          requireResourceLiteral(
            store,
            bitmap,
            BCF_HAS_UP_VECTOR,
            `${description} bitmap up`,
          ),
          `${description} bitmap up`,
          BCF_VECTOR_3D,
        ),
        height: parseDouble(
          requireResourceLiteral(
            store,
            bitmap,
            BCF_HAS_HEIGHT,
            `${description} bitmap height`,
          ),
          `${description} bitmap height`,
        ),
        ...optionalField("guid", guid),
      };
    },
  );

  return { lines, clippingPlanes, bitmaps };
}

export interface ViewpointReadResult {
  viewpoints: BcfViewpoint[];
  /** Viewpoints that exist but cannot be served. They must yield 502, not 404. */
  failed: Map<string, Error>;
  /**
   * What a frame-parametric export needs to re-project a Viewpoint's camera
   * and geometry, keyed by the Viewpoint's resource IRI. Absent for a
   * snapshot-only Viewpoint, which has no camera pose to reframe.
   */
  reframeSources: Map<string, BcfViewpointReframeSource>;
}

/**
 * Builds the flat BCF Viewpoints from the graph and the resolved poses.
 *
 * Geometry is only emitted when a context matrix exists. A Viewpoint with
 * coordinates but no resolved camera frame is a failure, not a Viewpoint with
 * missing geometry: serving raw local coordinates as if they were absolute
 * would be silently wrong.
 */
export function readViewpoints(
  store: QuadStore,
  poses: Map<string, ResolvedPose>,
  poseFailures: Map<string, Error>,
): ViewpointReadResult {
  const viewpoints: BcfViewpoint[] = [];
  const failed = new Map<string, Error>(poseFailures);
  const reframeSources = new Map<string, BcfViewpointReframeSource>();

  for (const resourceIri of instancesOf(store, BCF_VIEWPOINT)) {
    const topicIri = singleIri(store, resourceIri, BCF_HAS_TOPIC);
    const projectIri =
      singleIri(store, resourceIri, BCF_HAS_PROJECT) ??
      (topicIri ? singleIri(store, topicIri, BCF_HAS_PROJECT) : undefined);
    if (!projectIri || !topicIri) continue;
    const projectId = singleLiteralValue(store, projectIri, DCTERMS_IDENTIFIER);
    const topicGuid = singleLiteralValue(store, topicIri, DCTERMS_IDENTIFIER);
    const guid = singleLiteralValue(store, resourceIri, DCTERMS_IDENTIFIER);
    if (!projectId || !topicGuid || !guid) continue;
    if (failed.has(resourceIri)) continue;

    try {
      const camera = cameraOfViewpoint(store, resourceIri);
      const pose = poses.get(resourceIri);
      if (camera && !pose) {
        throw new BcfProjectionError(
          `Viewpoint ${JSON.stringify(guid)} has a camera without a resolved transformation.`,
        );
      }

      const raw = readRawGeometry(store, resourceIri);
      const hasGeometry =
        raw.lines.length + raw.clippingPlanes.length + raw.bitmaps.length > 0;
      if (hasGeometry && !pose) {
        throw new BcfProjectionError(
          `Viewpoint ${JSON.stringify(guid)} has visual coordinates without a resolved camera context.`,
        );
      }

      if (pose) {
        reframeSources.set(resourceIri, {
          worldMatrix: pose.worldMatrix,
          contextMatrix: pose.contextMatrix,
          raw,
        });
      }

      const geometry = pose
        ? projectViewpointGeometry(raw, pose.contextMatrix)
        : { lines: [], clippingPlanes: [], bitmaps: [] };

      const indexTerm = singleLiteral(store, resourceIri, BCF_HAS_INDEX);
      const snapshotIri = singleIri(store, resourceIri, BCF_HAS_SNAPSHOT);
      const snapshotUrl = snapshotIri
        ? downloadUrlOf(store, snapshotIri)
        : undefined;

      viewpoints.push({
        resourceIri,
        projectId,
        topicGuid,
        guid,
        lines: geometry.lines,
        clippingPlanes: geometry.clippingPlanes,
        bitmaps: geometry.bitmaps,
        ...(camera && pose
          ? {
              camera: readCamera(
                store,
                resourceIri,
                pose,
                camera.projection,
                camera.cameraIri,
              ),
            }
          : {}),
        ...(indexTerm
          ? { index: parseInteger(indexTerm, `Viewpoint ${guid} index`) }
          : {}),
        ...(snapshotIri
          ? {
              snapshotType: mediaTypeOf(
                store,
                snapshotIri,
                `Viewpoint ${guid} snapshot`,
              ),
              ...(snapshotUrl ? { snapshotUrl } : {}),
            }
          : {}),
      });
    } catch (error) {
      failed.set(
        resourceIri,
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }

  // Matches `ORDER BY ?index ?guid` in the viewpoint queries. SPARQL sorts
  // unbound values first, so a Viewpoint without an index precedes one with.
  viewpoints.sort((left, right) => {
    if (left.index !== right.index) {
      if (left.index === undefined) return -1;
      if (right.index === undefined) return 1;
      return left.index - right.index;
    }
    return left.guid.localeCompare(right.guid);
  });

  return { viewpoints, failed, reframeSources };
}

/**
 * Reads the project extension schemes.
 *
 * `snippetTypes` stays empty: bcfOWL models no snippet scheme, and the BCF
 * contract still requires the field.
 */
export function readExtensions(
  store: QuadStore,
  projectIri: string,
): BcfExtensions {
  // The schemes hang off an extension schema node, not off the Project.
  const schemaIris = objectIris(store, projectIri, BCF_HAS_EXTENSION_SCHEMA);

  const scheme = (predicate: string): string[] =>
    unique(
      schemaIris
        .flatMap((schemaIri) => objectIris(store, schemaIri, predicate))
        .flatMap((schemeIri) => conceptsInScheme(store, schemeIri)),
    ).sort();

  return {
    topicTypes: scheme(BCF_HAS_TYPE_SCHEME),
    topicStatuses: scheme(BCF_HAS_STATUS_SCHEME),
    topicLabels: scheme(BCF_HAS_LABEL_SCHEME),
    // bcfOWL models no snippet scheme, and the BCF contract still needs the key.
    snippetTypes: [],
    priorities: scheme(BCF_HAS_PRIORITY_SCHEME),
    users: unique(
      schemaIris
        .flatMap((schemaIri) => objectIris(store, schemaIri, BCF_HAS_USER))
        .map((userIri) => agentLabel(store, userIri)),
    ).sort(),
    stages: scheme(BCF_HAS_STAGE_SCHEME),
  };
}

/** One label per concept in a scheme, chosen by language. */
function conceptsInScheme(store: QuadStore, schemeIri: string): string[] {
  return store
    .getQuads(null, namedNode(SKOS_IN_SCHEME), namedNode(schemeIri), null)
    .filter((quad) => quad.subject.termType === "NamedNode")
    .flatMap((quad) => {
      const label = selectLocalized(
        objectLiterals(store, quad.subject.value, SKOS_PREF_LABEL),
      );
      return label === undefined ? [] : [label];
    });
}
