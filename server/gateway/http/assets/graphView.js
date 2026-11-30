// The client of the graph view. It has no dependencies, so the gateway can
// serve it as three static files: this one, the drawing, and the force layout. The colors
// come from the design tokens in the page style: this script only names the
// CSS variables, and resolves them once for the canvas.

import { drawGraph } from "./graph-render.js";
import { radius, step } from "./force-layout.js";

/** The accents in the order the legend groups receive them. */
const GROUP_COLORS = [
  "var(--accent-blue)",
  "var(--accent-green)",
  "var(--accent-red)",
  "var(--accent-blue-soft)",
  "var(--accent-green-soft)",
  "var(--accent-red-soft)",
];
const FALLBACK_COLOR = "var(--accent-neutral)";

/** Up to this many visible nodes, every label shows. */
const FEW_NODES = 40;
/** Above this zoom factor every label shows. */
const LABEL_ZOOM = 1.4;

const page = {
  canvas: document.querySelector("canvas.graph"),
  legend: document.querySelector(".legend"),
  status: document.querySelector(".status"),
  details: document.querySelector("aside.details"),
  search: document.querySelector(".search input"),
  results: document.querySelector(".search ul"),
  focusBar: document.querySelector(".focus-bar"),
  groupBar: document.querySelector(".group-bar"),
  depth: document.querySelector(".focus-bar select"),
  provenanceToggle: document.querySelector('[data-action="provenance"]'),
  dataPath: document.querySelector('link[rel="alternate"]').href,
};
page.context = page.canvas.getContext("2d");

const state = {
  nodes: [],
  links: [],
  byId: new Map(),
  /** For each node id, the links that touch it. */
  adjacency: new Map(),
  linkById: new Map(),
  /** For each reifier id, the change it records. */
  changeByReifier: new Map(),
  groups: [],
  colorByGroup: new Map(),
  hiddenGroups: new Set(),
  /** True when the reifiers and their activities are on the canvas. */
  provenance: false,
  focus: undefined,
  depth: 2,
  selected: undefined,
  hovered: undefined,
  visibleNodes: [],
  visibleLinks: [],
  /** The dashed lines from a reifier to the statement it describes. */
  visibleTethers: [],
  /** The node that the highlight is around, and what it lights up. */
  highlight: { anchor: undefined, near: new Set(), links: new Set() },
  /** When the halo of the selected node started to pulse. */
  pulseStart: 0,
  view: { x: 0, y: 0, k: 1 },
  /** The size of the canvas in CSS pixels, and the device pixel ratio. */
  size: { width: 0, height: 0, ratio: 1 },
  alpha: 0,
  frame: 0,
  renderFrame: 0,
};

/**
 * The colors and fonts of the canvas. A canvas cannot read CSS variables, so
 * the design tokens are resolved once, through a probe element.
 */
const paint = {};

function resolveColor(value) {
  const probe = document.createElement("span");
  probe.style.color = value;
  probe.hidden = true;
  document.body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
}

function resolvePaint() {
  const tokens = {
    background: "--bg",
    line: "--line-strong",
    ink: "--ink",
    muted: "--text-muted",
    subtle: "--text-subtle",
    rim: "--surface-raised",
    highlight: "--highlight",
  };
  for (const [name, token] of Object.entries(tokens)) {
    paint[name] = resolveColor(`var(${token})`);
  }
  paint.fill = new Map(
    [...state.colorByGroup].map(([group, color]) => [
      group,
      resolveColor(color),
    ]),
  );
  paint.fallback = resolveColor(FALLBACK_COLOR);
  const root = getComputedStyle(document.documentElement);
  paint.sans = getComputedStyle(document.body).fontFamily;
  paint.mono = root.getPropertyValue("--mono").trim() || "monospace";
}

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

function html(tag, properties = {}, children = []) {
  const node = document.createElement(tag);
  Object.assign(node, properties);
  node.append(...children);
  return node;
}

// ---------------------------------------------------------------------------
// Data

