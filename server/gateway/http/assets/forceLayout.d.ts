/** Types of `forceLayout.js`, the force layout of the graph view page. */
export interface QuadCell {
  /** The number of nodes in the cell. */
  count: number;
  /** The center of mass of the nodes in the cell. */
  x: number;
  y: number;
}

export const THETA: number;
export function radius(node: unknown): number;
export function tetherEnd(tether: unknown): unknown;
export function quadtree(nodes: unknown[]): QuadCell | undefined;
export function repel(nodes: unknown[], alpha: number, theta?: number): void;
export function step(
  graph: { nodes: unknown[]; links: unknown[]; tethers?: unknown[] },
  alpha: number,
): void;
