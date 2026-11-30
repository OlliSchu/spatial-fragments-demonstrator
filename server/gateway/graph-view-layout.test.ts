import assert from "node:assert/strict";
import test from "node:test";

import { quadtree, radius, repel, step } from "./http/assets/forceLayout.js";

interface LayoutNode {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  degree: number;
  fixed?: boolean;
}

/** A deterministic cloud of nodes, so a failure always repeats. */
function cloud(count: number, spread: number): LayoutNode[] {
  let seed = 7;
  const random = (): number => {
    seed = (seed * 16_807) % 2_147_483_647;
    return seed / 2_147_483_647;
  };
  return Array.from({ length: count }, (_, index) => ({
    id: `n${index}`,
    x: (random() - 0.5) * spread,
    y: (random() - 0.5) * spread,
    vx: 0,
    vy: 0,
    degree: 1,
  }));
}

test("the quadtree counts every node and finds their center of mass", () => {
  const nodes = cloud(300, 800);
  const root = quadtree(nodes);
  assert.ok(root);
  assert.equal(root.count, 300);
  const meanX = nodes.reduce((sum, node) => sum + node.x, 0) / nodes.length;
  assert.ok(Math.abs(root.x - meanX) < 1e-9);
  assert.equal(quadtree([]), undefined);
});

test("the Barnes-Hut repulsion stays close to the exact repulsion", () => {
  // Inside the cutoff, so only the approximation can differ.
  const approximate = cloud(400, 300);
  const exact = cloud(400, 300);
  repel(approximate, 1);
  repel(exact, 1, 0);

  let error = 0;
  let total = 0;
  for (const [index, node] of exact.entries()) {
    const other = approximate[index]!;
    error += Math.hypot(other.vx - node.vx, other.vy - node.vy);
    total += Math.hypot(node.vx, node.vy);
  }
  assert.ok(total > 0);
  assert.ok(error / total < 0.02, `relative error ${error / total}`);
});

test("nodes beyond the cutoff do not repel", () => {
  const nodes: LayoutNode[] = [
    { id: "a", x: 0, y: 0, vx: 0, vy: 0, degree: 0 },
    { id: "b", x: 600, y: 0, vx: 0, vy: 0, degree: 0 },
  ];
  repel(nodes, 1);
  assert.equal(nodes[0]!.vx, 0);
  assert.equal(nodes[1]!.vx, 0);
});

test("the exact repulsion is the pairwise sum", () => {
  const nodes = cloud(3, 200);
  repel(nodes, 1, 0);
  const [a, b, c] = cloud(3, 200) as [LayoutNode, LayoutNode, LayoutNode];
  let vx = 0;
  for (const other of [b, c]) {
    const dx = other.x - a.x;
    const dy = other.y - a.y;
    vx -= (dx * 900) / (dx * dx + dy * dy);
  }
  assert.ok(Math.abs(nodes[0]!.vx - vx) < 1e-9);
});

test("nodes in the same place push apart", () => {
  const nodes: LayoutNode[] = [
    { id: "a", x: 0, y: 0, vx: 0, vy: 0, degree: 0 },
    { id: "b", x: 0, y: 0, vx: 0, vy: 0, degree: 0 },
  ];
  repel(nodes, 1);
  assert.ok(nodes[0]!.vx !== 0);
  assert.equal(nodes[0]!.vx, -nodes[1]!.vx);
});

test("a link pulls two distant nodes toward its rest length", () => {
  const source: LayoutNode = {
    id: "s",
    x: -300,
    y: 0,
    vx: 0,
    vy: 0,
    degree: 1,
  };
  const target: LayoutNode = { id: "t", x: 300, y: 0, vx: 0, vy: 0, degree: 1 };
  const before = target.x - source.x;
  step(
    { nodes: [source, target], links: [{ source, target }], tethers: [] },
    1,
  );
  const after = target.x - source.x;
  assert.ok(after < before);
  assert.ok(after > 40 + radius(source) + radius(target));
});

test("a fixed node does not move", () => {
  const nodes = cloud(20, 100);
  nodes[0]!.fixed = true;
  const { x, y } = nodes[0]!;
  step({ nodes, links: [], tethers: [] }, 1);
  assert.equal(nodes[0]!.x, x);
  assert.equal(nodes[0]!.y, y);
});
