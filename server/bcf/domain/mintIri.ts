import { randomUUID } from "node:crypto";

/**
 * Identity for a newly created resource.
 *
 * BCF identifies a resource by GUID; the graph identifies it by IRI. Both are
 * minted here, from the same UUID, so the two identities stay legible next to
 * each other in the data.
 *
 * The IRI is anchored on the graph's public base IRI, which makes it
 * dereferenceable through the gateway's resource route. `server_assigned_id` in
 * the BCF response is that IRI, so minting is part of the wire contract rather
 * than an internal detail.
 */
export interface MintedResource {
  guid: string;
  iri: string;
}

export interface MintOptions {
  /** Absolute base IRI, normally the gateway's PUBLIC_BASE_IRI. */
  baseIri: string;
}

function normalizeBase(baseIri: string): string {
  return baseIri.endsWith("/") ? baseIri : `${baseIri}/`;
}

export function mintResource(
  kind: "topic" | "comment" | "viewpoint",
  options: MintOptions,
): MintedResource {
  const guid = randomUUID();
  return { guid, iri: `${normalizeBase(options.baseIri)}id/${kind}-${guid}` };
}

/**
 * A node that belongs to a created resource but has no BCF identity of its own,
 * such as a camera observation or its pose. Derived from the owner's GUID so
 * the relationship stays readable in the graph.
 */
export function mintRelated(
  owner: MintedResource,
  role: string,
  options: MintOptions,
): string {
  return `${normalizeBase(options.baseIri)}id/${role}-${owner.guid}`;
}
