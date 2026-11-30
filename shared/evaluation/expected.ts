import type { Quad, Term } from "@rdfjs/types";

import { termText } from "./rdf.js";
import type { ResultRow, ScenarioId, StepRecord } from "./types.js";

/**
 * The rows that an E2 query must return at a step, read from the snapshots.
 *
 * A snapshot is the expected domain state after a step. The runner builds it
 * from the update files of the scenario, in a store without provenance. The
 * spatial part of a row comes from the snapshot of the step. The provenance
 * part comes from `steps.json`: the step that set a statement is the first
 * step of the run of snapshots, up to this step, that contain the statement.
 * Its activity, agent, sources, and time are the expected ones. A statement
 * that the base state has already has no activity.
 *
 * This code does not read provenance and does not run the query, so it is
 * an independent oracle for the reconstruction.
 */

const SCENE = "http://localhost:4000/scene/";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const XSD = "http://www.w3.org/2001/XMLSchema#";
const SPOT = "https://w3id.org/spot#";
const SPOT_AM = "https://w3id.org/spot/am#";
const HAS_APPEARANCE = `${SPOT}hasAppearance`;
const APPEARS_IN = `${SPOT}appearsIn`;
const ASSET_SPACE = `${SPOT}AssetSpace`;
const MATRIX = "https://w3id.org/gom#hasTransformationMatrix";
const BOUNDING_BOX = "https://w3id.org/spot/sg#hasBoundingBox";
const AXIS_MAPPING = `${SPOT_AM}hasAxisMapping`;
const POINT_MAPPING = `${SPOT_AM}hasBoundaryPointMapping`;

/** The resource of the Domhof question: the crack in the staircase. */
export const DOMHOF_DAMAGE = `${SCENE}pointspace-damage-visit3-riss-treppenhaus`;
/** The spans of the NBW question, as in the VALUES row of the query. */
export const NBW_SPANS = [1, 2, 3, 4].map((index) => `${SCENE}span-${index}`);

/** The snapshots of a run: the base data, then the state after each step. */
export interface StateHistory {
  base: readonly Quad[];
  steps: ReadonlyArray<{ step: StepRecord; quads: readonly Quad[] }>;
}

class State {
  readonly lines: Set<string>;
  private readonly objects = new Map<string, Term[]>();

  constructor(quads: readonly Quad[]) {
    this.lines = new Set();
    for (const quad of quads) {
      this.lines.add(line(quad.subject, quad.predicate.value, quad.object));
      const key = `${quad.subject.value} ${quad.predicate.value}`;
      const list = this.objects.get(key) ?? [];
      list.push(quad.object);
      this.objects.set(key, list);
    }
  }

  objectsOf(subject: string, predicate: string): Term[] {
    return [...(this.objects.get(`${subject} ${predicate}`) ?? [])].sort(
      (left, right) => termText(left).localeCompare(termText(right)),
    );
  }

  has(subject: Term, predicate: string, object: Term): boolean {
    return this.lines.has(line(subject, predicate, object));
  }
}

function line(subject: Term, predicate: string, object: Term): string {
  return `${termText(subject)} <${predicate}> ${termText(object)}`;
}

const iri = (value: string) => `<${value}>`;
const integer = (value: number) => `"${value}"^^<${XSD}integer>`;
const dateTime = (value: string) => `"${value}"^^<${XSD}dateTime>`;

class Oracle {
  private readonly states: State[];

  constructor(
    private readonly history: StateHistory,
    /** The position of the step in `history.steps`. */
    private readonly position: number,
  ) {
    this.states = [
      new State(history.base),
      ...history.steps.map((item) => new State(item.quads)),
    ];
  }

  get state(): State {
    return this.states[this.position + 1]!;
  }

  /**
   * The step that set a statement that holds at this step, or undefined if
   * the statement is in the base data.
   */
  producer(
    subject: Term,
    predicate: string,
    object: Term,
  ): StepRecord | undefined {
    let index = this.position + 1;
    while (
      index > 0 &&
      this.states[index - 1]!.has(subject, predicate, object)
    ) {
      index -= 1;
    }
    return index === 0 ? undefined : this.history.steps[index - 1]!.step;
  }

