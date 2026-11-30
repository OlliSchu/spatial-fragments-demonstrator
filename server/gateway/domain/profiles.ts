import { Store, namedNode } from "oxigraph";

export const PROF = "http://www.w3.org/ns/dx/prof/";
export const DCTERMS = "http://purl.org/dc/terms/";

export interface LoadedProfile {
  /** The token that addresses the profile, e.g. `provenance`. */
  token: string;
  /** The absolute IRI of the profile on this deployment. */
  iri: string;
  title: string;
  description?: string;
  /** The tokens of the profiles this one builds on. */
  isProfileOf: string[];
}

export interface LoadedProfiles {
  /** Every profile statement, with deployment-relative IRIs resolved. */
  store: Store;
  profiles: LoadedProfile[];
  byToken: Map<string, LoadedProfile>;
}

/** The first literal of a subject and a predicate. */
export function literalOf(
  store: Store,
  subject: string,
  predicate: string,
): string | undefined {
  for (const quad of store.match(
    namedNode(subject),
    namedNode(predicate),
    null,
    null,
  )) {
    if (quad.object.termType === "Literal") {
      return quad.object.value;
    }
  }
  return undefined;
}

/**
 * Builds the index graph: one entry for each profile, without the resource
 * descriptors. A consumer follows a profile IRI to read the detail.
 */
export function profileIndexGraph(
  store: Store,
  profiles: LoadedProfile[],
): Store {
  const result = new Store();
  for (const profile of profiles) {
    for (const quad of store.match(namedNode(profile.iri), null, null, null)) {
      // `prof:hasResource` points into detail this index deliberately omits.
      if (quad.predicate.value === `${PROF}hasResource`) {
        continue;
      }
      result.add(quad);
    }
  }
  return result;
}

/**
 * Extracts the statements of one profile: the profile itself and each resource
 * descriptor it declares. Dereferencing a profile IRI must return that profile,
 * not every profile the deployment publishes.
 */
export function profileSubgraph(store: Store, profileIri: string): Store {
  const subject = namedNode(profileIri);
  const result = new Store(store.match(subject, null, null, null));
  for (const quad of store.match(
    subject,
    namedNode(`${PROF}hasResource`),
    null,
    null,
  )) {
    if (quad.object.termType !== "NamedNode") {
      continue;
    }
    for (const descriptor of store.match(quad.object, null, null, null)) {
      result.add(descriptor);
    }
  }
  return result;
}
