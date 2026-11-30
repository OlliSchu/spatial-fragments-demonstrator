import {
  BCF_COMMENT,
  BCF_HAS_ASSIGNED_TO,
  BCF_HAS_ASPECT_RATIO,
  BCF_HAS_COMMENT_TEXT,
  BCF_HAS_DUE_DATE,
  BCF_HAS_FIELD_OF_VIEW,
  BCF_HAS_LABELS,
  BCF_HAS_ORTHOGONAL_CAMERA,
  BCF_HAS_PERSPECTIVE_CAMERA,
  BCF_HAS_PRIORITY,
  BCF_HAS_PROJECT,
  BCF_HAS_REFERENCE_LINK,
  BCF_HAS_SNAPSHOT,
  BCF_HAS_STAGE,
  BCF_HAS_TOPIC,
  BCF_HAS_TOPIC_STATUS,
  BCF_HAS_TOPIC_TYPE,
  BCF_HAS_VIEWPOINT,
  BCF_HAS_VIEW_TO_WORLD_SCALE,
  BCF_TOPIC,
  BCF_VIEWPOINT,
  DCAT_ACCESS_URL,
  DCAT_DATASET,
  DCAT_DISTRIBUTION,
  DCAT_DISTRIBUTION_CLASS,
  DCAT_DOWNLOAD_URL,
  DCAT_MEDIA_TYPE,
  DCTERMS_CREATED,
  DCTERMS_CREATOR,
  DCTERMS_DESCRIPTION,
  DCTERMS_IDENTIFIER,
  DCTERMS_TITLE,
  GOM_COLUMN_MAJOR_ARRAY,
  GOM_HAS_TRANSFORMATION_MATRIX,
  RDF_TYPE,
  SOSA_OBSERVATION,
  SPOT_APPEARS_IN,
  SPOT_HAS_APPEARANCE,
  SPOT_POINT_SPACE,
  SPOT_REPRESENTS,
  XSD_DATE_TIME,
  XSD_DOUBLE,
  XSD_STRING,
} from "#shared/bcf-projection/index.js";
import {
  serializeDelta,
  serializeTerm,
  type CommandTerm,
  type CommandTriple,
} from "#shared/mutation-commands/index.js";
import { createHash } from "node:crypto";

import type { ProjectWriteContext } from "./writeContext.js";
import { poseMatrixLiteral, type CameraInput } from "./cameraPose.js";
import type { MintedResource } from "./mintIri.js";

/**
 * BCF request JSON to a SPARQL Update.
 *
 * The gateway generates provenance itself from a server-side policy,
 * so a create is `INSERT DATA { ... }` and nothing here marks a statement
 * reifiable — that decision now belongs to
 * `server/gateway/services/mutations/provenancePolicy.ts`. What stays here is BCF
 * semantics: label-to-SKOS resolution and the refusal of unsupported fields in
 * `rejectUnsupported`.
 *
 * Extension values arrive as labels and are resolved to the SKOS concept IRIs
 * the project permits. An unknown label fails here with a message naming the
 * value; SHACL would also refuse it, but only as a constraint violation.
 */

export class BcfRequestError extends Error {
  override readonly name = "BcfRequestError";
  constructor(
    message: string,
    readonly status = 422,
  ) {
    super(message);
  }
}

function iri(value: string): CommandTerm {
  return { kind: "iri", value };
}

function literal(value: string, datatype?: string): CommandTerm {
  return {
    kind: "literal",
    value,
    ...(datatype ? { datatype } : {}),
  };
}

export interface BcfUpdateTemplates {
  insertData: string;
  replaceValues: string;
  deleteValues: string;
}

/** Insert serialized RDF terms in one pass so literals can contain markers. */
function renderUpdate(
  template: string,
  terms: Partial<Record<"subject" | "predicate" | "triples", string>>,
): string {
  return template
    .trim()
    .replace(
      /@(subject|predicate|triples)@/gu,
      (_, name: keyof typeof terms) => {
        const value = terms[name];
        if (value === undefined)
          throw new Error(`Missing update parameter: ${name}`);
        return value;
      },
    );
}

