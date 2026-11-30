import { access, readFile } from "node:fs/promises";
import path from "node:path";

import { createGraphGatewayApp } from "../../server/gateway/index.js";
import {
  compareRows,
  expectedRows,
  resultRows,
  tripleLines,
  withTime,
  type DatasetVerification,
  type ScenarioRecord,
  type SparqlJsonTerm,
  type StateHistory,
  type StepRecord,
  type StepVerification,
} from "#shared/evaluation/index.js";
import { Store, type Quad } from "oxigraph";

import { close, listen } from "../services.js";
import type { ScenarioDefinition } from "./scenarios.js";

/** The base IRI of the gateway. The exports use it, and it does not depend on the port. */
export const PUBLIC_BASE_IRI = "http://localhost:4000/";

export interface ScenarioRun {
  record: ScenarioRecord;
  /** The text of each expected snapshot, by file name. */
  snapshots: Map<string, string>;
  verification: DatasetVerification;
}

/** Sorted N-Triples lines, so that the same state gives the same file. */
function ntriples(quads: Iterable<Quad>): string {
  const lines = tripleLines(quads as never);
  return lines.length === 0 ? "" : `${lines.join("\n")}\n`;
}

function relative(repositoryRoot: string, file: string): string {
  return path.relative(repositoryRoot, file).split(path.sep).join("/");
}

async function select(
  sparql: string,
  query: string,
): Promise<Array<Record<string, SparqlJsonTerm>>> {
  const response = await fetch(sparql, {
    method: "POST",
    headers: {
      "content-type": "application/sparql-query",
      accept: "application/sparql-results+json",
    },
    body: query,
  });
  const text = await response.text();
  if (response.status !== 200) {
    throw new Error(
      `The gateway answered a query with status ${response.status}: ${text}`,
    );
  }
  return (
    JSON.parse(text) as {
      results: { bindings: Array<Record<string, SparqlJsonTerm>> };
    }
  ).results.bindings;
}

/**
 * The expected states of a scenario.
 *
 * The oracle starts from the authored scene of the project, removes the
 * placements that the steps make (`base.ru`), and applies the update file of
 * each step. It runs in a store of its own, which has no provenance, and
 * dumps the asserted domain state after each step. The expected states
 * therefore do not depend on the provenance that the queries read.
 */
async function expectedStates(input: {
  exportDir: string;
  definition: ScenarioDefinition;
  folder: string;
  domainStateQuery: string;
}): Promise<{ base: string; steps: string[] }> {
  const { exportDir, definition, folder, domainStateQuery } = input;
  const store = new Store();
  for (const file of definition.authored) {
    store.load(await readFile(path.join(exportDir, file), "utf8"), {
      format: file.endsWith(".trig") ? "application/trig" : "text/turtle",
      base_iri: PUBLIC_BASE_IRI,
    });
  }
  const apply = async (file: string) =>
    store.update(await readFile(path.join(folder, file), "utf8"), {
      base_iri: PUBLIC_BASE_IRI,
    });
  const dump = () => ntriples(store.query(domainStateQuery) as Quad[]);
  await apply(definition.base);
  const base = dump();
  const steps: string[] = [];
  for (const step of definition.steps) {
    await apply(step.update);
    steps.push(dump());
  }
  return { base, steps };
}

const count = (text: string) =>
  text === "" ? 0 : text.trimEnd().split("\n").length;

/**
 * Runs one scenario against its project in `data/`.
 *
 * 1. Builds the expected state after each step (see `expectedStates`).
 * 2. Starts a graph gateway in this process on the project folder. The
 *    gateway loads the graph files of `project.json` and replays the mutation
 *    log, as it does on a start. It writes nothing to the folder.
 * 3. Reads the end time of the activity of each step from the gateway. It is
 *    the value of `?t` for the step.
 * 4. Sends the query of the scenario to `POST /sparql` for each step, and
 *    compares the result with the rows that the expected snapshot gives.
 */
