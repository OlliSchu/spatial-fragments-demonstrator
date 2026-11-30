import { Store } from "oxigraph";

import { serializeDelta } from "#shared/mutation-commands/serialize.js";
import type {
  CommandTriple,
  MutationCommand,
} from "#shared/mutation-commands/types.js";

/**
 * Candidate current-state construction. Step 4 of the pipeline.
 *
 * Validation asks whether the graph would still conform *after* the commit, so
 * the shapes have to run against a graph that already contains the delta. The
 * candidate is a copy: a rejected mutation must leave the live store
 * untouched.
 */

/**
 * Copies the live store and applies the domain delta.
 *
 * Only the domain triples belong here. Generated provenance is not covered by
 * the bcfOWL shapes (they target the coordination layer), and SHACL cannot
 * validate triple terms today, so including it would only slow the copy down.
 */
export function buildCandidateStore(
  live: Store,
  domainTriples: CommandTriple[],
  removedTriples: CommandTriple[] = [],
): Store {
  const candidate = new Store();
  for (const quad of live.match(null, null, null, null)) {
    candidate.add(quad);
  }
  // Removals first: an update that replaces a single-valued field would
  // otherwise validate against a state holding both the old and new value, and
  // fail a maxCount that the committed state satisfies.
  for (const triple of removedTriples) {
    for (const quad of matchTriple(candidate, triple)) {
      candidate.delete(quad);
    }
  }
  if (domainTriples.length > 0) {
    candidate.load(serializeDelta(domainTriples), {
      format: "application/trig",
    });
  }
  return candidate;
}

/**
 * Finds the stored quads for one command triple.
 *
 * Matching goes through a throwaway store rather than constructing Oxigraph
 * terms by hand, so literal datatype and language handling stays identical to
 * the serializer that wrote them.
 */
export function matchTriple(store: Store, triple: CommandTriple) {
  const probe = new Store();
  probe.load(serializeDelta([triple]), { format: "application/trig" });
  const [quad] = probe.match(null, null, null, null);
  if (!quad) return [];
  return store.match(quad.subject, quad.predicate, quad.object, null);
}

/**
 * The resources whose shapes must hold after the commit.
 *
 * The created resource is always included. A command adds the resources it
 * points at, because a Comment that references a Topic can break that Topic's
 * shape without ever appearing as a subject of it.
 */
export function affectedResources(command: MutationCommand): string[] {
  const resources = new Set<string>([command.resourceIri]);
  for (const subject of command.triples.map((triple) => triple.subject)) {
    resources.add(subject);
  }
  for (const resource of command.affectedResources ?? []) {
    resources.add(resource);
  }
  return [...resources];
}
