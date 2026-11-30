import type { Quad } from "@rdfjs/types";
import { Parser } from "n3";

import type { QuadStore, RdfTerm } from "@spot-demonstrator/spatial-core";

export class BrowserQuadStore implements QuadStore {
  constructor(readonly quads: Quad[]) {}

  get size(): number {
    return this.quads.length;
  }

  getQuads(
    subject: RdfTerm | null,
    predicate: RdfTerm | null,
    object: RdfTerm | null,
    graph: RdfTerm | null,
  ): Quad[] {
    return this.quads.filter(
      (quad) =>
        (!subject || quad.subject.equals(subject)) &&
        (!predicate || quad.predicate.equals(predicate)) &&
        (!object || quad.object.equals(object)) &&
        (!graph || quad.graph.equals(graph)),
    );
  }
}

export function parseSnapshot(source: string): BrowserQuadStore {
  return new BrowserQuadStore(
    new Parser({ format: "N-Quads" }).parse(source) as Quad[],
  );
}

export function objectValues(
  quads: Quad[],
  subject: string,
  predicate: string,
): string[] {
  return quads
    .filter(
      (quad) =>
        quad.subject.value === subject && quad.predicate.value === predicate,
    )
    .map((quad) => quad.object.value);
}

export function subjectsOfType(quads: Quad[], type: string): string[] {
  return [
    ...new Set(
      quads
        .filter(
          (quad) =>
            quad.predicate.value ===
              "http://www.w3.org/1999/02/22-rdf-syntax-ns#type" &&
            quad.object.value === type,
        )
        .map((quad) => quad.subject.value),
    ),
  ].sort();
}