export async function runScenario(input: {
  repositoryRoot: string;
  /** The folder that holds the project folders, normally `data/`. */
  dataRoot: string;
  definition: ScenarioDefinition;
  folder: string;
  domainStateQuery: string;
  log: (message: string) => void;
}): Promise<ScenarioRun> {
  const { repositoryRoot, dataRoot, definition, folder, domainStateQuery } =
    input;
  const { log } = input;
  const exportDir = path.join(dataRoot, definition.project);
  await access(path.join(exportDir, "project.json")).catch(() => {
    throw new Error(`No project ${definition.project} in ${dataRoot}.`);
  });
  log(`${definition.id}: reads ${relative(repositoryRoot, exportDir)}`);

  const states = await expectedStates({
    exportDir,
    definition,
    folder,
    domainStateQuery,
  });
  const query = await readFile(
    path.join(repositoryRoot, definition.query),
    "utf8",
  );

  const { app } = await createGraphGatewayApp({
    projectDir: exportDir,
    publicBaseIri: PUBLIC_BASE_IRI,
  });
  const gateway = await listen(app);
  const sparql = `${gateway.origin}/sparql`;

  try {
    const steps: StepRecord[] = [];
    for (const [position, step] of definition.steps.entries()) {
      const [found] = await select(
        sparql,
        `SELECT ?time WHERE { <${step.activity}> <http://www.w3.org/ns/prov#endedAtTime> ?time }`,
      );
      const timestamp =
        typeof found?.time?.value === "string" ? found.time.value : undefined;
      if (!timestamp) {
        log(
          `${definition.id}: step ${step.id}: the export lacks the activity <${step.activity}>`,
        );
      }
      steps.push({
        id: step.id,
        label: step.label,
        activity: step.activity,
        agent: step.agent,
        ...(step.used ? { used: step.used } : {}),
        ...(timestamp ? { timestamp } : {}),
        update: relative(repositoryRoot, path.join(folder, step.update)),
        dump: `step-${step.id}.nq`,
        tripleCount: count(states.steps[position]!),
      });
    }

    const quadsOf = (text: string): Quad[] => {
      const store = new Store();
      store.load(text, { format: "application/n-triples" });
      return store.match();
    };
    const history: StateHistory = {
      base: quadsOf(states.base) as never,
      steps: steps.map((step, position) => ({
        step,
        quads: quadsOf(states.steps[position]!) as never,
      })),
    };

    const verified: StepVerification[] = [];
    for (const [position, step] of steps.entries()) {
      const expected = expectedRows(definition.id, history, position);
      const actual = step.timestamp
        ? resultRows(await select(sparql, withTime(query, step.timestamp)))
        : [];
      const comparison = compareRows(expected, actual);
      // A step without its activity cannot be asked about. A step without
      // expected rows proves nothing, because its snapshot lacks what the
      // scenario places.
      const passed =
        Boolean(step.timestamp) && comparison.equal && expected.length > 0;
      verified.push({
        step: step.id,
        label: step.label,
        ...(step.timestamp ? { t: step.timestamp } : {}),
        passed,
        expected,
        actual,
        missing: comparison.missing,
        unexpected: comparison.unexpected,
      });
      log(`${definition.id}: step ${step.id} ${passed ? "pass" : "FAIL"}`);
    }

    const snapshots = new Map<string, string>([["base.nq", states.base]]);
    for (const [position, step] of steps.entries()) {
      snapshots.set(step.dump, states.steps[position]!);
    }
    return {
      record: {
        id: definition.id,
        title: definition.title,
        question: definition.question,
        export: relative(repositoryRoot, exportDir),
        project: definition.project,
        query: definition.query,
        base: { dump: "base.nq", tripleCount: count(states.base) },
        steps,
      },
      snapshots,
      verification: {
        id: definition.id,
        title: definition.title,
        question: definition.question,
        query: definition.query,
        project: definition.project,
        passed: verified.every((item) => item.passed),
        steps: verified,
      },
    };
  } finally {
    await close(gateway.server);
  }
}