function insertData(template: string, triples: CommandTriple[]): string {
  return renderUpdate(template, { triples: serializeDelta(triples) });
}

/** Replace all values of one predicate. An empty list clears the field. */
function replaceValues(
  templates: BcfUpdateTemplates,
  subject: string,
  predicate: string,
  triples: CommandTriple[],
): string {
  return renderUpdate(
    triples.length > 0 ? templates.replaceValues : templates.deleteValues,
    {
      subject: serializeTerm(iri(subject)),
      predicate: serializeTerm(iri(predicate)),
      triples: serializeDelta(triples),
    },
  );
}

function replaceSingleValued(
  templates: BcfUpdateTemplates,
  subject: string,
  predicate: string,
  newObject: CommandTerm | null,
): string {
  return replaceValues(
    templates,
    subject,
    predicate,
    newObject ? [{ subject, predicate, object: newObject }] : [],
  );
}

/** Result of turning one BCF request into the update this write path sends. */
export interface WriteRequest {
  /** The SPARQL Update text, sent as the request body. */
  updateSource: string;
  /** The intent label, sent as the X-Mutation-Label header. */
  label: string;
  /** Files the update references. Uploaded via POST /blobs before it is sent. */
  blobs?: Array<{ iri: string; mediaType: string; base64: string }>;
}

/**
 * Refuses a field the BCF schema defines but this write path does not store.
 *
 * Accepting it and answering 201 would be the worst of the options: the client
 * is told the value was stored, no error is ever raised, and the value is
 * simply gone on the next read. A client cannot detect that, and a round trip
 * through this service would silently drop data it was trusted with.
 *
 * So an unimplemented field is a 422 naming the field. That is a truthful
 * answer a client can act on, and it stops being one the day the field is
 * implemented and removed from the list.
 *
 * A field that is absent, `null`, or an empty array is not "supplied": clients
 * routinely echo a full resource back with the fields they do not use left
 * empty, and refusing those would make the endpoint unusable.
 */
function rejectUnsupported(
  request: object,
  unsupported: ReadonlyArray<readonly [string, string]>,
): void {
  for (const [field, reason] of unsupported) {
    if (!Object.prototype.hasOwnProperty.call(request, field)) continue;
    const value = (request as Record<string, unknown>)[field];
    if (value === null || value === undefined) continue;
    if (Array.isArray(value) && value.length === 0) continue;
    throw new BcfRequestError(
      `This server does not store "${field}" yet, and will not report a value it discarded. ${reason}`,
    );
  }
}

/**
 * Topic fields that a Topic must always have.
 *
 * The BCF API makes them optional, but BCF XML 3.0 does not: `TopicType` and
 * `TopicStatus` are required attributes with at least one character. A Topic
 * without one could not be exported as valid BCF XML.
 */
const REQUIRED_TOPIC_FIELDS = ["topic_type", "topic_status"] as const;

/** Topic fields BCF defines that the graph write path does not yet map. */
const UNSUPPORTED_TOPIC_FIELDS = [
  [
    "guid",
    "The server mints the Topic identifier; omit the field to let it do so.",
  ],
  ["index", "Topic ordering is not modelled in the graph."],
  ["bim_snippet", "Snippet upload is out of scope for this proof of concept."],
] as const;

/** The scheme of an IRI, then characters that SPARQL allows in `<…>`. */
const REFERENCE_LINK = /^[A-Za-z][A-Za-z0-9+.-]*:[^\s<>"{}|^`\\]+$/u;

/** The IRIs of `reference_links`. Each one becomes `bcfOWL:hasReferenceLink`. */
function referenceLinks(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new BcfRequestError("reference_links must be an array.", 400);
  }
  return [
    ...new Set(
      value.map((link) => {
        // The update writes the IRI as it is, so only a valid IRI goes in.
        // The prefix of a triple-term marker would be read as a triple term.
        if (
          typeof link !== "string" ||
          !REFERENCE_LINK.test(link) ||
          link.startsWith("urn:triple-term:")
        ) {
          throw new BcfRequestError(
            `The reference link ${JSON.stringify(link)} is not an absolute IRI.`,
            400,
          );
        }
        return link;
      }),
    ),
  ];
}

