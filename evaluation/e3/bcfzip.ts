import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { unzipSync } from "fflate";
import { validateXML } from "xmllint-wasm";

/**
 * The check of a `.bcfzip` file.
 *
 * Two kinds of check:
 *
 * - **Schema.** Each XML entry is validated against the BCF 3.0 schema of its
 *   kind, from `contracts/bcf-xml`.
 * - **References.** The schemas cannot see across files. The check makes sure
 *   that the archive has `bcf.version`, that each Topic folder has a
 *   `markup.bcf` whose Topic GUID is the folder name, that each Viewpoint and
 *   each snapshot that a markup names is in the folder, and that each Comment
 *   names a Viewpoint of its Topic.
 */

export const SCHEMA_DIR = fileURLToPath(
  new URL("../../contracts/bcf-xml/", import.meta.url),
);

const SCHEMA_FILES = [
  "shared-types.xsd",
  "version.xsd",
  "project.xsd",
  "extensions.xsd",
  "documents.xsd",
  "markup.xsd",
  "visinfo.xsd",
] as const;

/** The schema of an archive entry, or undefined for an entry without one. */
export function schemaFor(entry: string): string | undefined {
  const name = entry.split("/").pop() ?? "";
  if (name === "bcf.version") return "version.xsd";
  if (name === "project.bcfp") return "project.xsd";
  if (name === "extensions.xml") return "extensions.xsd";
  if (name === "documents.xml") return "documents.xsd";
  if (name === "markup.bcf") return "markup.xsd";
  if (name.endsWith(".bcfv")) return "visinfo.xsd";
  return undefined;
}

export interface EntryResult {
  entry: string;
  schema: string;
  valid: boolean;
  errors: string[];
}

export interface TopicSummary {
  guid: string;
  title: string;
  viewpoints: number;
  snapshots: number;
}

export interface BcfZipCheck {
  valid: boolean;
  entries: EntryResult[];
  /** The problems that the schemas cannot find, one sentence each. */
  references: string[];
  topics: TopicSummary[];
}

export async function loadSchemas(
  schemaDir = SCHEMA_DIR,
): Promise<Map<string, string>> {
  const schemas = new Map<string, string>();
  for (const name of SCHEMA_FILES) {
    schemas.set(name, await readFile(path.join(schemaDir, name), "utf8"));
  }
  return schemas;
}

async function validateEntry(
  entry: string,
  contents: Uint8Array,
  schema: string,
  schemas: ReadonlyMap<string, string>,
): Promise<EntryResult> {
  const result = await validateXML({
    xml: [{ fileName: "entry.xml", contents }],
    schema: [{ fileName: schema, contents: schemas.get(schema)! }],
    preload: [
      {
        fileName: "shared-types.xsd",
        contents: schemas.get("shared-types.xsd")!,
      },
    ],
  });
  return {
    entry,
    schema,
    valid: result.valid,
    errors: result.errors.map((error) => error.message.trim()),
  };
}

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const attribute = (source: string, element: string, name: string) =>
  new RegExp(`<${element}\\b[^>]*\\b${name}="([^"]*)"`, "u").exec(source)?.[1];