async function load() {
  const response = await fetch(page.dataPath, {
    headers: { accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(`The graph data answered ${response.status}`);
  }
  const data = await response.json();

  state.groups = data.groups;
  data.groups.forEach((group, index) => {
    state.colorByGroup.set(
      group.name,
      // A group with a description is a catch-all, not a vocabulary.
      group.description
        ? FALLBACK_COLOR
        : (GROUP_COLORS[index] ?? FALLBACK_COLOR),
    );
  });

  // Nodes start on a sunflower spiral. It is deterministic, so the same
  // dataset always settles into the same picture.
  const golden = Math.PI * (3 - Math.sqrt(5));
  // Every node gets the same properties in the same order. The layout reads
  // them in a hot loop, and objects of one shape keep that loop fast.
  state.nodes = data.nodes.map((node, index) => ({
    id: node.id,
    label: node.label,
    shortLabel:
      node.label.length > 32 ? `${node.label.slice(0, 31)}…` : node.label,
    compact: node.compact,
    types: node.types,
    group: node.group,
    local: node.local,
    properties: node.properties,
    role: node.role,
    history: node.history,
    reifies: node.reifies,
    degree: 0,
    x: Math.sqrt(index + 0.5) * 18 * Math.cos(index * golden),
    y: Math.sqrt(index + 0.5) * 18 * Math.sin(index * golden),
    vx: 0,
    vy: 0,
    fixed: false,
    screenX: 0,
    screenY: 0,
    screenRadius: 0,
  }));
  state.byId = new Map(state.nodes.map((node) => [node.id, node]));
  state.adjacency = new Map(state.nodes.map((node) => [node.id, []]));
  state.links = data.links
    .filter(
      (link) => state.byId.has(link.source) && state.byId.has(link.target),
    )
    .map((link) => {
      const resolved = {
        ...link,
        source: state.byId.get(link.source),
        target: state.byId.get(link.target),
      };
      // A former version does not make a node bigger.
      if (!link.ghost) {
        resolved.source.degree += 1;
        resolved.target.degree += 1;
      }
      state.linkById.set(link.id, resolved);
      state.adjacency.get(link.source).push(resolved);
      if (link.source !== link.target) {
        state.adjacency.get(link.target).push(resolved);
      }
      return resolved;
    });

  for (const node of state.nodes) {
    for (const change of node.history ?? []) {
      state.changeByReifier.set(change.reifier, {
        ...change,
        subject: node.id,
      });
    }
  }

  document.querySelector('[data-count="nodes"]').textContent =
    state.nodes.length.toLocaleString("en");
  document.querySelector('[data-count="links"]').textContent =
    state.links.length.toLocaleString("en");

  renderLegend();
}

// ---------------------------------------------------------------------------
// Visible subgraph

/** True when the node can show at the current provenance setting. */
function eligible(node) {
  return !node.role || state.provenance;
}

function linkShown(link) {
  return !link.ghost || state.provenance;
}

/**
 * The nodes that a tether connects to this node: the reifiers of its history,
 * or, for a reifier, the subject and the object of its statement. They count
 * as neighbors only while provenance shows.
 */
function historyNeighbors(node) {
  if (!state.provenance) return [];
  const result = [];
  for (const change of node.history ?? []) {
    const reifier = state.byId.get(change.reifier);
    if (reifier) result.push(reifier);
  }
  if (node.reifies) {
    const link = node.reifies.link && state.linkById.get(node.reifies.link);
    if (link) result.push(link.source, link.target);
    else if (state.byId.has(node.reifies.subject)) {
      result.push(state.byId.get(node.reifies.subject));
    }
  }
  return result;
}

function computeVisible() {
  const shown = (node) => eligible(node) && !state.hiddenGroups.has(node.group);
  let nodes = state.nodes.filter(shown);

  const focus = state.focus && state.byId.get(state.focus);
  if (focus) {
    // A breadth-first walk in both directions, because a reader asks "what is
    // around this" rather than "what does this point at".
    const reached = new Set([focus.id]);
    let frontier = [focus];
    for (let step = 0; step < state.depth; step += 1) {
      const next = [];
      for (const node of frontier) {
        const others = state.adjacency
          .get(node.id)
          .filter(linkShown)
          .map((link) => (link.source === node ? link.target : link.source))
          .concat(historyNeighbors(node));
        for (const other of others) {
          if (!reached.has(other.id) && (shown(other) || other === focus)) {
            reached.add(other.id);
            next.push(other);
          }
        }
      }
      frontier = next;
    }
    nodes = state.nodes.filter((node) => reached.has(node.id));
  }

  const ids = new Set(nodes.map((node) => node.id));
  state.visibleNodes = nodes;
  state.visibleLinks = state.links.filter(
    (link) =>
      linkShown(link) && ids.has(link.source.id) && ids.has(link.target.id),
  );

  // A reifier hangs off the middle of the link it describes. A type or a
  // literal value has no link, so its reifier hangs off the subject instead.
  const shownLinks = new Set(state.visibleLinks);
  state.visibleTethers = [];
  if (state.provenance) {
    for (const node of nodes) {
      if (!node.reifies) continue;
      const link = node.reifies.link && state.linkById.get(node.reifies.link);
      if (link && shownLinks.has(link)) {
        state.visibleTethers.push({ reifier: node, link });
      } else if (ids.has(node.reifies.subject)) {
        state.visibleTethers.push({
          reifier: node,
          anchor: state.byId.get(node.reifies.subject),
        });
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Drawing
//
// The graph is drawn on one canvas. A frame costs a few draw calls per node
// and link, and the browser has no elements to style or lay out. Lines, text,
// and badges keep one size on screen. Only the circles grow with the zoom.

/** Runs after the visible subgraph changes. */
function draw() {
  page.status.hidden = state.visibleNodes.length > 0;
  if (!page.status.hidden) {
    page.status.textContent = "No resources match the current filters.";
  }
  updateHighlight();
}

/** Draws the next frame, once, however often it is asked for. */
function requestRender() {
  if (state.renderFrame) return;
  state.renderFrame = requestAnimationFrame(() => {
    state.renderFrame = 0;
    render();
  });
}

/** Matches the drawing buffer to the size of the canvas on the screen. */
function resize() {
  const box = page.canvas.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  state.size = { width: box.width, height: box.height, ratio };
  page.canvas.width = Math.max(1, Math.round(box.width * ratio));
  page.canvas.height = Math.max(1, Math.round(box.height * ratio));
}

function isZoomed() {
  // A small picture has room for every label, at any zoom.
  return state.view.k >= LABEL_ZOOM || state.visibleNodes.length <= FEW_NODES;
}

function render() {
  cancelAnimationFrame(state.renderFrame);
  state.renderFrame = 0;
  const pulsing = drawGraph(page.context, state, paint, {
    zoomed: isZoomed(),
    reducedMotion: reducedMotion.matches,
  });
  if (pulsing) requestRender();
}

function applyView() {
  requestRender();
}

function fit() {
  const nodes = state.visibleNodes;
  if (nodes.length === 0) return;
  const { width, height } = state.size;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    minX = Math.min(minX, node.x);
    minY = Math.min(minY, node.y);
    maxX = Math.max(maxX, node.x);
    maxY = Math.max(maxY, node.y);
  }
  const padding = 60;
  const k = Math.min(
    2.5,
    (width - padding * 2) / Math.max(1, maxX - minX),
    (height - padding * 2) / Math.max(1, maxY - minY),
  );
  state.view = {
    k,
    x: width / 2 - ((minX + maxX) / 2) * k,
    y: height / 2 - ((minY + maxY) / 2) * k,
  };
  applyView();
}

function centerOn(node) {
  const { width, height } = state.size;
  // Close enough that the labels of the neighbors show.
  const k = Math.max(state.view.k, LABEL_ZOOM);
  state.view = {
    k,
    x: width / 2 - node.x * k,
    y: height / 2 - node.y * k,
  };
  applyView();
}

// ---------------------------------------------------------------------------
// Force layout
//
// The forces are in force-layout.js. This part runs them: in animation
// frames while the layout moves, and all at once before the first paint.

function tick() {
  step(
    {
      nodes: state.visibleNodes,
      links: state.visibleLinks,
      tethers: state.visibleTethers,
    },
    state.alpha,
  );
  state.alpha *= 0.985;
}

function run() {
  cancelAnimationFrame(state.frame);
  const frame = () => {
    tick();
    render();
    if (state.alpha > 0.01) {
      state.frame = requestAnimationFrame(frame);
    }
  };
  state.frame = requestAnimationFrame(frame);
}

function reheat(alpha = 0.5) {
  state.alpha = Math.max(state.alpha, alpha);
  run();
}

/** Lets the layout settle before the first paint, so the page opens calm. */
function settle(ticks) {
  state.alpha = 1;
  for (let index = 0; index < ticks; index += 1) {
    tick();
  }
}

// ---------------------------------------------------------------------------
// Selection and highlight

function neighbors(node) {
  const near = new Set([node]);
  const links = new Set();
  for (const link of state.adjacency.get(node.id)) {
    if (!linkShown(link)) continue;
    near.add(link.source);
    near.add(link.target);
    links.add(link);
  }
  for (const other of historyNeighbors(node)) near.add(other);
  // The link a reifier describes lights up with it.
  const reified = node.reifies?.link && state.linkById.get(node.reifies.link);
  if (reified && state.provenance) links.add(reified);
  return { near, links };
}

function updateHighlight() {
  const anchor =
    (state.hovered && state.byId.get(state.hovered)) ??
    (state.selected && state.byId.get(state.selected));
  state.highlight = anchor
    ? { anchor, ...neighbors(anchor) }
    : { anchor: undefined, near: new Set(), links: new Set() };
  requestRender();
}

function select(id, { center = false } = {}) {
  if (id !== state.selected) state.pulseStart = performance.now();
  state.selected = id;
  const node = id && state.byId.get(id);
  if (node && !eligible(node)) {
    // A reifier or an activity only exists on the canvas with provenance.
    setProvenance(true);
  }
  if (node && center) {
    if (state.hiddenGroups.delete(node.group)) {
      // A search result in a hidden group would stay invisible.
      syncLegend();
      computeVisible();
      draw();
      reheat(0.3);
    }
    if (!state.visibleNodes.includes(node)) {
      // The node is outside the current neighborhood. Move the focus to it.
      setFocus(node.id);
    }
    centerOn(node);
  }
  updateHighlight();
  renderDetails(node);
  syncUrl();
}

function setFocus(id) {
  state.focus = id;
  const node = id && state.byId.get(id);
  page.focusBar.hidden = !node;
  if (node) {
    page.focusBar.querySelector("strong").textContent = node.label;
    node.fixed = false;
  }
  computeVisible();
  // A new neighborhood starts from the current positions, so the eye can
  // follow which nodes stayed.
  if (node) {
    const { x, y } = node;
    for (const other of state.visibleNodes) {
      other.x -= x;
      other.y -= y;
    }
  }
  draw();
  settle(120);
  fit();
  reheat(0.2);
  syncUrl();
}

// ---------------------------------------------------------------------------
// Detail panel

function linkButton(node) {
  const button = html("button", { type: "button", textContent: node.label });
  button.title = node.compact;
  button.addEventListener("click", () => select(node.id, { center: true }));
  return button;
}

function edgeList(rows) {
  return html(
    "ul",
    { className: "edges" },
    rows.map(([predicate, value]) =>
      html("li", {}, [
        html("span", { className: "predicate", textContent: predicate }),
        typeof value === "string"
          ? html("span", { className: "value", textContent: value })
          : value,
      ]),
    ),
  );
}

function renderDetails(node) {
  if (!node) {
    page.details.replaceChildren(...initialDetails);
    return;
  }

  const outgoing = [];
  const incoming = [];
  for (const link of state.adjacency.get(node.id)) {
    // A former version belongs to the change history, not to the links.
    if (link.ghost) continue;
    if (link.source === node) outgoing.push([link.predicate, link.target]);
    if (link.target === node && link.source !== node) {
      incoming.push([link.predicate, link.source]);
    }
  }
  const byPredicate = (left, right) =>
    left[0].localeCompare(right[0]) ||
    left[1].label.localeCompare(right[1].label);
  outgoing.sort(byPredicate);
  incoming.sort(byPredicate);

  const actions = html("div", { className: "actions" });
  if (node.local) {
    actions.append(
      html("a", { href: node.id, textContent: "Open resource page" }),
    );
  } else if (!node.id.startsWith("_:")) {
    actions.append(
      html("a", {
        href: node.id,
        textContent: "Open external IRI",
        rel: "noopener",
      }),
    );
  }
  const groupButton = html("button", {
    type: "button",
    textContent: isOnlyGroup(node.group)
      ? "Show all groups"
      : `Isolate group ${node.group}`,
  });
  groupButton.addEventListener("click", () =>
    isOnlyGroup(node.group) ? showAllGroups() : isolateGroup(node.group),
  );
  actions.append(groupButton);
  if (state.focus !== node.id) {
    const focus = html("button", {
      type: "button",
      className: "primary",
      textContent: "Show neighborhood",
    });
    focus.addEventListener("click", () => setFocus(node.id));
    actions.append(focus);
  }

  const children = [
    html("h3", { textContent: node.label }),
    html("div", { className: "identifier", textContent: node.id }),
  ];
  if (node.types.length) {
    children.push(
      html(
        "div",
        { className: "chips" },
        node.types.map((type) =>
          html("span", { className: "chip", textContent: type }),
        ),
      ),
    );
  }
  children.push(actions);
  const recorded = state.changeByReifier.get(node.id);
  if (recorded) {
    children.push(
      html("h2", { textContent: "Records a version of" }),
      changeList([recorded], { withSubject: true }),
    );
  }
  if (node.history?.length) {
    const heading = html("div", { className: "section-heading" }, [
      html("h2", { textContent: `Change history · ${node.history.length}` }),
    ]);
    if (!state.provenance) {
      const show = html("button", {
        type: "button",
        textContent: "Show on canvas",
      });
      show.addEventListener("click", () => setProvenance(true));
      heading.append(show);
    }
    children.push(heading, changeList(node.history));
  }
  if (node.properties.length) {
    children.push(
      html("h2", { textContent: "Values" }),
      edgeList(node.properties),
    );
  }
  if (outgoing.length) {
    children.push(
      html("h2", { textContent: `Links out · ${outgoing.length}` }),
      edgeList(
        outgoing.map(([predicate, other]) => [predicate, linkButton(other)]),
      ),
    );
  }
  if (incoming.length) {
    children.push(
      html("h2", { textContent: `Links in · ${incoming.length}` }),
      edgeList(
        incoming.map(([predicate, other]) => [predicate, linkButton(other)]),
      ),
    );
  }
  page.details.replaceChildren(...children);
  page.details.scrollTop = 0;
}

const initialDetails = [...page.details.childNodes];

function formatTime(time) {
  return time ? time.replace("T", " ").slice(0, 16) : "unknown time";
}

/** A button for a node, or plain text when the view has no such node. */
function termButton(id, fallback) {
  const node = id && state.byId.get(id);
  return node ? linkButton(node) : html("span", { textContent: fallback });
}

/**
 * Lists recorded versions, newest first. Each row says what the statement
 * was, whether it still holds, and when and by whom it was made.
 */
function changeList(changes, { withSubject = false } = {}) {
  return html(
    "ul",
    { className: "changes" },
    changes.map((change) => {
      const statement = html("div", { className: "statement" }, [
        ...(withSubject
          ? [termButton(change.subject, change.subject), " "]
          : []),
        html("span", { className: "predicate", textContent: change.predicate }),
        " ",
        termButton(change.node, change.value),
      ]);
      const meta = html("div", { className: "meta" }, [
        html("span", {
          className: change.current ? "state current" : "state superseded",
          textContent: change.current ? "current" : "superseded",
        }),
        html("time", {
          dateTime: change.time ?? "",
          textContent: formatTime(change.time),
        }),
        ...(change.agent ? ["by", termButton(change.agent, change.agent)] : []),
      ]);
      const reifier = state.byId.get(change.reifier);
      const record = html("button", {
        type: "button",
        className: "record",
        textContent: "record",
        title: `Show the reifier ${reifier?.compact ?? change.reifier}`,
      });
      record.addEventListener("click", () =>
        select(change.reifier, { center: true }),
      );
      meta.append(record);
      return html("li", { className: change.current ? "" : "superseded" }, [
        statement,
        meta,
      ]);
    }),
  );
}

/** Shows or hides the reifiers, their activities, and the former versions. */
function setProvenance(on) {
  if (state.provenance === on) return;
  state.provenance = on;
  page.provenanceToggle.setAttribute("aria-pressed", String(on));
  const selected = state.selected && state.byId.get(state.selected);
  if (!on && selected && !eligible(selected)) {
    state.selected = undefined;
  }
  // New nodes start beside the node they hang from, not on the spiral.
  if (on) {
    for (const node of state.nodes) {
      if (!node.reifies) continue;
      const subject = state.byId.get(node.reifies.subject);
      if (subject) {
        node.x = subject.x + (Math.random() - 0.5) * 30;
        node.y = subject.y + (Math.random() - 0.5) * 30;
      }
    }
  }
  renderLegend();
  computeVisible();
  draw();
  reheat(0.6);
  renderDetails(state.selected && state.byId.get(state.selected));
  syncUrl();
}

// ---------------------------------------------------------------------------
// Legend

function renderLegend() {
  const count = (group) =>
    group.count + (state.provenance ? group.provenanceCount : 0);
  page.legend.replaceChildren(
    ...state.groups
      .filter((group) => count(group) > 0)
      .map((group) => {
        const button = html("button", { type: "button" }, [
          html("span", { className: "swatch" }),
          html("span", { textContent: group.name }),
          html("span", {
            className: "count",
            textContent: String(count(group)),
          }),
        ]);
        button.querySelector(".swatch").style.background =
          state.colorByGroup.get(group.name);
        button.dataset.group = group.name;
        button.title = `${
          group.description ??
          `Resources typed with the ${group.name} vocabulary.`
        } Click to show only this group. Shift-click to add or remove it.`;
        button.addEventListener("click", (event) => {
          if (event.shiftKey || event.metaKey || event.ctrlKey) {
            toggleGroup(group.name);
          } else if (isOnlyGroup(group.name)) {
            // A second click on the isolated group brings the others back.
            showAllGroups();
          } else {
            isolateGroup(group.name);
          }
        });
        return button;
      }),
  );
  syncLegend();
}

/** The groups that show, in legend order. */
function shownGroups() {
  return state.groups
    .map((group) => group.name)
    .filter((name) => !state.hiddenGroups.has(name));
}

function isOnlyGroup(name) {
  const shown = shownGroups();
  return shown.length === 1 && shown[0] === name;
}

function isolateGroup(name) {
  state.hiddenGroups = new Set(
    state.groups.map((group) => group.name).filter((other) => other !== name),
  );
  applyGroups();
}

function showAllGroups() {
  state.hiddenGroups.clear();
  applyGroups();
}

function toggleGroup(name) {
  if (state.hiddenGroups.has(name)) state.hiddenGroups.delete(name);
  else state.hiddenGroups.add(name);
  applyGroups();
}

function applyGroups() {
  syncLegend();
  computeVisible();
  draw();
  settle(80);
  fit();
  reheat(0.3);
  if (state.selected) renderDetails(state.byId.get(state.selected));
  syncUrl();
}

/** Says which groups show while some are hidden, with a way back. */
function renderGroupBar() {
  const shown = shownGroups();
  const bar = page.groupBar;
  bar.hidden = state.hiddenGroups.size === 0;
  if (bar.hidden) return;
  const names =
    shown.length === 0
      ? "no group"
      : shown.length <= 3
        ? shown.join(", ")
        : `${shown.length} of ${state.groups.length} groups`;
  const showAll = html("button", { type: "button", textContent: "Show all" });
  showAll.addEventListener("click", showAllGroups);
  bar.replaceChildren(
    html("span", {}, ["Only ", html("strong", { textContent: names })]),
    showAll,
  );
}

function syncLegend() {
  renderGroupBar();
  for (const button of page.legend.querySelectorAll("button")) {
    button.setAttribute(
      "aria-pressed",
      String(!state.hiddenGroups.has(button.dataset.group)),
    );
  }
}

// ---------------------------------------------------------------------------
// Search

let matches = [];
let active = 0;

function renderResults() {
  const query = page.search.value.trim().toLowerCase();
  matches = query
    ? state.nodes
        .filter(
          (node) =>
            node.label.toLowerCase().includes(query) ||
            node.compact.toLowerCase().includes(query),
        )
        .sort((left, right) => right.degree - left.degree)
        .slice(0, 8)
    : [];
  active = 0;
  page.results.replaceChildren(
    ...matches.map((node, index) => {
      const item = html("li", { role: "option" }, [
        node.label,
        html("span", { className: "compact", textContent: node.compact }),
      ]);
      item.setAttribute("aria-selected", String(index === active));
      item.addEventListener("mousedown", (event) => {
        event.preventDefault();
        choose(node);
      });
      return item;
    }),
  );
}

function choose(node) {
  page.search.value = "";
  matches = [];
  page.results.replaceChildren();
  page.search.blur();
  select(node.id, { center: true });
}

page.search.addEventListener("input", renderResults);
page.search.addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    if (!matches.length) return;
    active =
      (active + (event.key === "ArrowDown" ? 1 : -1) + matches.length) %
      matches.length;
    [...page.results.children].forEach((item, index) =>
      item.setAttribute("aria-selected", String(index === active)),
    );
  } else if (event.key === "Enter" && matches[active]) {
    choose(matches[active]);
  } else if (event.key === "Escape") {
    page.search.value = "";
    renderResults();
    page.search.blur();
  }
});
page.search.addEventListener("blur", () => page.results.replaceChildren());

// ---------------------------------------------------------------------------
// Pointer input

function screenPoint(event) {
  const box = page.canvas.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
}

function graphPoint(event) {
  const { x, y } = screenPoint(event);
  return {
    x: (x - state.view.x) / state.view.k,
    y: (y - state.view.y) / state.view.k,
  };
}

/** The topmost visible node under the pointer. Small circles get a margin. */
function nodeAt(event) {
  const { x, y } = screenPoint(event);
  const { x: viewX, y: viewY, k } = state.view;
  for (let index = state.visibleNodes.length - 1; index >= 0; index -= 1) {
    const node = state.visibleNodes[index];
    const reach = Math.max(radius(node) * k, 4) + 2;
    const dx = node.x * k + viewX - x;
    const dy = node.y * k + viewY - y;
    if (dx * dx + dy * dy <= reach * reach) return node;
  }
  return undefined;
}

function hover(node) {
  const id = node?.id;
  if (id === state.hovered) return;
  state.hovered = id;
  page.canvas.classList.toggle("over-node", Boolean(node));
  // The canvas title is the tooltip of the node under the pointer.
  if (node) {
    let title = `${node.label}\n${node.compact}`;
    if (node.history?.length) {
      title += `\n${node.history.length} recorded ${
        node.history.length === 1 ? "change" : "changes"
      }`;
    }
    page.canvas.title = title;
  } else {
    page.canvas.removeAttribute("title");
  }
  updateHighlight();
}

let gesture;

page.canvas.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  const node = nodeAt(event);
  page.canvas.setPointerCapture(event.pointerId);
  gesture = {
    node,
    startX: event.clientX,
    startY: event.clientY,
    view: { ...state.view },
    moved: false,
  };
  if (!node) page.canvas.classList.add("panning");
});

