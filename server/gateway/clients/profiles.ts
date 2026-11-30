import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { Store, namedNode } from "oxigraph";

import {
  DCTERMS,
  literalOf,
  PROF,
  type LoadedProfile,
  type LoadedProfiles,
} from "../domain/profiles.js";
import { repositoryPath } from "../domain/repository.js";

/** The directory that holds the versioned profile files. */
export function profilesDir(): string {
  return repositoryPath("semantic/profiles");
}

/**
 * Reads the profile files and resolves their relative IRIs against the public
 * base IRI of this deployment. The files are written with relative IRIs, so one
 * set of versioned sources serves every deployment without editing.
 */
export async function loadProfiles(
  publicBaseIri: string,
  directory = profilesDir(),
): Promise<LoadedProfiles> {
  const store = new Store();
  const entries = (await readdir(directory).catch(() => [] as string[]))
    .filter((entry) => entry.endsWith(".ttl"))
    .sort((left, right) => left.localeCompare(right));

  for (const entry of entries) {
    const source = await readFile(path.join(directory, entry), "utf8");
    try {
      store.load(source, { format: "text/turtle", base_iri: publicBaseIri });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Invalid RDF in profile ${entry}: ${message}`);
    }
  }

  const profiles: LoadedProfile[] = [];
  for (const quad of store.match(
    null,
    namedNode(`${PROF}hasToken`),
    null,
    null,
  )) {
    if (quad.subject.termType !== "NamedNode") {
      continue;
    }
    const iri = quad.subject.value;
    const isProfileOf: string[] = [];
    for (const parent of store.match(
      namedNode(iri),
      namedNode(`${PROF}isProfileOf`),
      null,
      null,
    )) {
      const token = literalOf(store, parent.object.value, `${PROF}hasToken`);
      if (token) {
        isProfileOf.push(token);
      }
    }
    profiles.push({
      token: quad.object.value,
      iri,
      title: literalOf(store, iri, `${DCTERMS}title`) ?? quad.object.value,
      description: literalOf(store, iri, `${DCTERMS}description`),
      isProfileOf: isProfileOf.sort((left, right) => left.localeCompare(right)),
    });
  }

  // A profile with no dependencies is a foundation, so it reads first.
  profiles.sort(
    (left, right) =>
      left.isProfileOf.length - right.isProfileOf.length ||
      left.token.localeCompare(right.token),
  );

  return {
    store,
    profiles,
    byToken: new Map(profiles.map((profile) => [profile.token, profile])),
  };
}
