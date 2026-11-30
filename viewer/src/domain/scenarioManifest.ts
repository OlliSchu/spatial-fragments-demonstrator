import type { Quad, Term } from "@rdfjs/types";
import { Parser } from "n3";

/**
 * The evaluation scenarios, read from `semantic/queries/evaluation`.
 *
 * Which project a scenario uses, which queries it offers, and which variable
 * the scene shows as origin, radius, scope, or result are decisions of the
 * manifest. This module only reads them, so that no scenario is hidden in
 * TypeScript.
 */

/** The base the relative IRIs of the manifest resolve against. */
export const MANIFEST_BASE =
  "file:///semantic/queries/evaluation/scenarios.ttl";

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const DCTERMS = "http://purl.org/dc/terms/";
const MF = "http://www.w3.org/2001/sw/DataAccess/tests/test-manifest#";
const QT = "http://www.w3.org/2001/sw/DataAccess/tests/test-query#";
const EV = new URL("vocabulary#", MANIFEST_BASE).href;

export interface EvaluationQuery {
  id: string;
  title: string;
  /** The file name in `semantic/queries/evaluation`. */
  fileName: string;
  /** The text of the query file. */
  text: string;
  /** Variable names without "?". */
  contextVariable?: string;
  originVariable?: string;
  radiusVariable?: string;
  scopeVariable?: string;
  resultVariable?: string;
  /** A query with fewer conditions, for the excluded candidates. */
  candidates?: EvaluationQuery;
  /** A query that must find the same results. */
  sameResultsAs?: EvaluationQuery;
  /**
   * The project of this query, if it is not the project of the scenario. In
   * E2, each dataset is a query of its own.
   */
  project?: string;
  /**
   * The folder in `evaluation/e2/fixtures` with the scripted steps of the query.
   * The viewer then shows a time slider that sets `?t`.
   */
  steps?: string;
  /**
   * A variable and a value that mark a row, for example `method` and
   * `SPOT-SG`. The result of a marked row gets the result highlight. The
   * result of another row shows without it.
   */
  markVariable?: string;
  markValue?: string;
  /** If true, the scene also shows the IFC models, as context. */
  showModel?: boolean;
}

export interface EvaluationScenario {
  id: string;
  /** For example `E1`. */
  identifier: string;
  title: string;
  description: string;
  /** The project folder in `data/` that the scenario uses. */
  project: string;
  variants: EvaluationQuery[];
  /** Set when the user runs the scenario as steps, for example `bcf`. */
  workflow?: string;
  /** The IRI of the default frame of a BCF XML export. */
  exportFrame?: string;
  /** The space of the picture that a new BCF Topic uses by default. */
  pictureSpace?: string;
}

export class ScenarioManifestError extends Error {
  override readonly name = "ScenarioManifestError";
}

/**
 * Reads the scenarios in the order of `mf:entries`.
 *
 * `queryFiles` maps a file name to the text of the file. A query that names a
 * file that is not there is an error, because a scenario without its query
 * cannot run.
 */
export function parseScenarioManifest(
  turtle: string,
  queryFiles: ReadonlyMap<string, string>,
): EvaluationScenario[] {
  const quads = new Parser({ baseIRI: MANIFEST_BASE }).parse(turtle) as Quad[];
  const objects = (subject: string, predicate: string): Term[] =>
    quads
      .filter(
        (quad) =>
          quad.subject.value === subject && quad.predicate.value === predicate,
      )
      .map((quad) => quad.object);
  const object = (subject: string, predicate: string): Term | undefined =>
    objects(subject, predicate)[0];
  const literal = (subject: string, predicate: string): string | undefined => {
    const term = object(subject, predicate);
    return term?.termType === "Literal" ? term.value.trim() : undefined;
  };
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

  const queries = new Map<string, EvaluationQuery>();
  const readQuery = (id: string, seen: Set<string>): EvaluationQuery => {
    const known = queries.get(id);
    if (known) return known;
    if (seen.has(id))
      throw new ScenarioManifestError(`The query ${id} refers to itself.`);
    seen.add(id);
    const file = object(id, `${QT}query`);
    if (!file)
      throw new ScenarioManifestError(
        `The query ${id} names no qt:query file.`,
      );
    const fileName = decodeURIComponent(file.value.split("/").pop() ?? "");
    const text = queryFiles.get(fileName);
    if (text === undefined)
      throw new ScenarioManifestError(
        `The query file ${fileName} of ${id} is missing.`,
      );
    const related = (predicate: string): EvaluationQuery | undefined => {
      const target = object(id, `${EV}${predicate}`);
      return target ? readQuery(target.value, seen) : undefined;
    };
    const query: EvaluationQuery = {
      id,
      title: literal(id, `${DCTERMS}title`) ?? fileName,
      fileName,
      text,
    };
    const variables = {
      contextVariable: "context",
      originVariable: "origin",
      radiusVariable: "radius",
      scopeVariable: "scope",
      resultVariable: "result",
    } as const;
    for (const [field, term] of Object.entries(variables)) {
      const name = literal(id, `${EV}${term}`)?.replace(/^\?/, "");
      if (name) query[field as keyof typeof variables] = name;
    }
    const project = literal(id, `${EV}project`);
    if (project) query.project = project;
    const steps = literal(id, `${EV}steps`);
    if (steps) query.steps = steps;
    const markVariable = literal(id, `${EV}markVariable`)?.replace(/^\?/, "");
    const markValue = literal(id, `${EV}markValue`);
    if (markVariable && markValue !== undefined) {
      query.markVariable = markVariable;
      query.markValue = markValue;
    }
    if (literal(id, `${EV}showModel`) === "true") query.showModel = true;
    const candidates = related("candidates");
    if (candidates) query.candidates = candidates;
    const sameResultsAs = related("sameResultsAs");
    if (sameResultsAs) query.sameResultsAs = sameResultsAs;
    queries.set(id, query);
    return query;
  };

  const manifest = quads.find(
    (quad) =>
      quad.predicate.value === `${RDF}type` &&
      quad.object.value === `${MF}Manifest`,
  )?.subject.value;
  if (!manifest)
    throw new ScenarioManifestError("The file has no mf:Manifest.");

  return list(object(manifest, `${MF}entries`)).map((entry) => {
    const id = entry.value;
    const project = literal(id, `${EV}project`);
    if (!project)
      throw new ScenarioManifestError(`The scenario ${id} names no project.`);
    const variants = list(object(id, `${EV}variants`)).map((variant) =>
      readQuery(variant.value, new Set()),
    );
    if (variants.length === 0)
      throw new ScenarioManifestError(`The scenario ${id} has no query.`);
    const workflow = literal(id, `${EV}workflow`);
    const exportFrame = literal(id, `${EV}exportFrame`);
    const pictureSpace = object(id, `${EV}pictureSpace`);
    return {
      id,
      identifier: literal(id, `${DCTERMS}identifier`) ?? id,
      title: literal(id, `${DCTERMS}title`) ?? "",
      description: (literal(id, `${DCTERMS}description`) ?? "").replace(
        /\s+/g,
        " ",
      ),
      project,
      variants,
      ...(workflow ? { workflow } : {}),
      ...(exportFrame ? { exportFrame } : {}),
      ...(pictureSpace?.termType === "NamedNode"
        ? { pictureSpace: pictureSpace.value }
        : {}),
    };
  });
}
