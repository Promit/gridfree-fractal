// Device grid → signal chain. Shunts are pure wiring, so they are followed through and dropped:
// the chain keeps only real blocks and which block feeds which.
import type { BlockInfo, Chain, ChainBlock, Edge, Grid, GridCell } from './types';
import { cellKey as key } from './types';

export function familyOf(effectId: number, name: string, catalog?: BlockInfo[]): string {
  const hit = catalog?.find((b) => b.effectId === effectId);
  if (hit) return hit.family;
  return name.replace(/\s*\d+$/, '').trim().toLowerCase().replace(/[^a-z]+/g, '');
}

/** A block's name, or its id for one the chain doesn't have. */
export const blockName = (chain: Chain, id: number) => chain.blocks.find((b) => b.id === id)?.name ?? `#${id}`;

export function gridToChain(grid: Grid, catalog?: BlockInfo[]): Chain {
  const byPos = new Map<string, GridCell>(grid.cells.map((c) => [key(c.row, c.col), c]));
  const nextCol = new Map<number, GridCell[]>();
  for (const c of grid.cells) {
    const list = nextCol.get(c.col) ?? [];
    list.push(c);
    nextCol.set(c.col, list);
  }
  /** Cells in column col+1 that take signal from (row, col). */
  const outs = (row: number, col: number) => (nextCol.get(col + 1) ?? []).filter((d) => d.fromRows.includes(row));

  /** Real blocks reachable from (row, col), walking through any number of shunts. */
  const blockTargets = (row: number, col: number, into: Set<number>, seen: Set<string>) => {
    for (const d of outs(row, col)) {
      if (!d.isShunt) into.add(d.effectId);
      else if (!seen.has(key(d.row, d.col))) {
        seen.add(key(d.row, d.col));
        blockTargets(d.row, d.col, into, seen);
      }
    }
  };

  const blocks: ChainBlock[] = [];
  const edges: Edge[] = [];
  for (const c of [...grid.cells].sort((a, b) => a.col - b.col || a.row - b.row)) {
    if (c.isShunt || byPos.get(key(c.row, c.col)) !== c) continue;
    blocks.push({ id: c.effectId, name: c.name, family: familyOf(c.effectId, c.name, catalog), pos: { row: c.row, col: c.col } });
    const targets = new Set<number>();
    blockTargets(c.row, c.col, targets, new Set());
    for (const t of targets) edges.push({ from: c.effectId, to: t });
  }
  return { blocks, edges };
}

export function preds(chain: Chain, id: number): number[] {
  return chain.edges.filter((e) => e.to === id).map((e) => e.from);
}
export function succs(chain: Chain, id: number): number[] {
  return chain.edges.filter((e) => e.from === id).map((e) => e.to);
}

/** Blocks in dependency order (every block after all of its inputs). Ties go to `priority` order. */
export function topoOrder(chain: Chain, priority?: (id: number) => number): number[] {
  const indeg = new Map(chain.blocks.map((b) => [b.id, 0]));
  for (const e of chain.edges) indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  const ready = chain.blocks.filter((b) => indeg.get(b.id) === 0).map((b) => b.id);
  const order: number[] = [];
  const pr = priority ?? (() => 0);
  while (ready.length) {
    ready.sort((a, b) => pr(a) - pr(b));
    const id = ready.shift()!;
    order.push(id);
    for (const s of succs(chain, id)) {
      indeg.set(s, indeg.get(s)! - 1);
      if (indeg.get(s) === 0) ready.push(s);
    }
  }
  // a cycle cannot come off a left-to-right grid, but never drop blocks if one appears
  for (const b of chain.blocks) if (!order.includes(b.id)) order.push(b.id);
  return order;
}

/** Whether from → to could be added: not one block to itself, not there already, and not a loop back. */
export const connectable = (chain: Chain, from: number, to: number) =>
  from !== to && !chain.edges.some((e) => e.from === from && e.to === to) && !reaches(chain, to, from);

/** Is `to` reachable from `from` along the chain's edges? */
export function reaches(chain: Chain, from: number, to: number): boolean {
  const stack = [from];
  const seen = new Set<number>();
  while (stack.length) {
    const id = stack.pop()!;
    if (id === to) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...succs(chain, id));
  }
  return false;
}
