import rdfDataModel from "@rdfjs/data-model";
import rdfDataset from "@rdfjs/dataset";
import { Store } from "oxigraph";
import { Validator } from "shacl-engine";
// The SPARQL variants are required, not optional: without them the
// SHACL-SPARQL shape that checks a Topic status against its project's scheme
// is silently skipped rather than failing loudly.
import { targetResolvers, validations } from "shacl-engine/sparql.js";

import {
  MutationRejected,
  type ShapeViolation,
} from "#shared/mutation-commands/types.js";

/**
 * SHACL validation. Step 5 of the pipeline.
 *
 * The engine wiring mirrors `scripts/validate-dataset.mjs`, which is the
 * repository's existing proof that these shapes run. Divergence between the
 * two would mean CI validates something the write path does not.
 */

export interface ShapesGraph {
  dataset: ReturnType<typeof rdfDataset.dataset>;
}

const SH_PATH = "http://www.w3.org/ns/shacl#path";
const SH_MAX_COUNT = "http://www.w3.org/ns/shacl#maxCount";

/**
 * Whether the shapes graph declares `sh:maxCount 1` anywhere for this
 * predicate.
 *
 * The provenance policy does not restate cardinality: whether a
 * predicate is single- or set-valued is read from the SHACL shapes, where
 * `sh:maxCount 1` already says so. A predicate can appear in more than one
 * property shape (different node shapes constraining the same predicate for
 * different classes); this reports single-valued only if every occurrence
 * agrees, since a predicate that is unbounded for one class cannot be treated
 * as single-valued in general.
 */
export function isSingleValuedPredicate(
  shapes: ShapesGraph,
  predicate: string,
): boolean {
  let sawMaxCountOne = false;
  for (const pathQuad of shapes.dataset.match(
    undefined,
    rdfDataModel.namedNode(SH_PATH),
    rdfDataModel.namedNode(predicate),
  )) {
    const propertyShape = pathQuad.subject;
    const maxCounts = [
      ...shapes.dataset.match(
        propertyShape,
        rdfDataModel.namedNode(SH_MAX_COUNT),
      ),
    ];
    if (maxCounts.length === 0) return false;
    for (const maxCount of maxCounts) {
      if (maxCount.object.value !== "1") return false;
    }
    sawMaxCountOne = true;
  }
  return sawMaxCountOne;
}

/**
 * PROV-O is not fetched during validation, but `sh:class prov:Agent` needs the
 * subclass axioms to accept a `prov:Person`. `validate-dataset.mjs` injects the
 * same three triples for the same reason.
 */
const PROV_AGENT_AXIOMS = `
  @prefix prov: <http://www.w3.org/ns/prov#> .
  @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
  prov:Person rdfs:subClassOf prov:Agent .
  prov:Organization rdfs:subClassOf prov:Agent .
  prov:SoftwareAgent rdfs:subClassOf prov:Agent .
`;

/**
 * Builds the shapes graph from the Turtle text of the ontology and the shapes.
 * Build it once: parsing the shapes on every write would dominate the cost of
 * a mutation.
 */
export function createShapesGraph(input: {
  shapes: string;
  ontology: string;
}): ShapesGraph {
  const store = new Store();
  store.load(input.ontology, { format: "text/turtle" });
  store.load(input.shapes, { format: "text/turtle" });
  store.load(PROV_AGENT_AXIOMS, { format: "text/turtle" });
  return { dataset: rdfDataset.dataset(store.match()) };
}

function createFactory() {
  const factory = Object.create(rdfDataModel) as typeof rdfDataModel & {
    dataset: typeof rdfDataset.dataset;
  };
  factory.dataset = ((...args: Parameters<typeof rdfDataset.dataset>) =>
    rdfDataset.dataset(...args)) as typeof rdfDataset.dataset;
  return factory;
}

/**
 * Validates the candidate state and throws on any violation that touches an
 * affected resource.
 *
 * Scoping to the affected resources is what keeps a write from being rejected
 * because of a pre-existing violation somewhere else in the dataset. The
 * candidate still contains the whole graph, so a constraint that reaches
 * outward — such as the status-in-scheme check walking to the project — is
 * evaluated against real data rather than a fragment.
 */
export async function validateCandidate(input: {
  candidate: Store;
  shapes: ShapesGraph;
  affectedResources: string[];
}): Promise<void> {
  const validator = new Validator(input.shapes.dataset, {
    factory: createFactory(),
    targetResolvers,
    validations,
  });

  const report = await validator.validate({
    dataset: rdfDataset.dataset(input.candidate.match()),
  });
  if (report.conforms) return;

  const affected = new Set(input.affectedResources);
  const violations: ShapeViolation[] = [];
  for (const result of report.results) {
    const focusNode = result.focusNode?.term?.value as string | undefined;
    // A violation elsewhere in the dataset is not this write's fault.
    if (focusNode && !affected.has(focusNode)) continue;
    violations.push({
      ...(focusNode ? { focusNode } : {}),
      ...(result.path?.[0]?.predicates?.[0]?.value
        ? { path: result.path[0].predicates[0].value as string }
        : {}),
      message:
        result.message
          ?.map((term: { value: string }) => term.value)
          .join("; ") ||
        (result.constraintComponent?.value as string) ||
        "The candidate state violates a SHACL shape.",
    });
  }

  if (violations.length === 0) return;

  throw new MutationRejected(
    "shape-violation",
    `The mutation would violate ${violations.length} SHACL constraint(s).`,
    violations,
  );
}