/** Comment fields BCF defines that the graph write path does not yet map. */
const UNSUPPORTED_COMMENT_FIELDS = [
  [
    "reply_to_comment_guid",
    "Comment threading is not modelled in the graph; post a top-level comment.",
  ],
] as const;

/** Viewpoint fields BCF defines that the graph write path does not yet map. */
const UNSUPPORTED_VIEWPOINT_FIELDS = [
  [
    "guid",
    "The server mints the Viewpoint identifier; omit the field to let it do so.",
  ],
  ["index", "Viewpoint ordering is not modelled in the graph."],
  ["components", "Component selection and visibility are not modelled."],
  ["lines", "Viewpoint markup is not modelled."],
  ["clipping_planes", "Clipping planes are not modelled."],
  ["bitmaps", "Bitmap upload is out of scope for this proof of concept."],
] as const;

/** The snapshot types BCF defines, and the media type each one means. */
const SNAPSHOT_MEDIA_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
};

export interface SnapshotRequest {
  snapshot_type?: unknown;
  snapshot_data?: unknown;
}

interface ParsedSnapshot {
  mediaType: string;
  base64: string;
  /** `<sha256><extension>`, the name the gateway stores the content under. */
  blobName: string;
}

/**
 * Reads the base64 image BCF carries inside `viewpoint_POST`.
 *
 * BCF 3.0 transports a snapshot in the JSON body rather than as a separate
 * upload, so this is the only place the bytes appear. They are hashed here
 * because the digest is the identifier: the update that follows references the
 * blob by content, and `POST /blobs` recomputes the same digest before it
 * accepts the upload.
 */
function parseSnapshot(value: unknown): ParsedSnapshot {
  const snapshot = value as SnapshotRequest;
  const type =
    typeof snapshot.snapshot_type === "string"
      ? snapshot.snapshot_type.toLowerCase()
      : undefined;
  const mediaType = type ? SNAPSHOT_MEDIA_TYPES[type] : undefined;
  if (!mediaType) {
    throw new BcfRequestError(
      `A snapshot needs a snapshot_type of ${Object.keys(SNAPSHOT_MEDIA_TYPES).join(" or ")}.`,
      400,
    );
  }
  if (
    typeof snapshot.snapshot_data !== "string" ||
    snapshot.snapshot_data.length === 0
  ) {
    throw new BcfRequestError("A snapshot needs base64 snapshot_data.", 400);
  }

  // BCF clients send a bare base64 payload, but a data URL is a common enough
  // mistake that naming it beats a digest mismatch from the gateway.
  if (snapshot.snapshot_data.startsWith("data:")) {
    throw new BcfRequestError(
      "snapshot_data must be bare base64, without a data URL prefix.",
      400,
    );
  }

  const bytes = Buffer.from(snapshot.snapshot_data, "base64");
  if (bytes.byteLength === 0) {
    throw new BcfRequestError("The snapshot_data decodes to no bytes.", 400);
  }

  const digest = createHash("sha256").update(bytes).digest("hex");
  return {
    mediaType,
    base64: snapshot.snapshot_data,
    blobName: `${digest}${type === "jpg" ? ".jpg" : ".png"}`,
  };
}

function resolveConcept(
  category: string,
  label: string,
  lookup: ReadonlyMap<string, string>,
): string {
  const conceptIri = lookup.get(label);
  if (!conceptIri) {
    const permitted = [...new Set(lookup.keys())].sort().join(", ");
    throw new BcfRequestError(
      `"${label}" is not a permitted ${category} for this project. Permitted: ${permitted || "none"}.`,
    );
  }
  return conceptIri;
}

