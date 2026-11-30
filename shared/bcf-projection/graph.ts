import { DataFactory } from "rdf-data-factory";
import type { QuadStore, RdfTerm } from "@spot-demonstrator/spatial-core";

import { BcfProjectionError } from "./types.js";
import {
  DCTERMS_IDENTIFIER,
  FOAF_NAME,
  RDF_TYPE,
  XSD_DOUBLE,
  XSD_INTEGER,
} from "./vocabulary.js";

const factory = new DataFactory();

export function namedNode(iri: string): RdfTerm {
  return factory.namedNode(iri);
}

export function blankNode(label: string): RdfTerm {
  return factory.blankNode(label);
}

/**
 * A literal with its datatype and language tag kept.
 *
 * The datatype matters because BCF parsing is datatype-strict. The language tag
 * matters because a label may exist in several languages and the response must
 * carry exactly one of them.
 */
export interface LiteralTerm {
  value: string;
  datatype?: string;
  language?: string;
}

/**
 * Picks one literal out of a multilingual set.
 *
 * English wins, then an untagged literal, then whatever came first. The BCF
 * contract carries one label per field, so a multilingual graph needs a
 * deterministic choice rather than an arbitrary one.
 */
export function selectLocalized(values: LiteralTerm[]): string | undefined {
  return (
    values.find(({ language }) => language?.toLowerCase() === "en") ??
    values.find(({ language }) => !language) ??
    values[0]
  )?.value;
}

function isLiteral(term: RdfTerm): boolean {
  return term.termType === "Literal";
}

/** Objects of `subject predicate ?o`, as IRIs. Blank nodes are skipped. */
export function objectIris(
  store: QuadStore,
  subject: string,
  predicate: string,
): string[] {
  return store
    .getQuads(namedNode(subject), namedNode(predicate), null, null)
    .filter((quad) => quad.object.termType === "NamedNode")
    .map((quad) => quad.object.value);
}

/**
 * Objects of `subject predicate ?o` as resource references, including blank
 * nodes.
 *
 * Viewpoint geometry is routinely authored with blank nodes: a line or a
 * clipping plane has no identity of its own. Reading only named nodes would
 * drop that geometry without any error, so any traversal that can reach a
 * blank node must use this instead of `objectIris`.
 */
export function objectResources(
  store: QuadStore,
  subject: string,
  predicate: string,
): ResourceRef[] {
  return store
    .getQuads(namedNode(subject), namedNode(predicate), null, null)
    .filter(
      (quad) =>
        quad.object.termType === "NamedNode" ||
        quad.object.termType === "BlankNode",
    )
    .map((quad) => ({
      value: quad.object.value,
      blank: quad.object.termType === "BlankNode",
    }));
}

/**
 * A reference to a resource that may be named or blank.
 *
 * The two need different term constructors on lookup, so the kind travels with
 * the value rather than being guessed from its shape.
 */
export interface ResourceRef {
  value: string;
  blank: boolean;
}

export function resourceTerm(reference: ResourceRef): RdfTerm {
  return reference.blank
    ? factory.blankNode(reference.value)
    : factory.namedNode(reference.value);
}

/** Objects of `reference predicate ?o` as literals, for a named or blank subject. */
export function resourceLiterals(
  store: QuadStore,
  reference: ResourceRef,
  predicate: string,
): LiteralTerm[] {
  return store
    .getQuads(resourceTerm(reference), namedNode(predicate), null, null)
    .filter((quad) => isLiteral(quad.object))
    .map((quad) => {
      const term = quad.object as {
        value: string;
        datatype?: { value: string };
        language?: string;
      };
      return {
        value: term.value,
        ...(term.datatype ? { datatype: term.datatype.value } : {}),
        ...(term.language ? { language: term.language } : {}),
      };
    });
}

/** A single IRI object of `reference predicate ?o`, for a named or blank subject. */
export function resourceIri(
  store: QuadStore,
  reference: ResourceRef,
  predicate: string,
): string | undefined {
  return store
    .getQuads(resourceTerm(reference), namedNode(predicate), null, null)
    .find((quad) => quad.object.termType === "NamedNode")?.object.value;
}

export function requireResourceLiteral(
  store: QuadStore,
  reference: ResourceRef,
  predicate: string,
  description: string,
): LiteralTerm {
  const term = resourceLiterals(store, reference, predicate)[0];
  if (!term) {
    throw new BcfProjectionError(
      `${description} is missing on ${JSON.stringify(reference.value)}.`,
    );
  }
  return term;
}

/** Objects of `subject predicate ?o`, as literals with their datatype. */
export function objectLiterals(
  store: QuadStore,
  subject: string,
  predicate: string,
): LiteralTerm[] {
  return store
    .getQuads(namedNode(subject), namedNode(predicate), null, null)
    .filter((quad) => isLiteral(quad.object))
    .map((quad) => {
      const term = quad.object as {
        value: string;
        datatype?: { value: string };
        language?: string;
      };
      return {
        value: term.value,
        ...(term.datatype ? { datatype: term.datatype.value } : {}),
        ...(term.language ? { language: term.language } : {}),
      };
    });
}

/**
 * Objects of `subject predicate ?o` as plain strings, whether the object is an
 * IRI or a literal.
 *
 * `bcfOWL:hasReferenceLink` carries an IRI in these datasets, and the BCF
 * response prints it as a string. Reading only literals would drop it.
 */
