import type { SparqlJsonBindings } from "../lib/sparql/index.js";

import type { EndpointConfiguration } from "./endpoints.js";

export class EvaluationQueryError extends Error {
  override readonly name = "EvaluationQueryError";
}

export type EvaluationAnswer =
  | { kind: "bindings"; result: SparqlJsonBindings }
  | { kind: "boolean"; value: boolean };

/** The query forms that the evaluation mode can show. */
const READ_FORMS = /^(SELECT|ASK)$/i;

/**
 * The first keyword of a query after its prologue: SELECT, ASK, CONSTRUCT,
 * DESCRIBE, or an update keyword. Comments, BASE, PREFIX, and IRIs are
 * skipped.
 */
export function queryForm(query: string): string | undefined {
  const body = query
    .replace(/<[^>\s]*>/g, " ")
    .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, " ")
    .replace(/#[^\n]*/g, " ")
    .replace(/\b(?:BASE|PREFIX\s+[\w.-]*:)\s*/gi, " ");
  return body.match(/[A-Za-z]+/)?.[0]?.toUpperCase();
}

/**
 * Sends the queries of the evaluation mode to the gateway's `/sparql`.
 *
 * The request always declares a query (`application/sparql-query`) and never
 * names an actor, so the gateway does not treat it as an update. A query form
 * other than SELECT or ASK is refused before it is sent: the panel can show
 * only a table or a yes/no answer, and an update keyword never leaves the
 * browser.
 */
export class EvaluationQueryClient {
  constructor(private readonly endpoints: EndpointConfiguration) {}

  async run(query: string, signal?: AbortSignal): Promise<EvaluationAnswer> {
    const form = queryForm(query);
    if (!form || !READ_FORMS.test(form)) {
      throw new EvaluationQueryError(
        form
          ? `The evaluation mode runs SELECT and ASK queries only. This query starts with ${form}.`
          : "The query is empty.",
      );
    }
    let response: Response;
    try {
      response = await fetch(this.endpoints.sparql, {
        method: "POST",
        headers: {
          "content-type": "application/sparql-query",
          accept: "application/sparql-results+json",
        },
        body: query,
        ...(signal ? { signal } : {}),
      });
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError")
        throw cause;
      throw new EvaluationQueryError(
        `The graph at ${this.endpoints.sparql} is unavailable: ${
          cause instanceof Error ? cause.message : String(cause)
        }`,
      );
    }
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      throw new EvaluationQueryError(
        body.error ?? `The query failed with status ${response.status}.`,
      );
    }
    const answer = (await response.json()) as
      SparqlJsonBindings | { boolean: boolean };
    return "boolean" in answer
      ? { kind: "boolean", value: answer.boolean }
      : { kind: "bindings", result: answer };
  }
}
