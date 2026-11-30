import type { Quad, Term } from "@rdfjs/types";
import { Parser } from "n3";

import { VIEW_PRESETS, type ViewPresetId } from "./viewPresets.js";
import type { EvaluationQuery } from "./scenarioManifest.js";

/**
 * The scenarios of the Scenarios tab, read from `semantic/queries/scenarios`.
 *
 * Which query a scenario runs, which variables the scene shows, which view,
 * context, or activity it opens: these are decisions of the manifest. This
 * module only reads them, so that no scenario is hidden in TypeScript.
 */

/** The base the relative IRIs of the manifest resolve against. */
export const CATALOG_BASE = "file:///semantic/queries/scenarios/scenarios.ttl";

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const DCTERMS = "http://purl.org/dc/terms/";
const MF = "http://www.w3.org/2001/sw/DataAccess/tests/test-manifest#";
const QT = "http://www.w3.org/2001/sw/DataAccess/tests/test-query#";
const SC = new URL("vocabulary#", CATALOG_BASE).href;

export interface DemoScenario {
  id: string;
  title: string;
  /** For example `Spatial query`. The tab groups the scenarios by it. */
  capability: string;
  /** The project in `graph/` that the scenario uses. */
  project: string;
  /** The question on the card. */
  question: string;
  /** What the result shows. */
  description: string;
  /** The query to run, with the variables that the scene shows. */
  query?: EvaluationQuery;
  /** The variable of a distance that the tab shows beside a result. */
  distanceVariable?: string;
  /** The variable of a text that the tab shows beside a result. */
  noteVariable?: string;
  /** The view of the Asset Space to set. */
  view?: ViewPresetId;
  /** The root space of the context to open. */
  contextId?: string;
  /** The SPOT activity at which Provenance mode opens. */
  activityId?: string;
}

export class ScenarioCatalogError extends Error {
  override readonly name = "ScenarioCatalogError";
}

/**
 * Reads the scenarios in the order of `mf:entries`.
 *
 * `queryFiles` maps a file name to the text of the file. A scenario that names
 * a missing file, an unknown view, or no action at all is an error, because
 * the tab could not run it.
 */
export function parseScenarioCatalog(
  turtle: string,
  queryFiles: ReadonlyMap<string, string>,
): DemoScenario[] {
  const quads = new Parser({ baseIRI: CATALOG_BASE }).parse(turtle) as Quad[];
  const object = (subject: string, predicate: string): Term | undefined =>
    quads.find(
      (quad) =>
        quad.subject.value === subject && quad.predicate.value === predicate,
    )?.object;
  const literal = (subject: string, predicate: string): string | undefined => {
    const term = object(subject, predicate);
    return term?.termType === "Literal"
      ? term.value.replace(/\s+/g, " ").trim()
      : undefined;
  };
  const iri = (subject: string, predicate: string): string | undefined => {
    const term = object(subject, predicate);
    return term?.termType === "NamedNode" ? term.value : undefined;
  };
  const variable = (subject: string, name: string): string | undefined =>
    literal(subject, `${SC}${name}`)?.replace(/^\?/, "");
  const list = (head: Term | undefined): Term[] => {
    const items: Term[] = [];
    let node = head;
    while (node && node.value !== `${RDF}nil`) {
      const first = object(node.value, `${RDF}first`);
      if (first) items.push(first);
      node = object(node.value, `${RDF}rest`);
    }
    return items;
  };

  const manifest = quads.find(
    (quad) =>
      quad.predicate.value === `${RDF}type` &&
      quad.object.value === `${MF}Manifest`,
  )?.subject.value;
  if (!manifest) throw new ScenarioCatalogError("The file has no mf:Manifest.");

  return list(object(manifest, `${MF}entries`)).map((entry) => {
    const id = entry.value;
    const title = literal(id, `${DCTERMS}title`);
    if (!title)
      throw new ScenarioCatalogError(`The scenario ${id} has no title.`);
    const project = literal(id, `${SC}project`);
    if (!project)
      throw new ScenarioCatalogError(`The scenario ${id} names no project.`);

    const scenario: DemoScenario = {
      id,
      title,
      capability: literal(id, `${SC}capability`) ?? "Other",
      project,
      question: literal(id, `${DCTERMS}abstract`) ?? "",
      description: literal(id, `${DCTERMS}description`) ?? "",
    };

    const file = iri(id, `${QT}query`);
    if (file) {
      const fileName = decodeURIComponent(file.split("/").pop() ?? "");
      const text = queryFiles.get(fileName);
      if (text === undefined)
        throw new ScenarioCatalogError(
          `The query file ${fileName} of ${id} is missing.`,
        );
      const query: EvaluationQuery = { id, title, fileName, text };
      const origin = variable(id, "origin");
      const radius = variable(id, "radius");
      const scope = variable(id, "scope");
      const result = variable(id, "result");
      if (origin) query.originVariable = origin;
      if (radius) query.radiusVariable = radius;
      if (scope) query.scopeVariable = scope;
      if (result) query.resultVariable = result;
      scenario.query = query;
      const distance = variable(id, "distance");
      const note = variable(id, "note");
      if (distance) scenario.distanceVariable = distance;
      if (note) scenario.noteVariable = note;
    }

    const view = literal(id, `${SC}view`);
    if (view) {
      if (!VIEW_PRESETS.some((preset) => preset.id === view))
        throw new ScenarioCatalogError(
          `The scenario ${id} names the unknown view ${view}.`,
        );
      scenario.view = view as ViewPresetId;
    }
    const contextId = iri(id, `${SC}context`);
    if (contextId) scenario.contextId = contextId;
    const activityId = iri(id, `${SC}atActivity`);
    if (activityId) scenario.activityId = activityId;

    if (!scenario.query && !view && !contextId && !activityId)
      throw new ScenarioCatalogError(
        `The scenario ${id} has no query, view, context, or activity.`,
      );
    return scenario;
  });
}
