import type {
  BcfCommentResponse,
  BcfExtensionsResponse,
  BcfPoint,
  BcfProjectResponse,
  BcfTopicResponse,
  BcfViewpointResponse,
} from "./responseTypes.js";
import {
  element,
  serializeDocument,
  textElement,
  type XmlElement,
} from "./xml.js";

/** The BCF version this writer emits. */
export const BCF_VERSION = "3.0";

/**
 * Writes a coordinate triple.
 *
 * The BCF schema separates a point (`CameraViewPoint`, `Location`, `StartPoint`)
 * from a direction (`CameraDirection`, `CameraUpVector`, `Normal`). Both
 * serialize as X, Y, and Z, so a swapped pair produces a file that opens and
 * aims at the wrong place. The caller names the element; this function only
 * writes the numbers.
 *
 * `X`, `Y`, and `Z` are required, so a zero is written, never omitted. That is
 * why this does not go through `textElement`.
 */
function coordinateElement(name: string, point: BcfPoint): XmlElement {
  return element(name, undefined, [
    { name: "X", text: String(point.x) },
    { name: "Y", text: String(point.y) },
    { name: "Z", text: String(point.z) },
  ]);
}

export function versionDocument(): string {
  return serializeDocument({
    name: "Version",
    attributes: { VersionId: BCF_VERSION },
  });
}

export function projectDocument(project: BcfProjectResponse): string {
  return serializeDocument(
    element("ProjectInfo", undefined, [
      element("Project", { ProjectId: project.project_id }, [
        textElement("Name", project.name),
      ]),
    ]),
  );
}

/**
 * `extensions.xml`.
 *
 * An extension list the project does not use is left out entirely. The schema
 * makes every group optional, and an empty `<Priorities/>` would state that the
 * project defines no priority, which is a different claim from not saying.
 */
export function extensionsDocument(extensions: BcfExtensionsResponse): string {
  const group = (
    name: string,
    itemName: string,
    values: readonly string[],
  ): XmlElement | undefined => {
    if (values.length === 0) return undefined;
    return element(
      name,
      undefined,
      values.map((value) => ({ name: itemName, text: value })),
    );
  };

  return serializeDocument(
    element("Extensions", undefined, [
      group("TopicTypes", "TopicType", extensions.topic_type),
      group("TopicStatuses", "TopicStatus", extensions.topic_status),
      group("Priorities", "Priority", extensions.priority),
      group("TopicLabels", "TopicLabel", extensions.topic_label),
      group("Users", "User", extensions.users),
      group("SnippetTypes", "SnippetType", extensions.snippet_type),
      group("Stages", "Stage", extensions.stage),
    ]),
  );
}

/** How a Viewpoint appears inside `markup.bcf`, next to its files. */
export interface MarkupViewpoint {
  viewpoint: BcfViewpointResponse;
  /** File name of the `.bcfv`, relative to the topic directory. */
  viewpointFile: string;
  /** File name of the snapshot, when one is embedded. */
  snapshotFile?: string;
}

function commentElement(comment: BcfCommentResponse): XmlElement {
  return element("Comment", { Guid: comment.guid }, [
    textElement("Date", comment.date),
    textElement("Author", comment.author),
    textElement("Comment", comment.comment),
    comment.viewpoint_guid
      ? element("Viewpoint", { Guid: comment.viewpoint_guid }, [])
      : undefined,
    textElement("ModifiedDate", comment.modified_date),
    textElement("ModifiedAuthor", comment.modified_author),
  ]);
}

/**
 * `markup.bcf`.
 *
 * `TopicType` and `TopicStatus` are required attributes in the schema, with at
 * least one character. The write path of the BCF service refuses a Topic
 * without them. A Topic from authored data without one is written with an
 * empty attribute, and the schema refuses this Topic: the export does not
 * invent a value.
 */
