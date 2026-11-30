/**
 * One request of the E3 workflow, folded. Its body shows the JSON of the API
 * or the graph. The graph of a write is its commits. The graph of a read is
 * `graph`, which the step reads right after the request, so it is the graph
 * that the BCF service read.
 */
import {
  clockTime,
  exchangeSummary,
  type E3Exchange,
} from "../../domain/e3Exchange.js";
import { button, make } from "../../lib/dom.js";
import { codeBlock, fillCode, tokenizeTurtle } from "../codeView.js";
import { jsonBlock, linked, pre } from "./elements.js";

/** What a request shows: the JSON of the API, or the triples in the graph. */
export type ExchangeView = "json" | "graph";

/** The triples that a read comes from, as Turtle. */
export interface GraphOfRead {
  query: string;
  turtle: Promise<string>;
}

/**
 * The view of every request. A switch in one request changes all of them.
 */
export class ExchangeViews {
  private view: ExchangeView = "json";
  private readonly entries = new Set<{
    entry: HTMLElement;
    render: () => void;
  }>();

  get current(): ExchangeView {
    return this.view;
  }

  set(next: ExchangeView): void {
    this.view = next;
    for (const item of [...this.entries]) {
      if (item.entry.isConnected) item.render();
      else this.entries.delete(item);
    }
  }

  register(entry: HTMLElement, render: () => void): void {
    this.entries.add({ entry, render });
  }
}

/** The commits of a write, as the triples that each one added and removed. */
function commitsOf(exchange: E3Exchange): HTMLElement[] {
  return exchange.commits.flatMap((commit) => [
    linked(
      "h4",
      undefined,
      `Commit ${commit.sequence} · ${clockTime(commit.committedAt)} · `,
      commit.actorIri,
    ),
    ...(commit.activityIri
      ? [linked("p", "evaluation-note", "Activity: ", commit.activityIri)]
      : []),
    make("h5", undefined, `Added: ${commit.addedQuadCount} triples`),
    commit.delta
      ? codeBlock(commit.delta, "turtle", "e3-code e3-added")
      : pre("(none)", "e3-code e3-added"),
    ...(commit.retraction
      ? [
          make("h5", undefined, `Removed: ${commit.removedQuadCount} triples`),
          codeBlock(commit.retraction, "turtle", "e3-code e3-removed"),
        ]
      : []),
  ]);
}

function jsonOf(exchange: E3Exchange): HTMLElement[] {
  return [
    ...(exchange.requestBody === undefined
      ? []
      : [make("h4", undefined, "Request"), jsonBlock(exchange.requestBody)]),
    make("h4", undefined, `Response ${exchange.status}`),
    jsonBlock(exchange.responseBody),
  ];
}

/** The triples that a read comes from. They arrive later, so a placeholder waits. */
function graphOf(graph: GraphOfRead): HTMLElement[] {
  const code = pre("Reading the graph…");
  graph.turtle.then(
    (turtle) => {
      if (turtle) fillCode(code, tokenizeTurtle(turtle));
      else code.textContent = "(no triples)";
    },
    (error: unknown) => {
      code.replaceWith(
        make(
          "p",
          "evaluation-error",
          error instanceof Error ? error.message : String(error),
        ),
      );
    },
  );
  return [make("h4", undefined, `In the graph (${graph.query})`), code];
}

function bodyOf(
  exchange: E3Exchange,
  view: ExchangeView,
  graph: GraphOfRead | undefined,
): HTMLElement[] {
  if (view === "json") return jsonOf(exchange);
  if (exchange.commits.length > 0) return commitsOf(exchange);
  if (!graph) {
    return [make("p", "evaluation-note", "The request changed no triple.")];
  }
  return graphOf(graph);
}

export function renderExchange(
  exchange: E3Exchange,
  views: ExchangeViews,
  graph?: GraphOfRead,
): HTMLElement {
  const entry = make("details", "e3-exchange");
  entry.append(
    make(
      "summary",
      undefined,
      `${clockTime(exchange.finishedAt)} · ${exchangeSummary(exchange)}`,
    ),
  );
  const switcher = make("div", "e3-view-switch");
  switcher.setAttribute("role", "group");
  switcher.setAttribute("aria-label", "Show");
  const jsonButton = button("JSON of the API");
  const graphButton = button("Graph (Turtle)");
  jsonButton.addEventListener("click", () => views.set("json"));
  graphButton.addEventListener("click", () => views.set("graph"));
  switcher.append(jsonButton, graphButton);
  const body = make("div");
  entry.append(switcher, body);
  const render = (): void => {
    jsonButton.setAttribute("aria-pressed", String(views.current === "json"));
    graphButton.setAttribute("aria-pressed", String(views.current === "graph"));
    body.replaceChildren(...bodyOf(exchange, views.current, graph));
  };
  render();
  views.register(entry, render);
  return entry;
}
