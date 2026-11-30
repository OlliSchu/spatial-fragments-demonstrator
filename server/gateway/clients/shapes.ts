/** Reads the SHACL shapes and the bcfOWL ontology for the mutation pipeline. */
import { readFile } from "node:fs/promises";

export interface ShapeSources {
  shapes: string;
  ontology: string;
}

/** The Turtle text of the shapes and of the ontology. */
export async function readShapeSources(input: {
  shapesPath: string;
  ontologyPath: string;
}): Promise<ShapeSources> {
  return {
    shapes: await readFile(input.shapesPath, "utf8"),
    ontology: await readFile(input.ontologyPath, "utf8"),
  };
}