/** The references between the files of the archive. */
function checkReferences(files: Record<string, Uint8Array>): {
  problems: string[];
  topics: TopicSummary[];
} {
  const problems: string[] = [];
  const topics: TopicSummary[] = [];
  const entries = Object.keys(files);
  if (!entries.includes("bcf.version")) {
    problems.push("The archive has no bcf.version.");
  }
  const folders = new Set(
    entries
      .filter((entry) => entry.includes("/"))
      .map((entry) => entry.split("/")[0]!),
  );
  for (const folder of [...folders].sort()) {
    const markupBytes = files[`${folder}/markup.bcf`];
    if (!markupBytes) {
      problems.push(`The folder ${folder} has no markup.bcf.`);
      continue;
    }
    const markup = text(markupBytes);
    const guid = attribute(markup, "Topic", "Guid");
    if (guid !== folder) {
      problems.push(
        `The Topic in ${folder}/markup.bcf has the GUID ${guid ?? "(none)"}, not the name of its folder.`,
      );
    }
    const title = /<Title>([^<]*)<\/Title>/u.exec(markup)?.[1] ?? "";
    const viewpointGuids = new Set<string>();
    let snapshots = 0;
    for (const match of markup.matchAll(
      /<ViewPoint\b[^>]*\bGuid="([^"]*)"[^>]*>([\s\S]*?)<\/ViewPoint>/gu,
    )) {
      viewpointGuids.add(match[1]!);
      const viewpointFile = /<Viewpoint>([^<]*)<\/Viewpoint>/u.exec(
        match[2]!,
      )?.[1];
      const snapshotFile = /<Snapshot>([^<]*)<\/Snapshot>/u.exec(
        match[2]!,
      )?.[1];
      if (viewpointFile && !files[`${folder}/${viewpointFile}`]) {
        problems.push(
          `${folder}/markup.bcf names the Viewpoint file ${viewpointFile}, which the archive does not have.`,
        );
      }
      if (snapshotFile) {
        snapshots += 1;
        if (!files[`${folder}/${snapshotFile}`]) {
          problems.push(
            `${folder}/markup.bcf names the snapshot ${snapshotFile}, which the archive does not have.`,
          );
        }
      }
    }
    // A Comment names its Viewpoint with an empty element that has a GUID.
    const comments =
      /<Comments>([\s\S]*?)<\/Comments>/u.exec(markup)?.[1] ?? "";
    for (const match of comments.matchAll(
      /<Viewpoint\s+Guid="([^"]*)"\s*\/>/gu,
    )) {
      const named = match[1]!;
      if (!viewpointGuids.has(named)) {
        problems.push(
          `A Comment in ${folder}/markup.bcf names the Viewpoint ${named}, which its Topic does not have.`,
        );
      }
    }
    topics.push({
      guid: folder,
      title,
      viewpoints: viewpointGuids.size,
      snapshots,
    });
  }
  return { problems, topics };
}

export async function checkBcfZip(
  archive: Uint8Array,
  schemas?: ReadonlyMap<string, string>,
): Promise<BcfZipCheck> {
  const loaded = schemas ?? (await loadSchemas());
  const files = unzipSync(archive);
  const entries: EntryResult[] = [];
  for (const [entry, contents] of Object.entries(files)) {
    const schema = schemaFor(entry);
    if (!schema || contents.length === 0) continue;
    entries.push(await validateEntry(entry, contents, schema, loaded));
  }
  const { problems, topics } = checkReferences(files);
  return {
    valid:
      entries.length > 0 &&
      entries.every((entry) => entry.valid) &&
      problems.length === 0,
    entries,
    references: problems,
    topics,
  };
}

/** The result as lines of text, for the command line. */
export function describeCheck(check: BcfZipCheck): string[] {
  const lines = [
    `${check.topics.length} Topics, ${check.entries.length} XML entries.`,
  ];
  for (const topic of check.topics) {
    lines.push(
      `  ${topic.guid}  ${topic.viewpoints} Viewpoint(s), ${topic.snapshots} snapshot(s)  ${topic.title}`,
    );
  }
  const invalid = check.entries.filter((entry) => !entry.valid);
  lines.push(
    invalid.length === 0
      ? "Schema: every XML entry is valid against the BCF 3.0 schemas."
      : `Schema: ${invalid.length} XML entries are not valid:`,
  );
  for (const entry of invalid) {
    for (const error of entry.errors) {
      lines.push(`  ${entry.entry} (${entry.schema}): ${error}`);
    }
  }
  lines.push(
    check.references.length === 0
      ? "References: every file that a markup names is in the archive."
      : `References: ${check.references.length} problems:`,
  );
  for (const problem of check.references) lines.push(`  ${problem}`);
  lines.push(check.valid ? "Result: valid." : "Result: NOT valid.");
  return lines;
}
