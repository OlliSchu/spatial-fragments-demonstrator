/** Helpers for IRIs as text. */

/** The last segment of an IRI, for a short label. */
export function localName(iri: string): string {
  return iri.replace(/[/#]$/u, "").split(/[/#]/u).pop() ?? iri;
}
