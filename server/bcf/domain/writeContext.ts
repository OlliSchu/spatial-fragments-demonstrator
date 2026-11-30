import {
  BCF_HAS_EXTENSION_SCHEMA,
  BCF_HAS_LABEL_SCHEME,
  BCF_HAS_PRIORITY_SCHEME,
  BCF_HAS_STAGE_SCHEME,
  BCF_HAS_STATUS_SCHEME,
  BCF_HAS_TYPE_SCHEME,
  BCF_HAS_USER,
  SKOS_IN_SCHEME,
  SKOS_PREF_LABEL,
  agentLabels,
} from "#shared/bcf-projection/index.js";
import type { BcfProject } from "#shared/bcf-projection/index.js";
import type { QuadStore } from "@spot-demonstrator/spatial-core";
import { DataFactory } from "rdf-data-factory";

const factory = new DataFactory();
const namedNode = (iri: string) => factory.namedNode(iri);

/**
 * The graph identities a write needs, which a read does not.
 *
 * `BcfExtensions` carries extension *labels*, because that is what the BCF wire
 * format uses. A write has to go the other way: the client sends "Open" and the
 * graph needs the SKOS concept IRI that the project actually permits. Resolving
 * that at request time would mean querying RDF on a service that deliberately
 * holds none, so the mapping is built during the ingest alongside everything
 * else.
 *
 * Unknown labels are rejected here rather than in SHACL. Both would refuse the
 * write, but this produces a message naming the offending value instead of a
 * constraint violation.
 */
export interface ProjectWriteContext {
  projectIri: string;
  /** Label to concept IRI, per extension category. */
  statuses: ReadonlyMap<string, string>;
  types: ReadonlyMap<string, string>;
  priorities: ReadonlyMap<string, string>;
  stages: ReadonlyMap<string, string>;
  labels: ReadonlyMap<string, string>;
  /**
   * Any agent label to agent IRI, for `assigned_to` and actor checks. One agent
   * appears under each label it can be displayed by, so every value the
   * extensions offered resolves.
   */
  users: ReadonlyMap<string, string>;
}

function conceptsByLabel(
  store: QuadStore,
  schemeIris: string[],
): Map<string, string> {
  const byLabel = new Map<string, string>();
  for (const schemeIri of schemeIris) {
    for (const quad of store.getQuads(
      null,
      namedNode(SKOS_IN_SCHEME),
      namedNode(schemeIri),
      null,
    )) {
      if (quad.subject.termType !== "NamedNode") continue;
      for (const labelQuad of store.getQuads(
        quad.subject,
        namedNode(SKOS_PREF_LABEL),
        null,
        null,
      )) {
        if (labelQuad.object.termType !== "Literal") continue;
        // Every language variant maps to the same concept, so a client may send
        // the label in whichever language it displayed.
        byLabel.set(labelQuad.object.value, quad.subject.value);
      }
    }
  }
  return byLabel;
}

function objectIrisOf(
  store: QuadStore,
  subject: string,
  predicate: string,
): string[] {
  return store
    .getQuads(namedNode(subject), namedNode(predicate), null, null)
    .filter((quad) => quad.object.termType === "NamedNode")
    .map((quad) => quad.object.value);
}

export function buildWriteContext(
  store: QuadStore,
  projects: BcfProject[],
): Map<string, ProjectWriteContext> {
  const byProjectId = new Map<string, ProjectWriteContext>();

  for (const project of projects) {
    const schemaIris = objectIrisOf(
      store,
      project.resourceIri,
      BCF_HAS_EXTENSION_SCHEMA,
    );
    const schemes = (predicate: string): string[] =>
      schemaIris.flatMap((schemaIri) =>
        objectIrisOf(store, schemaIri, predicate),
      );

    const users = new Map<string, string>();
    for (const schemaIri of schemaIris) {
      for (const userIri of objectIrisOf(store, schemaIri, BCF_HAS_USER)) {
        // Every label the projection can display is accepted, not just the
        // name: a client can only send back what the extensions offered it, and
        // `readExtensions` offers `dcterms:identifier` in preference to
        // `foaf:name`. Indexing one and displaying the other made the assignee
        // a project user picked from the dropdown yet refused by the write.
        // `agentLabels` always ends with the IRI, so a caller that knows the
        // graph identity still does not have to guess a display name.
        for (const label of agentLabels(store, userIri)) {
          users.set(label, userIri);
        }
      }
    }

    byProjectId.set(project.projectId, {
      projectIri: project.resourceIri,
      statuses: conceptsByLabel(store, schemes(BCF_HAS_STATUS_SCHEME)),
      types: conceptsByLabel(store, schemes(BCF_HAS_TYPE_SCHEME)),
      priorities: conceptsByLabel(store, schemes(BCF_HAS_PRIORITY_SCHEME)),
      stages: conceptsByLabel(store, schemes(BCF_HAS_STAGE_SCHEME)),
      labels: conceptsByLabel(store, schemes(BCF_HAS_LABEL_SCHEME)),
      users,
    });
  }

  return byProjectId;
}