export interface TopicRequest {
  title?: unknown;
  description?: unknown;
  topic_type?: unknown;
  topic_status?: unknown;
  priority?: unknown;
  stage?: unknown;
  labels?: unknown;
  assigned_to?: unknown;
  due_date?: unknown;
  /** IRIs. Each one becomes `bcfOWL:hasReferenceLink`. */
  reference_links?: unknown;
  /** BCF defines these; `rejectUnsupported` refuses them until they are mapped. */
  guid?: unknown;
  index?: unknown;
  bim_snippet?: unknown;
}

export function buildTopicCommand(input: {
  template: string;
  request: TopicRequest;
  minted: MintedResource;
  context: ProjectWriteContext;
  actorIri: string;
  now: Date;
}): WriteRequest {
  const { request, minted, context } = input;
  rejectUnsupported(request, UNSUPPORTED_TOPIC_FIELDS);
  if (typeof request.title !== "string" || request.title.trim() === "") {
    throw new BcfRequestError("A Topic needs a title.", 400);
  }
  for (const field of REQUIRED_TOPIC_FIELDS) {
    const value = request[field];
    if (typeof value !== "string" || value.trim() === "") {
      throw new BcfRequestError(
        `A Topic needs a ${field}. BCF XML requires it for every Topic.`,
        400,
      );
    }
  }

  const triples: CommandTriple[] = [
    { subject: minted.iri, predicate: RDF_TYPE, object: iri(BCF_TOPIC) },
    {
      subject: minted.iri,
      predicate: DCTERMS_IDENTIFIER,
      object: literal(minted.guid, XSD_STRING),
    },
    {
      subject: minted.iri,
      predicate: DCTERMS_TITLE,
      object: literal(request.title),
    },
    {
      subject: minted.iri,
      predicate: DCTERMS_CREATOR,
      object: iri(input.actorIri),
    },
    {
      subject: minted.iri,
      predicate: DCTERMS_CREATED,
      object: literal(isoSeconds(input.now), XSD_DATE_TIME),
    },
    {
      subject: minted.iri,
      predicate: BCF_HAS_PROJECT,
      object: iri(context.projectIri),
    },
  ];

  if (typeof request.description === "string" && request.description !== "") {
    triples.push({
      subject: minted.iri,
      predicate: DCTERMS_DESCRIPTION,
      object: literal(request.description),
    });
  }

  const single: Array<[unknown, string, ReadonlyMap<string, string>, string]> =
    [
      [
        request.topic_status,
        BCF_HAS_TOPIC_STATUS,
        context.statuses,
        "topic_status",
      ],
      [request.topic_type, BCF_HAS_TOPIC_TYPE, context.types, "topic_type"],
      [request.priority, BCF_HAS_PRIORITY, context.priorities, "priority"],
      [request.stage, BCF_HAS_STAGE, context.stages, "stage"],
    ];
  for (const [value, predicate, lookup, category] of single) {
    if (typeof value !== "string" || value === "") continue;
    triples.push({
      subject: minted.iri,
      predicate,
      object: iri(resolveConcept(category, value, lookup)),
    });
  }

  if (Array.isArray(request.labels)) {
    for (const label of request.labels) {
      if (typeof label !== "string" || label === "") continue;
      triples.push({
        subject: minted.iri,
        predicate: BCF_HAS_LABELS,
        object: iri(resolveConcept("topic_label", label, context.labels)),
      });
    }
  }

  if (typeof request.assigned_to === "string" && request.assigned_to !== "") {
    triples.push({
      subject: minted.iri,
      predicate: BCF_HAS_ASSIGNED_TO,
      object: iri(
        resolveConcept("assigned_to", request.assigned_to, context.users),
      ),
    });
  }

  if (typeof request.due_date === "string" && request.due_date !== "") {
    triples.push({
      subject: minted.iri,
      predicate: BCF_HAS_DUE_DATE,
      object: literal(request.due_date, XSD_DATE_TIME),
    });
  }

  // Any IRI: a reference link can name a resource outside the project.
  for (const link of referenceLinks(request.reference_links)) {
    triples.push({
      subject: minted.iri,
      predicate: BCF_HAS_REFERENCE_LINK,
      object: iri(link),
    });
  }

  return {
    updateSource: insertData(input.template, triples),
    label: `Topic "${request.title}" created`,
  };
}