page.canvas.addEventListener("pointermove", (event) => {
  if (!gesture) {
    hover(nodeAt(event));
    return;
  }
  const dx = event.clientX - gesture.startX;
  const dy = event.clientY - gesture.startY;
  if (!gesture.moved && Math.hypot(dx, dy) < 4) return;
  gesture.moved = true;
  if (gesture.node) {
    const point = graphPoint(event);
    gesture.node.x = point.x;
    gesture.node.y = point.y;
    gesture.node.fixed = true;
    reheat(0.15);
  } else {
    state.view.x = gesture.view.x + dx;
    state.view.y = gesture.view.y + dy;
    applyView();
  }
});

page.canvas.addEventListener("pointerup", () => {
  if (!gesture) return;
  const { node, moved } = gesture;
  gesture = undefined;
  page.canvas.classList.remove("panning");
  if (moved) {
    // A dragged node stays where the reader put it, until the next relayout.
    return;
  }
  select(node ? node.id : undefined);
});

page.canvas.addEventListener("pointerleave", () => {
  if (!gesture) hover(undefined);
});

page.canvas.addEventListener("dblclick", (event) => {
  const node = nodeAt(event);
  if (node) setFocus(node.id);
});

page.canvas.addEventListener(
  "wheel",
  (event) => {
    event.preventDefault();
    const { x: px, y: py } = screenPoint(event);
    const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015));
    const k = Math.min(6, Math.max(0.15, state.view.k * factor));
    state.view.x = px - ((px - state.view.x) * k) / state.view.k;
    state.view.y = py - ((py - state.view.y) * k) / state.view.k;
    state.view.k = k;
    applyView();
  },
  { passive: false },
);