export function markupDocument(
  topic: BcfTopicResponse,
  comments: readonly BcfCommentResponse[],
  viewpoints: readonly MarkupViewpoint[],
): string {
  return serializeDocument(
    element("Markup", undefined, [
      element(
        "Topic",
        {
          Guid: topic.guid,
          ServerAssignedId: topic.server_assigned_id,
          TopicType: topic.topic_type ?? "",
          TopicStatus: topic.topic_status ?? "",
        },
        [
          topic.reference_links.length > 0
            ? element(
                "ReferenceLinks",
                undefined,
                topic.reference_links.map((link) => ({
                  name: "ReferenceLink",
                  text: link,
                })),
              )
            : undefined,
          textElement("Title", topic.title),
          textElement("Priority", topic.priority),
          textElement("Index", topic.index),
          topic.labels.length > 0
            ? element(
                "Labels",
                undefined,
                topic.labels.map((label) => ({ name: "Label", text: label })),
              )
            : undefined,
          textElement("CreationDate", topic.creation_date),
          textElement("CreationAuthor", topic.creation_author),
          textElement("ModifiedDate", topic.modified_date),
          textElement("ModifiedAuthor", topic.modified_author),
          textElement("DueDate", topic.due_date),
          textElement("AssignedTo", topic.assigned_to),
          textElement("Stage", topic.stage),
          textElement("Description", topic.description),
          comments.length > 0
            ? element("Comments", undefined, comments.map(commentElement))
            : undefined,
          viewpoints.length > 0
            ? element(
                "Viewpoints",
                undefined,
                viewpoints.map((entry) =>
                  element("ViewPoint", { Guid: entry.viewpoint.guid }, [
                    textElement("Viewpoint", entry.viewpointFile),
                    textElement("Snapshot", entry.snapshotFile),
                    textElement("Index", entry.viewpoint.index),
                  ]),
                ),
              )
            : undefined,
        ],
      ),
    ]),
  );
}

/**
 * A `.bcfv` visualization info document.
 *
 * Components, coloring, and visibility are not written. They are unmodelled in
 * the projection, and the service answers 501 for them by design. Writing an
 * empty `<Components/>` would claim the Topic selects nothing.
 */
export function viewpointDocument(viewpoint: BcfViewpointResponse): string {
  const perspective = viewpoint.perspective_camera;
  const orthogonal = viewpoint.orthogonal_camera;

  return serializeDocument(
    element("VisualizationInfo", { Guid: viewpoint.guid }, [
      orthogonal
        ? element("OrthogonalCamera", undefined, [
            coordinateElement("CameraViewPoint", orthogonal.camera_view_point),
            coordinateElement("CameraDirection", orthogonal.camera_direction),
            coordinateElement("CameraUpVector", orthogonal.camera_up_vector),
            { name: "ViewToWorldScale", text: orthogonal.view_to_world_scale },
            { name: "AspectRatio", text: orthogonal.aspect_ratio },
          ])
        : undefined,
      perspective
        ? element("PerspectiveCamera", undefined, [
            coordinateElement("CameraViewPoint", perspective.camera_view_point),
            coordinateElement("CameraDirection", perspective.camera_direction),
            coordinateElement("CameraUpVector", perspective.camera_up_vector),
            { name: "FieldOfView", text: perspective.field_of_view },
            { name: "AspectRatio", text: perspective.aspect_ratio },
          ])
        : undefined,
      viewpoint.lines && viewpoint.lines.length > 0
        ? element(
            "Lines",
            undefined,
            viewpoint.lines.map((line) =>
              element("Line", undefined, [
                coordinateElement("StartPoint", line.start_point),
                coordinateElement("EndPoint", line.end_point),
              ]),
            ),
          )
        : undefined,
      viewpoint.clipping_planes && viewpoint.clipping_planes.length > 0
        ? element(
            "ClippingPlanes",
            undefined,
            viewpoint.clipping_planes.map((plane) =>
              element("ClippingPlane", undefined, [
                coordinateElement("Location", plane.location),
                coordinateElement("Direction", plane.direction),
              ]),
            ),
          )
        : undefined,
    ]),
  );
}