/**
 * A Topic edit.
 *
 * Only the fields present in the request are touched: an absent key leaves a
 * field alone, and an explicit `null` or empty string clears it. Each named
 * field becomes one `DELETE {...} INSERT {...} WHERE {...}` block using the
 * replacement idiom of the write path; the gateway diffs the result against the
 * store, so rewriting a field to its current value produces no history.
 */
export function buildTopicUpdateCommand(input: {
  templates: BcfUpdateTemplates;
  request: TopicRequest;
  topicIri: string;
  context: ProjectWriteContext;
  now: Date;
}): WriteRequest {
  const { request, context, templates } = input;
  // `topic_PUT` has no `guid`: the identifier is in the path, so a body field
  // could only contradict it. The rest of the list is the same as on create.
  rejectUnsupported(
    request,
    UNSUPPORTED_TOPIC_FIELDS.filter(([field]) => field !== "guid"),
  );

  const has = (key: keyof TopicRequest): boolean =>
    Object.prototype.hasOwnProperty.call(request, key);

  const blocks: string[] = [];

  if (has("title")) {
    if (typeof request.title !== "string" || request.title.trim() === "") {
      throw new BcfRequestError("A Topic needs a title.", 400);
    }
    blocks.push(
      replaceSingleValued(
        templates,
        input.topicIri,
        DCTERMS_TITLE,
        literal(request.title),
      ),
    );
  }

  if (has("description")) {
    blocks.push(
      replaceSingleValued(
        templates,
        input.topicIri,
        DCTERMS_DESCRIPTION,
        typeof request.description === "string" && request.description !== ""
          ? literal(request.description)
          : null,
      ),
    );
  }

  const single: Array<
    [keyof TopicRequest, string, ReadonlyMap<string, string>, string]
  > = [
    ["topic_status", BCF_HAS_TOPIC_STATUS, context.statuses, "topic_status"],
    ["topic_type", BCF_HAS_TOPIC_TYPE, context.types, "topic_type"],
    ["priority", BCF_HAS_PRIORITY, context.priorities, "priority"],
    ["stage", BCF_HAS_STAGE, context.stages, "stage"],
  ];
  for (const [key, predicate, lookup, category] of single) {
    if (!has(key)) continue;
    const value = request[key];
    if (
      (REQUIRED_TOPIC_FIELDS as readonly string[]).includes(key) &&
      (typeof value !== "string" || value.trim() === "")
    ) {
      throw new BcfRequestError(
        `A Topic cannot lose its ${key}. BCF XML requires it for every Topic.`,
        400,
      );
    }
    // An explicit null or empty string clears the field.
    const object =
      typeof value === "string" && value !== ""
        ? iri(resolveConcept(category, value, lookup))
        : null;
    blocks.push(
      replaceSingleValued(templates, input.topicIri, predicate, object),
    );
  }

  if (has("labels")) {
    // hasLabels is set-valued: clear every current label, then assert the
    // requested set. The gateway's provenance policy invalidates removed
    // members and creates plain assertions for added ones — no revision
    // chain, because no member of the new set revises any member of the old.
    const requested = Array.isArray(request.labels) ? request.labels : [];
    const triples: CommandTriple[] = requested
      .filter(
        (label): label is string => typeof label === "string" && label !== "",
      )
      .map((label) => ({
        subject: input.topicIri,
        predicate: BCF_HAS_LABELS,
        object: iri(resolveConcept("topic_label", label, context.labels)),
      }));
    blocks.push(
      replaceValues(templates, input.topicIri, BCF_HAS_LABELS, triples),
    );
  }

  if (has("reference_links")) {
    // Set-valued, as the labels: the policy invalidates each removed link
    // and reifies each added one.
    const triples: CommandTriple[] = referenceLinks(
      request.reference_links,
    ).map((link) => ({
      subject: input.topicIri,
      predicate: BCF_HAS_REFERENCE_LINK,
      object: iri(link),
    }));
    blocks.push(
      replaceValues(templates, input.topicIri, BCF_HAS_REFERENCE_LINK, triples),
    );
  }

  if (has("assigned_to")) {
    const object =
      typeof request.assigned_to === "string" && request.assigned_to !== ""
        ? iri(resolveConcept("assigned_to", request.assigned_to, context.users))
        : null;
    blocks.push(
      replaceSingleValued(
        templates,
        input.topicIri,
        BCF_HAS_ASSIGNED_TO,
        object,
      ),
    );
  }

  if (has("due_date")) {
    const object =
      typeof request.due_date === "string" && request.due_date !== ""
        ? literal(request.due_date, XSD_DATE_TIME)
        : null;
    blocks.push(
      replaceSingleValued(templates, input.topicIri, BCF_HAS_DUE_DATE, object),
    );
  }

  if (blocks.length === 0) {
    throw new BcfRequestError("The update names no Topic fields.", 400);
  }

  return {
    updateSource: blocks.join("\n;\n"),
    label: "Topic updated",
  };
}

