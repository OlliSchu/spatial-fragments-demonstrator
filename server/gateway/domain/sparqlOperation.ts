import { Parser } from "@traqula/parser-sparql-1-2";

const parser = new Parser();
const QUERY_FORMS = new Set(["ask", "construct", "describe", "select"]);

export class SparqlProtocolError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "SparqlProtocolError";
  }
}

export type SparqlOperation =
  | { kind: "query"; form: "ask" | "construct" | "describe" | "select" }
  | { kind: "update" };

export function classifySparqlOperation(source: string): SparqlOperation {
  if (!source.trim()) {
    throw new SparqlProtocolError("The SPARQL operation is empty", 400);
  }

  let parsed: unknown;
  try {
    parsed = parser.parse(source);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new SparqlProtocolError(
      `The SPARQL operation is invalid: ${message}`,
      400,
    );
  }

  const operation = parsed as { type?: unknown; subType?: unknown };
  if (operation.type === "update") {
    return { kind: "update" };
  }
  if (
    operation.type === "query" &&
    typeof operation.subType === "string" &&
    QUERY_FORMS.has(operation.subType)
  ) {
    return {
      kind: "query",
      form: operation.subType as "ask" | "construct" | "describe" | "select",
    };
  }
  throw new SparqlProtocolError("The SPARQL operation is not supported", 400);
}
