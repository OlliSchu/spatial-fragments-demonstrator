// Draws the graph of the graph view on its canvas. The client calls
// `drawGraph` once per frame. Like the rest of the client, it has no
// dependencies besides the force layout.

import { radius, tetherEnd } from "./force-layout.js";

/** Nodes with at least this many links always show their label. */
const HUB_DEGREE = 6;
/** The opacity of the nodes and links that a highlight leaves out. */
const DIM_NODE = 0.25;
const DIM_LINK = 0.15;
/** One pulse of the halo around a selected node, and how often it pulses. */
const PULSE_MS = 1400;
const PULSES = 3;

/** The stroke of the rim of a node: color, width, and dashes. */
function rimOf(node, state, paint) {
  if (node.id === state.selected) return [paint.highlight, 4, false];
  if (node.id === state.focus) return [paint.ink, 2.5, false];
  if (node.history?.length) return [paint.ink, 1.5, false];
  if (node.role) {
    const superseded = state.changeByReifier.get(node.id)?.current === false;
    return [paint.ink, 1, node.role === "activity" || superseded];
  }
  if (!node.local && !node.id.startsWith("_:")) {
    return [paint.line, 1.5, true];
  }
  return [paint.rim, 1.5, false];
}

function strokeText(context, text, x, y) {
  context.strokeText(text, x, y);
  context.fillText(text, x, y);
}

/** Puts the screen position and radius of every visible node on the node. */
function projectNodes(state) {
  const { x: viewX, y: viewY, k } = state.view;
  for (const node of state.visibleNodes) {
    node.screenX = node.x * k + viewX;
    node.screenY = node.y * k + viewY;
    node.screenRadius = radius(node) * k;
  }
}

/** Whether a segment lies outside the canvas, with a margin. */
function outsideOf(width, height) {
  return (x1, y1, x2, y2, margin = 0) =>
    Math.max(x1, x2) < -margin ||
    Math.min(x1, x2) > width + margin ||
    Math.max(y1, y2) < -margin ||
    Math.min(y1, y2) > height + margin;
}

function isActiveTether(tether, anchor, near) {
  return (
    near.has(tether.reifier) &&
    (tether.reifier === anchor ||
      tether.anchor === anchor ||
      tether.link?.source === anchor ||
      tether.link?.target === anchor)
  );
}

/** The dotted tethers from the reifiers to the links they describe. */
function drawTethers(frame) {
  const { context, state, paint, outside, dimmed } = frame;
  const { x: viewX, y: viewY, k } = state.view;
  const { anchor, near } = state.highlight;
  context.lineWidth = 1;
  context.setLineDash([1.5, 2.5]);
  for (const active of [false, true]) {
    context.beginPath();
    for (const tether of state.visibleTethers) {
      if ((dimmed && isActiveTether(tether, anchor, near)) !== active) continue;
      const end = tetherEnd(tether);
      const x2 = end.x * k + viewX;
      const y2 = end.y * k + viewY;
      const { screenX: x1, screenY: y1 } = tether.reifier;
      if (outside(x1, y1, x2, y2)) continue;
      context.moveTo(x1, y1);
      context.lineTo(x2, y2);
    }
    context.globalAlpha = dimmed && !active ? DIM_LINK : 1;
    context.strokeStyle = active ? paint.ink : paint.subtle;
    context.lineWidth = active ? 1.4 : 1;
    context.stroke();
  }
}

/** Adds the line of a link and its arrowhead to two paths. */
function addLink(link, lines, arrows, arrowLength) {
  const { source, target } = link;
  const x1 = source.screenX;
  const y1 = source.screenY;
  const dx = target.screenX - x1;
  const dy = target.screenY - y1;
  const distance = Math.hypot(dx, dy) || 1;
  const ux = dx / distance;
  const uy = dy / distance;
  // The line stops at the rim of the target, so the arrowhead shows.
  const inset = target.screenRadius + 1.5;
  const x2 = target.screenX - ux * inset;
  const y2 = target.screenY - uy * inset;
  lines.moveTo(x1, y1);
  lines.lineTo(x2, y2);
  if (distance <= inset + arrowLength) return;
  const baseX = x2 - ux * arrowLength;
  const baseY = y2 - uy * arrowLength;
  const half = arrowLength / 2;
  arrows.moveTo(x2, y2);
  arrows.lineTo(baseX - uy * half, baseY + ux * half);
  // A fill closes the triangle. An explicit closePath is slow in Chrome on a
  // path with many subpaths.
  arrows.lineTo(baseX + uy * half, baseY - ux * half);
}

/**
 * The links, in four batches: plain or ghost, and inactive or active. The
 * active ones come last, so they lie on top.
 */
function drawLinks(frame) {
  const { context, state, paint, outside, dimmed } = frame;
  const activeLinks = state.highlight.links;
  for (const active of [false, true]) {
    for (const ghost of [false, true]) {
      const lines = new Path2D();
      const arrows = new Path2D();
      for (const link of state.visibleLinks) {
        if (Boolean(link.ghost) !== ghost) continue;
        if (activeLinks.has(link) !== active) continue;
        const { source, target } = link;
        if (
          outside(
            source.screenX,
            source.screenY,
            target.screenX,
            target.screenY,
          )
        )
          continue;
        addLink(link, lines, arrows, active ? 9 : 7);
      }
      const color = active ? paint.ink : paint.line;
      context.globalAlpha =
        (ghost ? 0.6 : 1) * (dimmed && !active ? DIM_LINK : 1);
      context.setLineDash(ghost ? [4, 3] : []);
      context.strokeStyle = color;
      context.lineWidth = active ? 1.6 : 1;
      context.stroke(lines);
      context.fillStyle = color;
      context.fill(arrows);
    }
  }
  context.setLineDash([]);
}