export interface CommentRequest {
  comment?: unknown;
  viewpoint_guid?: unknown;
  /** BCF defines this; `rejectUnsupported` refuses it until it is mapped. */
  reply_to_comment_guid?: unknown;
}

export function buildCommentCommand(input: {
  template: string;
  request: CommentRequest;
  minted: MintedResource;
  context: ProjectWriteContext;
  topicIri: string;
  viewpointIri?: string;
  actorIri: string;
  now: Date;
}): WriteRequest {
  const { request, minted, context } = input;
  rejectUnsupported(request, UNSUPPORTED_COMMENT_FIELDS);
  if (typeof request.comment !== "string" || request.comment.trim() === "") {
    throw new BcfRequestError("A Comment needs text.", 400);
  }

  const triples: CommandTriple[] = [
    { subject: minted.iri, predicate: RDF_TYPE, object: iri(BCF_COMMENT) },
    {
      subject: minted.iri,
      predicate: DCTERMS_IDENTIFIER,
      object: literal(minted.guid, XSD_STRING),
    },
    {
      subject: minted.iri,
      predicate: BCF_HAS_COMMENT_TEXT,
      object: literal(request.comment, XSD_STRING),
    },
    {
      subject: minted.iri,
      predicate: DCTERMS_CREATOR,
      object: iri(input.actorIri),
    },
    {
      subject: minted.iri,
      predicate: DCTERMS_CREATED,
      object: literal(isoSeconds(input.now), XSD_DATE_TIME),
    },
    {
      subject: minted.iri,
      predicate: BCF_HAS_TOPIC,
      object: iri(input.topicIri),
    },
    {
      subject: minted.iri,
      predicate: BCF_HAS_PROJECT,
      object: iri(context.projectIri),
    },
  ];

  if (input.viewpointIri) {
    triples.push({
      subject: minted.iri,
      predicate: BCF_HAS_VIEWPOINT,
      object: iri(input.viewpointIri),
    });
  }

  return {
    updateSource: insertData(input.template, triples),
    label: "Comment created",
  };
}

export interface ViewpointRequest {
  perspective_camera?: unknown;
  orthogonal_camera?: unknown;
  /** BCF defines these; `rejectUnsupported` refuses them until they are mapped. */
  guid?: unknown;
  index?: unknown;
  components?: unknown;
  lines?: unknown;
  clipping_planes?: unknown;
  bitmaps?: unknown;
  snapshot?: unknown;
}

/**
 * A Viewpoint create, including the parts that are not BCF.
 *
 * The camera is a `sosa:Observation` and its location is a separate
 * `spot:PointSpace` joined by `spot:represents`. That split is what lets a
 * picture be located in the building without depending on BCF, and it is why
 * one BCF Viewpoint produces three subjects here.
 *
 * The pose is written against the Project reference Asset Space, matching the
 * frame BCF camera coordinates are defined in.
 *
 * A snapshot's bytes are uploaded to `POST /blobs` ahead of this update —
 * SPARQL Update cannot carry bytes. `blobs` on the returned
 * `WriteRequest` names what the caller must upload before sending
 * `updateSource`; the update itself only ever references the resulting IRI.
 */
