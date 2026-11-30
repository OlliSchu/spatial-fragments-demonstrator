import type { Quad, Store, Term } from "oxigraph";

import { createResourceStore } from "../clients/resourceStore.js";
import { readChangeHistory } from "../domain/changeHistory.js";
import type { ResourceDescription } from "../domain/describeResource.js";
import { resourceLabel } from "../domain/resourceLabel.js";

export interface ResourceHandlerState {
  store: Store;
  prefixes: Map<string, string>;
  publicBaseIri: string;
  datasetId: string;
}

/** Adds the IRIs of a term. Triple terms can contain other triple terms. */
function collectIris(term: Term, into: Set<string>): void {
  if (term.termType === "NamedNode") {
    into.add(term.value);
  } else if (term.termType === "Quad") {
    const inner = term as unknown as Quad;
    collectIris(inner.subject, into);
    collectIris(inner.predicate, into);
    collectIris(inner.object, into);
  }
}

function linkedIris(description: ResourceDescription): Set<string> {
  const linked = new Set<string>([description.iri]);
  for (const quad of [
    ...description.outgoing,
    ...description.incoming,
    ...description.asGraph,
    ...description.reifying,
  ]) {
    collectIris(quad.subject, linked);
    collectIris(quad.predicate, linked);
    collectIris(quad.object, linked);
  }
  return linked;
}

function collectLabels(
  iris: Iterable<string>,
  publicBaseIri: string,
  statementsOf: (iri: string) => Quad[],
): Map<string, string> {
  const labels = new Map<string, string>();
  for (const iri of iris) {
    if (!iri.startsWith(publicBaseIri)) continue;
    const label = resourceLabel(statementsOf(iri));
    if (label) labels.set(iri, label);
  }
  return labels;
}

export function createResourceReader(state: ResourceHandlerState) {
  const { store, publicBaseIri, prefixes, datasetId } = state;
  const { describe, statementsOf } = createResourceStore(store);
  return {
    publicBaseIri,
    prefixes,
    datasetId,
    describe,
    pageDetails: (description: ResourceDescription) => ({
      labels: collectLabels(
        linkedIris(description),
        publicBaseIri,
        statementsOf,
      ),
      history: readChangeHistory(description.reifying, statementsOf),
    }),
  };
}

export type ResourceReader = ReturnType<typeof createResourceReader>;
