import {
  extensionsDocument,
  markupDocument,
  projectDocument,
  versionDocument,
  viewpointDocument,
  type MarkupViewpoint,
} from "./documents.js";
import type {
  BcfCommentResponse,
  BcfExtensionsResponse,
  BcfProjectResponse,
  BcfTopicResponse,
  BcfViewpointResponse,
} from "./responseTypes.js";

/** One file inside the container. A directory entry carries no bytes. */
export interface BcfZipEntry {
  path: string;
  bytes: Uint8Array;
}

/** A Viewpoint together with the snapshot bytes to embed, when there are any. */
export interface BcfExportViewpoint {
  viewpoint: BcfViewpointResponse;
  /**
   * The image bytes. The caller fetches them; a snapshot that cannot be read is
   * left out, and the export still succeeds without it.
   */
  snapshot?: { mediaSuffix: "png" | "jpg"; bytes: Uint8Array };
}

export interface BcfExportTopic {
  topic: BcfTopicResponse;
  comments: readonly BcfCommentResponse[];
  viewpoints: readonly BcfExportViewpoint[];
}

export interface BcfExportInput {
  project: BcfProjectResponse;
  extensions?: BcfExtensionsResponse;
  topics: readonly BcfExportTopic[];
}

const encoder = new TextEncoder();

function xmlEntry(path: string, document: string): BcfZipEntry {
  return { path, bytes: encoder.encode(document) };
}

/**
 * Builds the ordered entries of a `.bcfzip`.
 *
 * The layout matches what the `bcf` Python library writes, because that is the
 * reader real BCF tools behave like:
 *
 * ```text
 * bcf.version
 * project.bcfp
 * extensions.xml
 * <topic-guid>/
 * <topic-guid>/markup.bcf
 * <topic-guid>/<viewpoint-guid>.bcfv
 * <topic-guid>/<viewpoint-guid>.png
 * ```
 *
 * The result is a list rather than an archive so the format stays testable
 * without unzipping. `toBcfZip` turns it into bytes.
 */
export function buildBcfEntries(input: BcfExportInput): BcfZipEntry[] {
  const entries: BcfZipEntry[] = [
    xmlEntry("bcf.version", versionDocument()),
    xmlEntry("project.bcfp", projectDocument(input.project)),
  ];

  if (input.extensions) {
    entries.push(
      xmlEntry("extensions.xml", extensionsDocument(input.extensions)),
    );
  }

  for (const entry of input.topics) {
    const directory = `${entry.topic.guid}/`;
    // An explicit directory entry, as the Python writer produces. Some readers
    // list the archive rather than resolve each path, and miss a topic whose
    // directory is only implied by its files.
    entries.push({ path: directory, bytes: new Uint8Array(0) });

    const markupViewpoints: MarkupViewpoint[] = [];
    const viewpointEntries: BcfZipEntry[] = [];

    for (const item of entry.viewpoints) {
      const viewpointFile = `${item.viewpoint.guid}.bcfv`;
      viewpointEntries.push(
        xmlEntry(
          `${directory}${viewpointFile}`,
          viewpointDocument(item.viewpoint),
        ),
      );
      const snapshotFile = item.snapshot
        ? `${item.viewpoint.guid}.${item.snapshot.mediaSuffix}`
        : undefined;
      if (item.snapshot && snapshotFile) {
        viewpointEntries.push({
          path: `${directory}${snapshotFile}`,
          bytes: item.snapshot.bytes,
        });
      }
      markupViewpoints.push({
        viewpoint: item.viewpoint,
        viewpointFile,
        ...(snapshotFile ? { snapshotFile } : {}),
      });
    }

    entries.push(
      xmlEntry(
        `${directory}markup.bcf`,
        markupDocument(entry.topic, entry.comments, markupViewpoints),
      ),
      ...viewpointEntries,
    );
  }

  return entries;
}