export function buildViewpointCommand(input: {
  template: string;
  request: ViewpointRequest;
  minted: MintedResource;
  cameraIri: string;
  poseIri: string;
  appearanceIri: string;
  snapshotIri: string;
  snapshotDistributionIri: string;
  referenceSpaceIri: string;
  /** Base IRI the gateway serves blobs under, used to name a snapshot. */
  baseIri: string;
  context: ProjectWriteContext;
  topicIri: string;
  now: Date;
}): WriteRequest {
  const { request, minted, context } = input;
  rejectUnsupported(request, UNSUPPORTED_VIEWPOINT_FIELDS);
  const perspective = request.perspective_camera as CameraInput | undefined;
  const orthogonal = request.orthogonal_camera as CameraInput | undefined;

  if (perspective && orthogonal) {
    throw new BcfRequestError(
      "A Viewpoint cannot carry both a perspective and an orthogonal camera.",
      400,
    );
  }
  const camera = perspective ?? orthogonal;
  if (!camera) {
    throw new BcfRequestError("A Viewpoint needs a camera.", 400);
  }

  const triples: CommandTriple[] = [
    { subject: minted.iri, predicate: RDF_TYPE, object: iri(BCF_VIEWPOINT) },
    {
      subject: minted.iri,
      predicate: DCTERMS_IDENTIFIER,
      object: literal(minted.guid, XSD_STRING),
    },
    {
      subject: minted.iri,
      predicate: BCF_HAS_TOPIC,
      object: iri(input.topicIri),
    },
    {
      subject: minted.iri,
      predicate: BCF_HAS_PROJECT,
      object: iri(context.projectIri),
    },
    {
      subject: minted.iri,
      predicate: perspective
        ? BCF_HAS_PERSPECTIVE_CAMERA
        : BCF_HAS_ORTHOGONAL_CAMERA,
      object: iri(input.cameraIri),
    },

    // The camera observation.
    {
      subject: input.cameraIri,
      predicate: RDF_TYPE,
      object: iri(SOSA_OBSERVATION),
    },
    {
      subject: input.cameraIri,
      predicate: BCF_HAS_ASPECT_RATIO,
      object: literal(
        numberLiteral(camera.aspect_ratio, "aspect_ratio"),
        XSD_DOUBLE,
      ),
    },

    // The pose that locates the camera in the building.
    {
      subject: input.poseIri,
      predicate: RDF_TYPE,
      object: iri(SPOT_POINT_SPACE),
    },
    {
      subject: input.poseIri,
      predicate: SPOT_REPRESENTS,
      object: iri(input.cameraIri),
    },
    {
      subject: input.poseIri,
      predicate: SPOT_HAS_APPEARANCE,
      object: iri(input.appearanceIri),
    },
    // Hardcodes the pose's camera coordinates as being in the project's
    // reference space. The BCF XML export can now serve a Viewpoint reframed
    // into a different space (the frame parameter of the BCF XML export), but this write
    // path has no equivalent: it always writes as if the incoming
    // camera_view_point were already expressed in referenceSpaceIri. A client
    // that captured a viewpoint against a reframed export and posted those
    // coordinates back here would silently corrupt the pose. Out of scope
    // today (the export is BCF XML only, with no API integration), but if a
    // write path ever accepts a frame, it must appear here too.
    {
      subject: input.appearanceIri,
      predicate: SPOT_APPEARS_IN,
      object: iri(input.referenceSpaceIri),
    },
    {
      subject: input.appearanceIri,
      predicate: GOM_HAS_TRANSFORMATION_MATRIX,
      object: literal(poseMatrixLiteral(camera), GOM_COLUMN_MAJOR_ARRAY),
    },
  ];

  if (perspective) {
    triples.push({
      subject: input.cameraIri,
      predicate: BCF_HAS_FIELD_OF_VIEW,
      object: literal(
        numberLiteral(perspective.field_of_view, "field_of_view"),
        XSD_DOUBLE,
      ),
    });
  } else {
    triples.push({
      subject: input.cameraIri,
      predicate: BCF_HAS_VIEW_TO_WORLD_SCALE,
      object: literal(
        numberLiteral(orthogonal!.view_to_world_scale, "view_to_world_scale"),
        XSD_DOUBLE,
      ),
    });
  }

  // The snapshot is a `dcat:Dataset` with one `dcat:Distribution`, the same
  // shape the authored plans use and the shape `bcfOWL:hasSnapshot` ranges to.
  // The projection already reads it, so `snapshot_type` appears in the BCF
  // response without a second encoding of the same fact.
  const blobs: WriteRequest["blobs"] = [];
  if (request.snapshot !== undefined && request.snapshot !== null) {
    const snapshot = parseSnapshot(request.snapshot);
    const blobUrl = new URL(
      `blobs/${snapshot.blobName}`,
      input.baseIri.endsWith("/") ? input.baseIri : `${input.baseIri}/`,
    ).href;

    triples.push(
      {
        subject: minted.iri,
        predicate: BCF_HAS_SNAPSHOT,
        object: iri(input.snapshotIri),
      },
      {
        subject: input.snapshotIri,
        predicate: RDF_TYPE,
        object: iri(DCAT_DATASET),
      },
      {
        subject: input.snapshotIri,
        predicate: DCAT_DISTRIBUTION,
        object: iri(input.snapshotDistributionIri),
      },
      {
        subject: input.snapshotDistributionIri,
        predicate: RDF_TYPE,
        object: iri(DCAT_DISTRIBUTION_CLASS),
      },
      // `downloadURL` names the bytes and `accessURL` the identifier to
      // negotiate at. Here they are the same URL, because the gateway serves
      // both from it.
      {
        subject: input.snapshotDistributionIri,
        predicate: DCAT_DOWNLOAD_URL,
        object: iri(blobUrl),
      },
      {
        subject: input.snapshotDistributionIri,
        predicate: DCAT_ACCESS_URL,
        object: iri(blobUrl),
      },
      {
        subject: input.snapshotDistributionIri,
        predicate: DCAT_MEDIA_TYPE,
        object: literal(snapshot.mediaType, XSD_STRING),
      },
      // The pose cites the same distribution the Viewpoint's snapshot Dataset
      // does.
      //
      // `bcfOWL:hasSnapshot` reaches the image from the Viewpoint, which is
      // what the BCF API needs, but nothing reached it from the PointSpace that
      // marks where the camera stood. A reader looking at the pose — the
      // viewer's Inspector among them — asks an entity for its own
      // `dcat:distribution`, so a captured Viewpoint showed no picture while a
      // Blender-authored one did. This is the statement that made the
      // difference: `spot:PointSpace` carrying `dcat:distribution` is exactly
      // how `pointspace-picture-N` is authored.
      //
      // The same distribution, not a copy: one set of bytes, named once, cited
      // by both the Dataset that documents the capture and the space that
      // locates it.
      {
        subject: input.poseIri,
        predicate: DCAT_DISTRIBUTION,
        object: iri(input.snapshotDistributionIri),
      },
    );

    // No checksum triple: the identifier is the SHA-256 of the content, so a
    // separate checksum could only ever restate it or contradict it.
    blobs.push({
      iri: blobUrl,
      mediaType: snapshot.mediaType,
      base64: snapshot.base64,
    });
  }

  return {
    updateSource: insertData(input.template, triples),
    label: "Viewpoint created",
    ...(blobs.length > 0 ? { blobs } : {}),
  };
}

function numberLiteral(value: unknown, field: string): string {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new BcfRequestError(`The camera needs a numeric ${field}.`, 400);
  }
  // xsd:double needs a decimal point, or the literal is not lexically valid.
  return Number.isInteger(value) ? `${value}.0` : `${value}`;
}

/**
 * Seconds precision, matching what Oxigraph keeps for `xsd:dateTime`. Writing
 * milliseconds would make a stored timestamp differ from the one written.
 */
function isoSeconds(now: Date): string {
  return `${now.toISOString().slice(0, 19)}Z`;
}
