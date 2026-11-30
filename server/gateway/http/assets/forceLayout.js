// The force layout of the graph view. It has no dependencies and no access to
// the page, so the tests can run it in Node.
//
// A plain velocity Verlet loop: every pair of nodes repels, every link pulls
// toward a rest length, and a weak gravity keeps components together. The
// repulsion uses a Barnes-Hut quadtree: a cell that is far away compared to
// its size acts as one body at its center of mass. A tick then costs
// O(n log n) instead of O(n²).

/** The farthest a node moves in one layout tick. */
const MAX_SPEED = 40;
/** The strength of the repulsion between two nodes. */
const REPULSION = 900;
/** Nodes farther apart than this (squared) do not repel. */
const MAX_DISTANCE_SQUARED = 250_000;
/**
 * A cell acts as one body when its size divided by its distance is below
 * this value. Zero makes the repulsion exact.
 */
export const THETA = 0.9;
/** A cell with this many nodes or fewer is not split further. */
const LEAF_SIZE = 4;
/** Nodes in the same place stop the splitting at this depth. */
const MAX_DEPTH = 24;

export function radius(node) {
  return 5 + Math.min(12, Math.sqrt(node.degree) * 2.2);
}

/** Where a tether ends: the middle of its link, or its subject node. */
export function tetherEnd(tether) {
  if (tether.link) {
    return {
      x: (tether.link.source.x + tether.link.target.x) / 2,
      y: (tether.link.source.y + tether.link.target.y) / 2,
    };
  }
  return tether.anchor;
}

function cell(nodes, x0, y0, size, depth) {
  let x = 0;
  let y = 0;
  for (const node of nodes) {
    x += node.x;
    y += node.y;
  }
  const result = {
    count: nodes.length,
    x: x / nodes.length,
    y: y / nodes.length,
    x0,
    y0,
    size,
    nodes: undefined,
    children: undefined,
  };
  if (nodes.length <= LEAF_SIZE || depth >= MAX_DEPTH) {
    result.nodes = nodes;
    return result;
  }
  const half = size / 2;
  const quadrants = [[], [], [], []];
  for (const node of nodes) {
    const index = (node.x >= x0 + half ? 1 : 0) + (node.y >= y0 + half ? 2 : 0);
    quadrants[index].push(node);
  }
  result.children = [];
  quadrants.forEach((members, index) => {
    if (members.length === 0) return;
    result.children.push(
      cell(
        members,
        index & 1 ? x0 + half : x0,
        index & 2 ? y0 + half : y0,
        half,
        depth + 1,
      ),
    );
  });
  return result;
}

/** Builds the quadtree of the nodes, or returns undefined for no nodes. */
export function quadtree(nodes) {
  if (nodes.length === 0) return undefined;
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
  return cell(nodes, minX, minY, Math.max(maxX - minX, maxY - minY) + 1, 0);
}

/** Adds the repulsion of one other node. */
function repelPair(node, other, alpha) {
  let dx = other.x - node.x;
  let dy = other.y - node.y;
  let distanceSquared = dx * dx + dy * dy;
  if (distanceSquared < 1) {
    // Two nodes in the same place push apart in opposite directions.
    dx = node.id < other.id ? -0.1 : 0.1;
    dy = dx;
    distanceSquared = 1;
  }
  if (distanceSquared > MAX_DISTANCE_SQUARED) return;
  const force = (REPULSION * alpha) / distanceSquared;
  node.vx -= dx * force;
  node.vy -= dy * force;
}

function repelCell(node, current, alpha, thetaSquared) {
  // A cell that lies wholly beyond the cutoff adds nothing.
  const nearX = Math.max(
    current.x0 - node.x,
    0,
    node.x - current.x0 - current.size,
  );
  const nearY = Math.max(
    current.y0 - node.y,
    0,
    node.y - current.y0 - current.size,
  );
  if (nearX * nearX + nearY * nearY > MAX_DISTANCE_SQUARED) return;

  if (current.children) {
    const dx = current.x - node.x;
    const dy = current.y - node.y;
    const distanceSquared = dx * dx + dy * dy;
    if (current.size * current.size < thetaSquared * distanceSquared) {
      // Like d3-force, the cutoff applies to the center of mass of the cell.
      if (distanceSquared <= MAX_DISTANCE_SQUARED) {
        const force = (REPULSION * alpha * current.count) / distanceSquared;
        node.vx -= dx * force;
        node.vy -= dy * force;
      }
      return;
    }
    for (const child of current.children) {
      repelCell(node, child, alpha, thetaSquared);
    }
    return;
  }
  for (const other of current.nodes) {
    if (other !== node) repelPair(node, other, alpha);
  }
}

/** Adds the repulsion between all nodes to their velocities. */
export function repel(nodes, alpha, theta = THETA) {
  const root = quadtree(nodes);
  if (!root) return;
  const thetaSquared = theta * theta;
  for (const node of nodes) {
    repelCell(node, root, alpha, thetaSquared);
  }
}

/** Moves the nodes by one layout tick. */
export function step({ nodes, links, tethers }, alpha) {
  repel(nodes, alpha);

  for (const link of links) {
    const { source, target } = link;
    if (source === target) continue;
    const dx = target.x - source.x;
    const dy = target.y - source.y;
    const distance = Math.hypot(dx, dy) || 1;
    const rest = 40 + radius(source) + radius(target);
    // Hubs pull more weakly on each neighbor, or they collapse into a knot.
    const strength =
      (0.6 * alpha) / Math.max(1, Math.min(source.degree, target.degree));
    const pull = ((distance - rest) / distance) * strength;
    // The end with fewer links moves more. Without this split a hub takes
    // the full pull of every neighbor, and the layout diverges.
    const sourceDegree = Math.max(1, source.degree);
    const bias = sourceDegree / (sourceDegree + Math.max(1, target.degree));
    source.vx += dx * pull * (1 - bias);
    source.vy += dy * pull * (1 - bias);
    target.vx -= dx * pull * bias;
    target.vy -= dy * pull * bias;
  }

  // A tether pulls the reifier to the middle of its link. The link ends take
  // a small reaction, so a statement with a long history moves as one piece
  // without being dragged apart by it.
  for (const tether of tethers) {
    const end = tetherEnd(tether);
    const dx = end.x - tether.reifier.x;
    const dy = end.y - tether.reifier.y;
    const distance = Math.hypot(dx, dy) || 1;
    const pull = ((distance - 28) / distance) * 0.3 * alpha;
    tether.reifier.vx += dx * pull;
    tether.reifier.vy += dy * pull;
    const ends = tether.link
      ? [tether.link.source, tether.link.target]
      : [tether.anchor];
    for (const node of ends) {
      node.vx -= (dx * pull * 0.1) / ends.length;
      node.vy -= (dy * pull * 0.1) / ends.length;
    }
  }

  for (const node of nodes) {
    node.vx -= node.x * 0.004 * alpha;
    node.vy -= node.y * 0.004 * alpha;
    if (node.fixed) {
      node.vx = 0;
      node.vy = 0;
      continue;
    }
    node.vx *= 0.6;
    node.vy *= 0.6;
    // A speed limit keeps one bad tick from throwing a node out of the view.
    const speed = Math.hypot(node.vx, node.vy);
    if (speed > MAX_SPEED) {
      node.vx *= MAX_SPEED / speed;
      node.vy *= MAX_SPEED / speed;
    }
    node.x += node.vx;
    node.y += node.vy;
  }
}