export function objectValues(
  store: QuadStore,
  subject: string,
  predicate: string,
): string[] {
  return store
    .getQuads(namedNode(subject), namedNode(predicate), null, null)
    .filter(
      (quad) =>
        quad.object.termType === "NamedNode" ||
        quad.object.termType === "Literal",
    )
    .map((quad) => quad.object.value);
}

/** Subjects of `?s predicate object`, as IRIs. */
export function subjectIris(
  store: QuadStore,
  predicate: string,
  object: string,
): string[] {
  return store
    .getQuads(null, namedNode(predicate), namedNode(object), null)
    .filter((quad) => quad.subject.termType === "NamedNode")
    .map((quad) => quad.subject.value);
}

/** All IRIs typed as `type`. */
export function instancesOf(store: QuadStore, type: string): string[] {
  return unique(subjectIris(store, RDF_TYPE, type));
}

export function hasType(
  store: QuadStore,
  subject: string,
  type: string,
): boolean {
  return (
    store.getQuads(
      namedNode(subject),
      namedNode(RDF_TYPE),
      namedNode(type),
      null,
    ).length > 0
  );
}

export function unique(values: Iterable<string>): string[] {
  return [...new Set(values)];
}

export function singleIri(
  store: QuadStore,
  subject: string,
  predicate: string,
): string | undefined {
  return unique(objectIris(store, subject, predicate))[0];
}

export function singleLiteral(
  store: QuadStore,
  subject: string,
  predicate: string,
): LiteralTerm | undefined {
  return objectLiterals(store, subject, predicate)[0];
}

export function singleLiteralValue(
  store: QuadStore,
  subject: string,
  predicate: string,
): string | undefined {
  return singleLiteral(store, subject, predicate)?.value;
}

export function literalValues(
  store: QuadStore,
  subject: string,
  predicate: string,
): string[] {
  return objectLiterals(store, subject, predicate).map(({ value }) => value);
}

/**
 * Follows `subject predicate/inner ?o` and returns the literal values.
 * Mirrors the SPARQL property-path steps such as
 * `bcfOWL:hasTopicType/skos:prefLabel`.
 */
export function pathLiteralValues(
  store: QuadStore,
  subject: string,
  predicate: string,
  inner: string,
): string[] {
  return objectIris(store, subject, predicate).flatMap((intermediate) =>
    literalValues(store, intermediate, inner),
  );
}

/**
 * Follows `subject predicate/inner ?o` and returns one label per intermediate
 * resource, chosen by language.
 *
 * A concept labelled in several languages must contribute one label to the BCF
 * response, not one per language.
 */
export function pathLocalizedValues(
  store: QuadStore,
  subject: string,
  predicate: string,
  inner: string,
): string[] {
  return objectIris(store, subject, predicate).flatMap((intermediate) => {
    const label = selectLocalized(objectLiterals(store, intermediate, inner));
    return label === undefined ? [] : [label];
  });
}

/**
 * Every label an agent may legitimately be named by, most preferred first.
 *
 * A read renders one of these and a write has to accept all of them. Deriving
 * both from this single list is what keeps them from drifting: indexing fewer
 * predicates on the write side than the read side displays makes the offered
 * value unusable, which is exactly the shape of the `dcterms:identifier` bug.
 *
 * The raw IRI is always last and always present, so an agent with neither an
 * identifier nor a name still resolves.
 */
export function agentLabels(store: QuadStore, agentIri: string): string[] {
  return unique([
    ...literalValues(store, agentIri, DCTERMS_IDENTIFIER),
    ...literalValues(store, agentIri, FOAF_NAME),
    agentIri,
  ]);
}

/**
 * Resolves an agent to a display name.
 *
 * Mirrors `COALESCE(?id, ?name, STR(?agent))` from the BCF API queries. The
 * fallback to the raw IRI is deliberate: an agent without an identifier or name
 * still has to appear in the response.
 */
export function agentLabel(store: QuadStore, agentIri: string): string {
  return agentLabels(store, agentIri)[0]!;
}

export function requireLiteral(
  store: QuadStore,
  subject: string,
  predicate: string,
  description: string,
): LiteralTerm {
  const term = singleLiteral(store, subject, predicate);
  if (!term) {
    throw new BcfProjectionError(
      `${description} is missing on ${JSON.stringify(subject)}.`,
    );
  }
  return term;
}

export function parseInteger(term: LiteralTerm, description: string): number {
  if (term.datatype !== XSD_INTEGER || !/^-?\d+$/u.test(term.value)) {
    throw new BcfProjectionError(`${description} requires an xsd:integer.`);
  }
  const value = Number(term.value);
  if (!Number.isSafeInteger(value)) {
    throw new BcfProjectionError(`${description} requires a safe integer.`);
  }
  return value;
}

export function parseDouble(term: LiteralTerm, description: string): number {
  if (term.datatype !== XSD_DOUBLE) {
    throw new BcfProjectionError(`${description} requires an xsd:double.`);
  }
  const value = Number(term.value);
  if (!Number.isFinite(value)) {
    throw new BcfProjectionError(`${description} requires a finite number.`);
  }
  return value;
}

export function parsePositiveDouble(
  term: LiteralTerm,
  description: string,
): number {
  const value = parseDouble(term, description);
  if (value <= 0) {
    throw new BcfProjectionError(`${description} requires a positive number.`);
  }
  return value;
}

export function parseMediaType(
  value: string,
  description: string,
): "jpg" | "png" {
  const mediaType = value.toLowerCase();
  if (mediaType === "image/jpeg" || mediaType === "image/jpg") return "jpg";
  if (mediaType === "image/png") return "png";
  throw new BcfProjectionError(`${description} has an unsupported media type.`);
}