function hasLabel(node, frame) {
  const { state, zoomed } = frame;
  return (
    node.degree >= HUB_DEGREE ||
    zoomed ||
    state.highlight.near.has(node) ||
    node.id === state.selected ||
    node.id === state.focus
  );
}

/** The circles of the nodes. Returns the nodes that get a label. */
function drawNodes(frame) {
  const { context, state, paint, outside, dimmed } = frame;
  const labelled = [];
  for (const node of state.visibleNodes) {
    const { screenX: x, screenY: y, screenRadius: r } = node;
    if (outside(x, y, x, y, r + 4)) continue;
    const nodeAlpha = dimmed && !state.highlight.near.has(node) ? DIM_NODE : 1;
    const superseded = state.changeByReifier.get(node.id)?.current === false;
    context.beginPath();
    context.arc(x, y, r, 0, Math.PI * 2);
    context.globalAlpha = nodeAlpha * (superseded ? 0.35 : 1);
    context.fillStyle = paint.fill.get(node.group) ?? paint.fallback;
    context.fill();
    const [color, lineWidth, dashed] = rimOf(node, state, paint);
    context.globalAlpha = nodeAlpha;
    context.strokeStyle = color;
    context.lineWidth = lineWidth;
    context.setLineDash(dashed ? [2, 2] : []);
    context.stroke();
    if (hasLabel(node, frame)) labelled.push(node);
  }
  context.setLineDash([]);
  return labelled;
}

/**
 * The halo pulses when a node is selected, so the eye finds it. Returns true
 * while it pulses, so the client draws the next frame.
 */
function drawHalo(frame, visible) {
  const { context, state, paint } = frame;
  const selected = state.selected && state.byId.get(state.selected);
  if (!visible.has(selected) || frame.reducedMotion) return false;
  const elapsed = performance.now() - state.pulseStart;
  if (elapsed >= PULSE_MS * PULSES) return false;
  const phase = (elapsed % PULSE_MS) / PULSE_MS;
  const eased = 1 - (1 - phase) * (1 - phase);
  context.beginPath();
  context.arc(
    selected.screenX,
    selected.screenY,
    selected.screenRadius * (1 + 2.2 * eased),
    0,
    Math.PI * 2,
  );
  context.globalAlpha = 1 - eased;
  context.strokeStyle = paint.highlight;
  context.lineWidth = 3;
  context.stroke();
  return true;
}

/**
 * Badges count the recorded versions. Far out, a badge would hide the node it
 * counts, so the dark rim marks the node instead.
 */
function drawBadges(frame) {
  const { context, state, paint, outside, dimmed, zoomed } = frame;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.font = `600 9px ${paint.mono}`;
  for (const node of state.visibleNodes) {
    if (!node.history?.length) continue;
    const isNear = state.highlight.near.has(node);
    if (!(zoomed || isNear || node.id === state.selected)) continue;
    const x = node.screenX + node.screenRadius * 0.75;
    const y = node.screenY - node.screenRadius * 0.75;
    if (outside(x, y, x, y, 8)) continue;
    context.globalAlpha = dimmed && !isNear ? DIM_NODE : 1;
    context.beginPath();
    context.arc(x, y, 7, 0, Math.PI * 2);
    context.fillStyle = paint.ink;
    context.fill();
    context.strokeStyle = paint.background;
    context.lineWidth = 1.5;
    context.stroke();
    context.fillStyle = paint.background;
    context.fillText(String(node.history.length), x, y);
  }
}

/** The labels lie on top of every circle. */
function drawLabels(frame, labelled) {
  const { context, state, paint, dimmed } = frame;
  context.textAlign = "left";
  context.font = `12px ${paint.sans}`;
  context.strokeStyle = paint.background;
  context.lineWidth = 3;
  context.fillStyle = paint.ink;
  for (const node of labelled) {
    context.globalAlpha =
      dimmed && !state.highlight.near.has(node) ? DIM_NODE : 1;
    strokeText(
      context,
      node.shortLabel,
      node.screenX + node.screenRadius + 3,
      node.screenY,
    );
  }
}

/** The predicates of the active links. */
function drawPredicates(frame, visible) {
  const { context, state, paint } = frame;
  context.textAlign = "center";
  context.globalAlpha = 1;
  context.fillStyle = paint.muted;
  for (const link of state.highlight.links) {
    // A highlight can reach a link whose end is hidden in another group.
    if (!visible.has(link.source) || !visible.has(link.target)) continue;
    context.font = `${link.ghost ? "italic " : ""}10px ${paint.mono}`;
    strokeText(
      context,
      link.predicate,
      (link.source.screenX + link.target.screenX) / 2,
      (link.source.screenY + link.target.screenY) / 2 - 5,
    );
  }
  context.globalAlpha = 1;
}

/**
 * Draws one frame. `options.zoomed` says whether every label shows, and
 * `options.reducedMotion` turns the halo off. Returns true while the halo of
 * the selected node pulses.
 */
export function drawGraph(context, state, paint, options) {
  const { width, height, ratio } = state.size;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.globalAlpha = 1;
  context.fillStyle = paint.background;
  context.fillRect(0, 0, width, height);
  context.lineJoin = "round";
  projectNodes(state);
  const frame = {
    context,
    state,
    paint,
    outside: outsideOf(width, height),
    dimmed: Boolean(state.highlight.anchor),
    zoomed: options.zoomed,
    reducedMotion: options.reducedMotion,
  };
  const visible = new Set(state.visibleNodes);
  drawTethers(frame);
  drawLinks(frame);
  const labelled = drawNodes(frame);
  const pulsing = drawHalo(frame, visible);
  drawBadges(frame);
  drawLabels(frame, labelled);
  drawPredicates(frame, visible);
  return pulsing;
}