/**
 * The canvas has no element per node, so the keyboard steps through the
 * visible nodes instead: the hubs first, then by label.
 */
function stepSelection(offset) {
  const order = [...state.visibleNodes].sort(
    (left, right) =>
      right.degree - left.degree || left.label.localeCompare(right.label),
  );
  if (order.length === 0) return;
  const current = order.findIndex((node) => node.id === state.selected);
  const next =
    current === -1
      ? offset > 0
        ? 0
        : order.length - 1
      : (current + offset + order.length) % order.length;
  select(order[next].id, { center: true });
}

page.canvas.addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown" || event.key === "ArrowRight") {
    event.preventDefault();
    stepSelection(1);
  } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
    event.preventDefault();
    stepSelection(-1);
  } else if ((event.key === "Enter" || event.key === " ") && state.selected) {
    event.preventDefault();
    setFocus(state.selected);
  }
});

document.addEventListener("keydown", (event) => {
  if (event.target instanceof HTMLInputElement) return;
  if (event.key === "/") {
    event.preventDefault();
    page.search.focus();
  } else if (event.key === "Escape") {
    select(undefined);
  }
});

document.querySelector('[data-action="fit"]').addEventListener("click", fit);
page.provenanceToggle.addEventListener("click", () =>
  setProvenance(!state.provenance),
);
document
  .querySelector('[data-action="unfocus"]')
  .addEventListener("click", () => setFocus(undefined));
