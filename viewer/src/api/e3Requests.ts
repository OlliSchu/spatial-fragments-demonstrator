import type { Term } from "@rdfjs/types";
import { Parser, Writer } from "n3";

import {
  redactSnapshot,
  type E3Exchange,
  type SessionCommitDto,
} from "../domain/e3Exchange.js";

/**
 * The requests of the E3 workflow, and what each request wrote to the graph.
 *
 * E3 is run by hand. The user sends one BCF API request at a time. After a
 * request, the session asks the graph gateway for the commits that came after
 * the last one it saw (`GET /mutations?after=<sequence>`). The commits carry
 * the triples that the request added and removed, so the user can read what
 * the BCF service wrote: the domain triples, the reifiers, and the activity.
 *
 * This module has no DOM. `e3Workflow.ts` shows its results.
 */

export interface E3Endpoints {
  /** The BCF API root, for example `/bcf-api/bcf/3.0`. */
  bcfRoot: string;
  /** `GET /mutations` of the gateway. */
  mutations: string;
  /** `/sparql` of the gateway. */
  sparql: string;
}

export class E3RequestError extends Error {
  override readonly name = "E3RequestError";

  constructor(
    message: string,
    readonly exchange?: E3Exchange,
  ) {
    super(message);
  }
}

/** The header that names the user of a request. */
export function bearer(user: string | undefined): Record<string, string> {
  return user ? { authorization: `Bearer ${user}` } : {};
}

/**
 * The requests of one workflow session.
 *
 * `sync` reads the newest sequence of the gateway session, so that the list of
 * requests starts empty also after other clients wrote to the gateway.
 */
export class E3Session {
  private lastSequence = -1;
  private nextId = 1;

  constructor(
    private readonly endpoints: E3Endpoints,
    private readonly fetchImplementation: typeof fetch = (...args) =>
      fetch(...args),
  ) {}

  async sync(): Promise<number> {
    const commits = await this.commitsAfter(-1);
    this.lastSequence = commits.at(-1)?.sequence ?? -1;
    return commits.length;
  }

  private async commitsAfter(sequence: number): Promise<SessionCommitDto[]> {
    const response = await this.fetchImplementation(
      `${this.endpoints.mutations}?after=${sequence}`,
      { cache: "no-store" },
    );
    if (!response.ok) {
      throw new E3RequestError(
        `GET /mutations answered ${response.status}. The graph gateway must keep its writes in memory.`,
      );
    }
    return ((await response.json()) as { commits: SessionCommitDto[] }).commits;
  }

  /** The commits since the last request, and the new last sequence. */
  private async newCommits(): Promise<SessionCommitDto[]> {
    const commits = await this.commitsAfter(this.lastSequence);
    this.lastSequence = commits.at(-1)?.sequence ?? this.lastSequence;
    return commits;
  }

  /** Sends a BCF API request and reads the commits that it caused. */
  async send(
    method: E3Exchange["method"],
    path: string,
    options: { user?: string; body?: unknown } = {},
  ): Promise<E3Exchange> {
    const startedAt = new Date().toISOString();
    const response = await this.fetchImplementation(
      `${this.endpoints.bcfRoot}${path}`,
      {
        method,
        headers: {
          accept: "application/json",
          ...(options.body === undefined
            ? {}
            : { "content-type": "application/json" }),
          ...bearer(options.user),
        },
        ...(options.body === undefined
          ? {}
          : { body: JSON.stringify(options.body) }),
      },
    );
    const text = await response.text();
    let responseBody: unknown = text;
    try {
      responseBody = text ? JSON.parse(text) : undefined;
    } catch {
      // A body that is not JSON stays text.
    }
    const exchange: E3Exchange = {
      id: this.nextId++,
      method,
      path,
      ...(options.user ? { user: options.user } : {}),
      ...(options.body === undefined
        ? {}
        : { requestBody: redactSnapshot(options.body) }),
      status: response.status,
      responseBody,
      startedAt,
      finishedAt: new Date().toISOString(),
      commits: method === "GET" ? [] : await this.newCommits(),
    };
    if (!response.ok) {
      const message =
        (responseBody as { message?: string } | undefined)?.message ??
        `${method} ${path} answered ${response.status}.`;
      throw new E3RequestError(message, exchange);
    }
    return exchange;
  }

