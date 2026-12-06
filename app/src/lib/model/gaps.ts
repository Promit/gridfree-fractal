// Slots (shown to the user as "shunts", the Fractal's word for them): grid columns inside the chain
// that hold only wiring. A block sits further right than its inputs need (a deletion usually leaves
// this behind), so the connection into it runs through shunts. The chain view shows the spare columns
// on one connection as one shunt tile, however many there are, and closing it up removes all of them,
// moving as few blocks as it can.
import type { Chain, ChainBlock, Edge, Grid, GridPos } from './types';
import { gridToChain, preds, succs, topoOrder } from './chain';
import { compileGrid } from './compile';

/** One spare grid column on a connection. */
export interface SpareColumn {
  /** The connection it sits on: from the input that sets how far left `to` could be. */
  from: number;
  to: number;
  pos: GridPos;
}

/** All the spare columns before one block, shown as one slot. */
export interface Gap {
  /** Negative, so it never clashes with a block's effect id. */
  id: number;
  /** The input it is counted from: the latest one (the slot sits on that connection). */
  from: number;
  /** Every input of `to` whose signal runs through these columns (all of them: each sits further left). */
  froms: number[];
  to: number;
  /** The first spare column; the slot covers `count` columns from there. */
  pos: GridPos;
  count: number;
}

export const isGap = (id: number) => id < 0;

/** Spare columns before each block: its column minus the column right after its latest input. */
export function findGaps(chain: Chain): SpareColumn[] {
  return findSlots(chain).flatMap((g) => Array.from({ length: g.count }, (_, k) => ({ from: g.from, to: g.to, pos: { row: g.pos.row, col: g.pos.col + k } })));
}

/** The spare columns grouped into one slot per connection. */
export function findSlots(chain: Chain): Gap[] {
  const pos = new Map(chain.blocks.filter((b) => b.pos).map((b) => [b.id, b.pos!]));
  const taken = new Set([...pos.values()].map((p) => `${p.row},${p.col}`));
  const lastRow = Math.max(0, ...[...pos.values()].map((p) => p.row));
  const slots: Gap[] = [];
  for (const b of chain.blocks) {
    const at = pos.get(b.id);
    const ps = preds(chain, b.id).filter((p) => pos.has(p));
    if (!at || !ps.length) continue;
    const latest = Math.max(...ps.map((p) => pos.get(p)!.col));
    const spare = at.col - latest - 1;
    if (spare <= 0) continue;
    // the slot goes on the connection from the latest input, preferring one on the block's own row
    const from = ps.filter((p) => pos.get(p)!.col === latest).sort((p, q) => Number(pos.get(q)!.row === at.row) - Number(pos.get(p)!.row === at.row))[0];
    // on the block's own row if its spare columns are free there (they hold only wiring, but another
    // block may sit in one), else the input's row, else the nearest free row; failing all, between rows
    const free = (r: number) => Array.from({ length: spare }, (_, k) => `${r},${latest + 1 + k}`).every((c) => !taken.has(c));
    const rows = Array.from({ length: lastRow + 1 }, (_, r) => r).sort((p, q) => Math.abs(p - at.row) - Math.abs(q - at.row));
    const row = [at.row, pos.get(from)!.row, ...rows].find(free) ?? at.row + 0.5;
    for (let k = 0; k < spare; k++) taken.add(`${row},${latest + 1 + k}`);
    slots.push({ id: -(b.id + 1), from, froms: ps, to: b.id, pos: { row, col: latest + 1 }, count: spare });
  }
  return slots;
}

export interface GappedChain {
  /** The chain with every slot as a pseudo-block (family 'gap'), for layout. Every input of its
   *  block runs through it, as on the device: what reaches the block passes those columns. */
  chain: Chain;
  gaps: Map<number, Gap>;
}

export function withGaps(chain: Chain): GappedChain {
  const slots = findSlots(chain);
  if (!slots.length) return { chain, gaps: new Map() };
  const blocks: ChainBlock[] = [...chain.blocks];
  let edges: Edge[] = [...chain.edges];
  for (const g of slots) {
    blocks.push({ id: g.id, name: 'Shunt', family: 'gap', pos: g.pos });
    edges = edges.filter((e) => !(e.to === g.to && g.froms.includes(e.from)));
    edges.push(...g.froms.map((p) => ({ from: p, to: g.id })), { from: g.id, to: g.to });
  }
  return { chain: { blocks, edges }, gaps: new Map(slots.map((g) => [g.id, g])) };
}

/** The real connection a laid-out edge belongs to. Into a slot: from that input to the slot's block.
 *  Out of a slot: the one it is counted from (when several run through it, that piece is all of theirs). */
export function realEdge(e: Edge, gaps: Map<number, Gap>): Edge {
  return { from: gaps.get(e.from)?.from ?? e.from, to: gaps.get(e.to)?.to ?? e.to };
}