page.depth.addEventListener("change", () => {
  state.depth = Number(page.depth.value);
  setFocus(state.focus);
});
new ResizeObserver(() => {
  resize();
  if (state.visibleNodes.length) fit();
  render();
}).observe(page.canvas);

// ---------------------------------------------------------------------------
// Address bar
//
// The focus, the depth, the selection, and the hidden groups live in the
// query string, so a reader can share or bookmark one picture of the graph.

function syncUrl() {
  const query = new URLSearchParams();
  if (state.focus) {
    query.set("focus", state.focus);
    query.set("depth", String(state.depth));
  }
  if (state.selected) query.set("select", state.selected);
  if (state.provenance) query.set("provenance", "1");
  // An isolated group is shorter to state as what shows than as what hides.
  const shown = shownGroups();
  if (state.hiddenGroups.size > shown.length) {
    query.set("only", shown.join(","));
  } else if (state.hiddenGroups.size) {
    query.set("hide", [...state.hiddenGroups].join(","));
  }
  const search = query.toString();
  history.replaceState(null, "", search ? `?${search}` : location.pathname);
}

function readUrl() {
  const query = new URLSearchParams(location.search);
  const depth = Number(query.get("depth"));
  if ([1, 2, 3].includes(depth)) {
    state.depth = depth;
    page.depth.value = String(depth);
  }
  for (const group of (query.get("hide") ?? "").split(",").filter(Boolean)) {
    state.hiddenGroups.add(group);
  }
  if (query.get("provenance") === "1") {
    state.provenance = true;
    page.provenanceToggle.setAttribute("aria-pressed", "true");
  }
  return {
    focus: query.get("focus"),
    selected: query.get("select"),
    only: (query.get("only") ?? "").split(",").filter(Boolean),
  };
}

// ---------------------------------------------------------------------------

try {
  const initial = readUrl();
  await load();
  // The group names are known only after the data has loaded.
  if (initial.only.length) {
    state.hiddenGroups = new Set(
      state.groups
        .map((group) => group.name)
        .filter((name) => !initial.only.includes(name)),
    );
  }
  syncLegend();
  resolvePaint();
  resize();
  const focus =
    initial.focus && state.byId.has(initial.focus) ? initial.focus : undefined;
  if (initial.focus && !focus) {
    page.details.prepend(
      html("p", {
        className: "hint",
        textContent: `The dataset has no links for ${initial.focus}. The whole graph is shown.`,
      }),
    );
  }
  if (focus) {
    setFocus(focus);
  } else {
    computeVisible();
    draw();
    settle(300);
    fit();
  }
  const selected = initial.selected ?? focus;
  if (selected && state.byId.has(selected)) {
    select(selected, { center: true });
  } else if (initial.selected) {
    page.details.prepend(
      html("p", {
        className: "hint",
        textContent: `The dataset has no statements about ${initial.selected}.`,
      }),
    );
  }
} catch (error) {
  page.status.hidden = false;
  page.status.textContent =
    error instanceof Error ? error.message : String(error);
}
