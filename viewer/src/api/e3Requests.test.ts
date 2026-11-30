import assert from "node:assert/strict";
import test from "node:test";

import {
  exchangeSummary,
  redactSnapshot,
  type SessionCommitDto,
} from "../domain/e3Exchange.js";
import { E3RequestError, E3Session, nquadsToTurtle } from "./e3Requests.js";

const endpoints = {
  bcfRoot: "/bcf",
  mutations: "/graph/mutations",
  sparql: "/graph/sparql",
};

function commit(sequence: number): SessionCommitDto {
  return {
    sequence,
    committedAt: "2026-10-18T10:00:00.000Z",
    resourceIri: "http://example.org/topic",
    activityIri: `http://example.org/activity-${sequence}`,
    actorIri: "http://example.org/anna",
    delta: `<http://example.org/topic> <http://example.org/p> "${sequence}" .`,
    retraction: "",
    addedQuadCount: 3,
    removedQuadCount: 0,
  };
}

/** A fetch that answers BCF requests and serves a growing session log. */
function fakeGateway() {
  const commits: SessionCommitDto[] = [commit(0)];
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImplementation = (async (input: string, init?: RequestInit) => {
    const url = String(input);
    requests.push({ url, ...(init ? { init } : {}) });
    if (url.startsWith("/graph/mutations")) {
      const after = Number(new URL(url, "http://x").searchParams.get("after"));
      return Response.json({
        commits: commits.filter((item) => item.sequence > after),
      });
    }
    if (url === "/bcf/projects/p/topics" && init?.method === "POST") {
      commits.push(commit(commits.length));
      return Response.json({ guid: "t1", title: "A topic" }, { status: 201 });
    }
    if (url === "/bcf/projects/p/topics/t1" && init?.method === "PUT") {
      return Response.json({ message: "Not a user." }, { status: 401 });
    }
    return Response.json([]);
  }) as typeof fetch;
  return { fetchImplementation, requests, commits };
}

test("a write is recorded with the commits that came after the last request", async () => {
  const gateway = fakeGateway();
  const session = new E3Session(endpoints, gateway.fetchImplementation);
  assert.equal(await session.sync(), 1, "one commit was there before");

  const exchange = await session.send("POST", "/projects/p/topics", {
    user: "reviewer@example.org",
    body: { title: "A topic" },
  });
  assert.equal(exchange.status, 201);
  assert.deepEqual(
    exchange.commits.map((item) => item.sequence),
    [1],
    "only the commit of this request",
  );

  const sent = gateway.requests.find(
    (request) => request.url === "/bcf/projects/p/topics",
  );
  assert.equal(
    (sent?.init?.headers as Record<string, string>).authorization,
    "Bearer reviewer@example.org",
  );
});

test("a read reads no commits", async () => {
  const gateway = fakeGateway();
  const session = new E3Session(endpoints, gateway.fetchImplementation);
  const exchange = await session.send("GET", "/projects/p/topics");
  assert.deepEqual(exchange.commits, []);
  assert.equal(
    gateway.requests.filter((request) => request.url.includes("mutations"))
      .length,
    0,
  );
});

test("a refused write throws with its exchange", async () => {
  const gateway = fakeGateway();
  const session = new E3Session(endpoints, gateway.fetchImplementation);
  await assert.rejects(
    session.send("PUT", "/projects/p/topics/t1", {
      user: "stranger",
      body: { topic_status: "Closed" },
    }),
    (error: unknown) =>
      error instanceof E3RequestError &&
      error.message === "Not a user." &&
      error.exchange?.status === 401,
  );
});

test("a snapshot is shown by its length, not by its base64", () => {
  assert.deepEqual(
    redactSnapshot({
      perspective_camera: { field_of_view: 60 },
      snapshot: { snapshot_type: "png", snapshot_data: "QUJD" },
    }),
    {
      perspective_camera: { field_of_view: 60 },
      snapshot: {
        snapshot_type: "png",
        snapshot_data: "<4 characters of base64>",
      },
    },
  );
  assert.deepEqual(redactSnapshot({ title: "x" }), { title: "x" });
});

test("the summary names the request, the user, and the triples", () => {
  const exchange = {
    id: 1,
    method: "PUT" as const,
    path: "/projects/p/topics/t1",
    user: "reviewer@example.org",
    status: 200,
    startedAt: "",
    finishedAt: "",
    commits: [{ ...commit(2), addedQuadCount: 4, removedQuadCount: 1 }],
  };
  assert.equal(
    exchangeSummary(exchange),
    "PUT /projects/p/topics/t1 · 200 · as reviewer@example.org · +4 −1 triples",
  );
  assert.equal(
    exchangeSummary({ ...exchange, commits: [] }),
    "PUT /projects/p/topics/t1 · 200 · as reviewer@example.org · no change of the graph",
  );
});

test("a CONSTRUCT result is shown as Turtle with short prefixes", async () => {
  const turtle = await nquadsToTurtle(
    [
      '<http://localhost:4000/scene/bcf/topic_1> <http://purl.org/dc/terms/title> "Crack" .',
      '<http://localhost:4000/scene/bcf/reifier_1> <http://www.w3.org/1999/02/22-rdf-syntax-ns#reifies> <<( <http://localhost:4000/scene/bcf/topic_1> <http://purl.org/dc/terms/title> "Crack" )>> .',
    ].join("\n"),
  );
  assert.match(turtle, /bcf:topic_1 dcterms:title "Crack"/u);
  assert.match(
    turtle,
    /bcf:reifier_1 rdf:reifies <<\(bcf:topic_1 dcterms:title "Crack"\)>>/u,
  );
  assert.doesNotMatch(turtle, /@prefix sosa:/u);
  assert.equal(await nquadsToTurtle(""), "");
});