  provenance(step: StepRecord | undefined): ResultRow {
    if (!step) return {};
    return {
      activity: iri(step.activity),
      agent: iri(step.agent),
      time: step.timestamp
        ? dateTime(step.timestamp)
        : `(the export lacks the activity of step ${step.id})`,
    };
  }
}

/**
 * Domhof 6: the placement of the crack at the step (hop 1), and the place in
 * the building of the space it appears in (hop 2). Only hop 1 has
 * provenance: the link of hop 2 is in the base state.
 */
function domhofRows(oracle: Oracle): ResultRow[] {
  const { state } = oracle;
  const rows: ResultRow[] = [];
  const placement = (appearance: Term) => {
    const matrix = state.objectsOf(appearance.value, MATRIX)[0];
    return {
      method: JSON.stringify(matrix ? "SPOT-SG" : "SPOT-AM"),
      ...(matrix ? { matrix: termText(matrix) } : {}),
      boundaryPointMappings: integer(
        state.objectsOf(appearance.value, POINT_MAPPING).length,
      ),
    };
  };
  const damage = { termType: "NamedNode", value: DOMHOF_DAMAGE } as Term;
  const targets = new Set<string>();
  for (const appearance of state.objectsOf(DOMHOF_DAMAGE, HAS_APPEARANCE)) {
    for (const target of state.objectsOf(appearance.value, APPEARS_IN)) {
      targets.add(target.value);
      rows.push({
        hop: integer(1),
        space: iri(DOMHOF_DAMAGE),
        appearance: termText(appearance),
        target: termText(target),
        ...placement(appearance),
        ...oracle.provenance(
          oracle.producer(damage, HAS_APPEARANCE, appearance),
        ),
      });
    }
  }
  for (const space of [...targets].sort()) {
    for (const appearance of state.objectsOf(space, HAS_APPEARANCE)) {
      for (const target of state.objectsOf(appearance.value, APPEARS_IN)) {
        const isAssetSpace = state
          .objectsOf(target.value, RDF_TYPE)
          .some((type) => type.value === ASSET_SPACE);
        if (!isAssetSpace) continue;
        rows.push({
          hop: integer(2),
          space: iri(space),
          appearance: termText(appearance),
          target: termText(target),
          ...placement(appearance),
        });
      }
    }
  }
  return rows;
}

/** NBW: the placement of each span at the step. */
function nbwRows(oracle: Oracle): ResultRow[] {
  const { state } = oracle;
  const rows: ResultRow[] = [];
  for (const span of NBW_SPANS) {
    const spanTerm = { termType: "NamedNode", value: span } as Term;
    for (const appearance of state.objectsOf(span, HAS_APPEARANCE)) {
      const matrix = state.objectsOf(appearance.value, MATRIX)[0];
      const box = state.objectsOf(span, BOUNDING_BOX)[0];
      const step = oracle.producer(spanTerm, HAS_APPEARANCE, appearance);
      const row: ResultRow = {
        span: iri(span),
        method: JSON.stringify(matrix ? "SPOT-SG" : "SPOT-AM"),
        appearance: termText(appearance),
        ...(matrix ? { matrix: termText(matrix) } : {}),
        ...(box ? { boundingBox: termText(box) } : {}),
        axisMappings: integer(
          state.objectsOf(appearance.value, AXIS_MAPPING).length,
        ),
        boundaryPointMappings: integer(
          state.objectsOf(appearance.value, POINT_MAPPING).length,
        ),
        ...oracle.provenance(step),
      };
      const sources = step?.used ?? [];
      if (sources.length === 0) rows.push(row);
      for (const source of sources) rows.push({ ...row, source: iri(source) });
    }
  }
  return rows;
}

/**
 * The rows that the query of a scenario must return at a step.
 *
 * @param position The position of the step in `history.steps`.
 */
export function expectedRows(
  scenario: ScenarioId,
  history: StateHistory,
  position: number,
): ResultRow[] {
  const oracle = new Oracle(history, position);
  return scenario === "domhof" ? domhofRows(oracle) : nbwRows(oracle);
}