export type CloseGapResult =
  | { ok: true; grid: Grid; moved: number[]; directions: ('pull' | 'push')[] }
  | { ok: false; error: string };

/**
 * The blocks that move one column when slots close from one side.
 *  pull (-1): the blocks after the slots move left, and with them everything after them, so slots
 *             further along keep their size.
 *  push (+1): the blocks before the slots move right, and with them everything before them.
 * A block joins only if every neighbour on that side that stays put is still more than a column
 * away, so nothing ends up on top of or behind a block it connects to.
 */
function movingRun(chain: Chain, pos: Map<number, GridPos>, starts: number[], dir: -1 | 1): Set<number> {
  const run = new Set<number>(starts);
  const order = topoOrder(chain, (id) => pos.get(id)?.col ?? 99);
  for (const id of dir === -1 ? order : [...order].reverse()) {
    if (run.has(id) || !pos.has(id)) continue;
    const col = pos.get(id)!.col;
    // pull: a block follows its inputs; push: a block follows what it feeds
    const behind = (dir === -1 ? preds(chain, id) : succs(chain, id)).filter((n) => pos.has(n));
    if (!behind.some((n) => run.has(n))) continue;
    if (behind.every((n) => run.has(n) || Math.abs(pos.get(n)!.col - col) > 1)) run.add(id);
  }
  return run;
}

/** Remove one spare column from each of `slots` together, the way that moves the fewest blocks. */
function closeOneColumn(chain: Chain, slots: Gap[], grid: Grid): { ok: true; grid: Grid; moves: number; direction: 'pull' | 'push' } | { ok: false; error: string } {
  const pos = new Map(chain.blocks.filter((b) => b.pos).map((b) => [b.id, b.pos!]));
  const before = findGaps(chain).length;
  let best: { ok: true; grid: Grid; moves: number; direction: 'pull' | 'push' } | null = null;
  let lastError = 'it would need a shunt somewhere else';
  // pushing has to move every input in the column right before the slot, not just the one the
  // slot is drawn on, or the space only moves in front of the input that stayed
  const latestInputs = (to: number) => {
    const ps = preds(chain, to).filter((p) => pos.has(p));
    const latest = Math.max(...ps.map((p) => pos.get(p)!.col));
    return ps.filter((p) => pos.get(p)!.col === latest);
  };
  const ways = [
    ['pull', slots.map((g) => g.to), -1],
    ['push', [...new Set(slots.flatMap((g) => latestInputs(g.to)))], 1]
  ] as const;
  for (const [direction, starts, dir] of ways) {
    const run = movingRun(chain, pos, [...starts], dir);
    const blocks = chain.blocks.map((b) => (b.pos && run.has(b.id) ? { ...b, pos: { row: b.pos.row, col: b.pos.col + dir } } : b));
    const res = compileGrid({ blocks, edges: chain.edges }, { rows: grid.rows, cols: grid.cols, model: grid.model, name: grid.name, prev: grid, pushOnly: true });
    if (!res.ok) {
      lastError = res.error;
      continue;
    }
    // it has to really remove a column from every slot: moving the space elsewhere doesn't count
    if (findGaps(gridToChain(res.grid)).length > before - slots.length) continue;
    const moves = movedBlocks(chain, res.grid).length;
    if (!best || moves < best.moves) best = { ok: true, grid: res.grid, moves, direction };
  }
  return best ?? { ok: false, error: lastError };
}

function movedBlocks(chain: Chain, grid: Grid): number[] {
  const after = new Map(grid.cells.filter((c) => !c.isShunt).map((c) => [c.effectId, c]));
  return chain.blocks
    .filter((b) => {
      const c = after.get(b.id);
      return b.pos && c && (c.row !== b.pos.row || c.col !== b.pos.col);
    })
    .map((b) => b.id);
}

/**
 * Close slots completely: every spare column in each of them, one column at a time. Slots closed
 * together (stacked in the view) lose each column at the same time, so the blocks they share move
 * once per column, not once per slot.
 */
export function closeGaps(chain: Chain, slots: Gap[], grid: Grid): CloseGapResult {
  let cur = grid;
  let curChain = chain;
  const directions: ('pull' | 'push')[] = [];
  const columns = Math.max(...slots.map((g) => g.count));
  for (let i = 0; i < columns; i++) {
    const now = findSlots(curChain).filter((g) => slots.some((s) => s.to === g.to));
    if (!now.length) break;
    const step = closeOneColumn(curChain, now, cur);
    if (!step.ok) {
      if (i === 0) return step;
      break; // keep the columns already closed
    }
    cur = step.grid;
    curChain = gridToChain(cur);
    directions.push(step.direction);
  }
  return { ok: true, grid: cur, moved: movedBlocks(chain, cur), directions };
}