  /** Reads bytes from the BCF API, for example a `.bcfzip`. */
  async bytes(path: string): Promise<Blob> {
    const response = await this.fetchImplementation(
      `${this.endpoints.bcfRoot}${path}`,
    );
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as {
        message?: string;
      };
      throw new E3RequestError(
        body.message ?? `GET ${path} answered ${response.status}.`,
      );
    }
    return response.blob();
  }

  /** Runs a CONSTRUCT query on the gateway. Gives the graph as N-Quads. */
  async construct(query: string): Promise<string> {
    const response = await this.fetchImplementation(this.endpoints.sparql, {
      method: "POST",
      headers: {
        "content-type": "application/sparql-query",
        accept: "application/n-quads",
      },
      body: query,
    });
    const text = await response.text();
    if (!response.ok) {
      throw new E3RequestError(
        `The query answered ${response.status}: ${text}`,
      );
    }
    return text;
  }

  /** Runs a SELECT query on the gateway. */
  async select(
    query: string,
  ): Promise<Array<Record<string, { type: string; value: string }>>> {
    const response = await this.fetchImplementation(this.endpoints.sparql, {
      method: "POST",
      headers: {
        "content-type": "application/sparql-query",
        accept: "application/sparql-results+json",
      },
      body: query,
    });
    if (!response.ok) {
      throw new E3RequestError(
        `The query answered ${response.status}: ${await response.text()}`,
      );
    }
    return (
      (await response.json()) as {
        results: {
          bindings: Array<Record<string, { type: string; value: string }>>;
        };
      }
    ).results.bindings;
  }
}

/** The prefixes of the Turtle that the E3 tab shows. */
const TURTLE_PREFIXES: Record<string, string> = {
  bcf: "http://localhost:4000/scene/bcf/",
  scene: "http://localhost:4000/scene/",
  id: "http://localhost:4000/id/",
  bcfOWL: "https://w3id.org/bcfOWL#",
  dcterms: "http://purl.org/dc/terms/",
  prov: "http://www.w3.org/ns/prov#",
  rdf: "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
  rdfs: "http://www.w3.org/2000/01/rdf-schema#",
  schema: "http://schema.org/",
  sosa: "http://www.w3.org/ns/sosa/",
  spot: "https://w3id.org/spot#",
  xsd: "http://www.w3.org/2001/XMLSchema#",
};

/**
 * N-Quads as Turtle with short prefixes, for a reader. The triples keep the
 * order of the source. An empty graph gives an empty string.
 */
export function nquadsToTurtle(nquads: string): Promise<string> {
  const quads = new Parser({ format: "N-Quads" }).parse(nquads);
  if (quads.length === 0) return Promise.resolve("");
  // Only the prefixes that the graph uses, so a short graph has a short head.
  const iris = new Set<string>();
  const collect = (term: Term): void => {
    if (term.termType === "NamedNode") iris.add(term.value);
    if (term.termType === "Literal") iris.add(term.datatype.value);
    if (term.termType === "Quad") {
      collect(term.subject);
      collect(term.predicate);
      collect(term.object);
    }
  };
  for (const quad of quads) collect(quad);
  const prefixes = Object.fromEntries(
    Object.entries(TURTLE_PREFIXES).filter(([, namespace]) =>
      [...iris].some(
        (iri) =>
          iri.startsWith(namespace) &&
          !/[/#]/u.test(iri.slice(namespace.length)),
      ),
    ),
  );
  const writer = new Writer({ prefixes });
  writer.addQuads(quads);
  return new Promise((resolve, reject) =>
    writer.end((error, result: string) =>
      error ? reject(error) : resolve(result),
    ),
  );
}
