// Moving a block by dragging it. What a drop does depends on where it lands:
//  splice: before or after a block, taking over all of its connections on that side (like the add bars
//          around a block), or a connection. The block leaves its spot, its old neighbours are joined
//          up the way removing it would, and it is wired in at the new spot. A drop that comes out the
//          same as another (a connection out of a block with one output is the same as after it) is
//          offered once, as the side of the block.
//  cell:   an empty slot, or the free cell above/below a block. A plain grid move: the block keeps
//          every connection that still runs left to right from the new cell, and the others go. Above
//          the top row or below the bottom one, whole rows slide over to make room (see compile).
//  swap:   another block. The two trade cells and the cabling stays where it is, so the chain keeps
//          its shape with the two blocks exchanged.
import type { BlockInfo, Chain, Edge, Grid, GridPos } from './types';
import { compileGrid } from './compile';
import { gridSignature } from './diff';
import { insertAfter, insertBefore, insertOnEdge, removeBlock, type ChainEdit } from './ops';

export type MoveTarget =
  | { kind: 'insert'; edge: Edge }
  | { kind: 'before'; block: number }
  | { kind: 'after'; block: number }
  | { kind: 'swap'; block: number }
  /** `beside`: the cell right above (-1) or below (+1) that block. */
  | { kind: 'cell'; pos: GridPos; beside?: { block: number; dir: -1 | 1 } };

export type MovePlan =
  | {
      ok: true;
      block: number;
      target: MoveTarget;
      grid: Grid;
      moved: number[];
      dropped: Edge[];
      label: string;
      strategy: 'stable' | 'compact' | 'slide';
      slid?: -1 | 1;
      /** A splice: the connections it leaves, as a key. Two splices with the same are the same drop. */
      wiring?: string;
    }
  | { ok: false; block: number; target: MoveTarget; error: string };

const key = (p: GridPos) => `${p.row},${p.col}`;

function positions(chain: Chain) {
  return new Map(chain.blocks.filter((b) => b.pos).map((b) => [b.id, b.pos!]));
}

/** Blocks whose cell differs between the chain (as it is now) and `grid`. */
export function movedBlocks(chain: Chain, grid: Grid): number[] {
  const after = new Map(grid.cells.filter((c) => !c.isShunt).map((c) => [c.effectId, c]));
  return chain.blocks
    .filter((b) => {
      const c = after.get(b.id);
      return b.pos && c && (c.row !== b.pos.row || c.col !== b.pos.col);
    })
    .map((b) => b.id);
}

/** Every drop a block could be given, feasible or not. */
export function moveTargets(chain: Chain, grid: Grid, id: number): MoveTarget[] {
  const pos = positions(chain);
  const here = pos.get(id);
  const occupied = new Set([...pos.values()].map(key));
  const out: MoveTarget[] = [];

  // the sides of a block first: where a connection's drop is the same, the side is what's offered
  for (const b of chain.blocks) {
    if (b.id === id) continue;
    out.push({ kind: 'after', block: b.id }, { kind: 'before', block: b.id });
  }
  for (const e of chain.edges) if (e.from !== id && e.to !== id) out.push({ kind: 'insert', edge: e });
  for (const b of chain.blocks) if (b.id !== id && b.pos && here) out.push({ kind: 'swap', block: b.id });
  if (!here) return out;

  // free cells right above and below each block (the dragged one too: that nudges it a row), and just
  // off the grid beside a block on the top or bottom row, where rows slide over to make room
  const offGrid = (p: GridPos) => p.row < 0 || p.row >= grid.rows;
  for (const b of chain.blocks) {
    if (!b.pos) continue;
    for (const dir of [-1, 1] as const) {
      const p = { row: b.pos.row + dir, col: b.pos.col };
      if (occupied.has(key(p)) || p.row < -1 || p.row > grid.rows || (offGrid(p) && b.id === id)) continue;
      out.push({ kind: 'cell', pos: p, beside: { block: b.id, dir } });
    }
  }
  return out;
}

const describe = (t: MoveTarget) => (t.kind === 'insert' ? `insert:${t.edge.from}>${t.edge.to}` : t.kind === 'cell' ? `cell:${key(t.pos)}` : `${t.kind}:${t.block}`);

const SAME = 'The same as another drop';

/** Work out one drop: the grid it leads to and which blocks move, or why it can't be done. `offered`:
 *  the wiring of splices already on offer, which a splice that wires in the same need not compile. */
export function planMove(chain: Chain, grid: Grid, id: number, target: MoveTarget, offered?: Set<string>): MovePlan {
  const fail = (error: string): MovePlan => ({ ok: false, block: id, target, error });
  const x = chain.blocks.find((b) => b.id === id);
  if (!x) return fail(`#${id} is not in the preset`);
  const name = (n: number) => chain.blocks.find((b) => b.id === n)?.name ?? `#${n}`;
  const pos = positions(chain);
  const opts = { rows: grid.rows, cols: grid.cols, model: grid.model, name: grid.name, prev: grid };
  const at = (g: Grid, n: number) => g.cells.find((c) => !c.isShunt && c.effectId === n);
  // a cell move or a swap moves only the blocks it is about: if the wiring can't be routed with
  // everything else where it is, the drop is refused rather than rearranging the preset
  const finish = (res: ReturnType<typeof compileGrid>, label: string, dropped: Edge[], mustLand: [number, GridPos][] = [], wiring?: string): MovePlan => {
    if (!res.ok) return fail(res.error);
    if (mustLand.length && res.strategy === 'compact') return fail(`No room to route the connections with ${mustLand.map(([n, p]) => `${name(n)} at r${p.row + 1}c${p.col + 1}`).join(' and ')}`);
    // (off the grid, the rows slide first: the block lands on the edge row)
    const lands = (p: GridPos) => (res.strategy === 'slide' && (p.row < 0 || p.row >= grid.rows) ? { row: p.row + res.slid!, col: p.col } : p);
    for (const [n, p] of mustLand) {
      const c = at(res.grid, n);
      const q = lands(p);
      if (!c || c.row !== q.row || c.col !== q.col) return fail(`No room to route the connections with ${name(n)} at r${q.row + 1}c${q.col + 1}`);
    }
    if (gridSignature(res.grid) === gridSignature(grid)) return fail('Nothing would change');
    return { ok: true, block: id, target, grid: res.grid, moved: movedBlocks(chain, res.grid), dropped, label, strategy: res.strategy, slid: res.slid, wiring };
  };

  try {
    if (target.kind === 'insert' || target.kind === 'before' || target.kind === 'after') {
      const rest = removeBlock(chain, id).chain;
      const info: BlockInfo = { effectId: id, name: x.name, family: x.family, label: x.name, group: '', instance: 0 };
      let edit: ChainEdit;
      let label: string;
      if (target.kind === 'insert') {
        if (target.edge.from === id || target.edge.to === id) return fail(`${x.name} is already on that connection`);
        if (!rest.edges.some((e) => e.from === target.edge.from && e.to === target.edge.to)) return fail('That connection is not in the preset');
        edit = insertOnEdge(rest, target.edge, info);
        label = `Move ${x.name} between ${name(target.edge.from)} and ${name(target.edge.to)}`;
      } else {
        if (target.block === id) return fail(`${x.name} can't go ${target.kind} itself`);
        edit = target.kind === 'before' ? insertBefore(rest, target.block, info) : insertAfter(rest, target.block, info);
        label = `Move ${x.name} ${target.kind} ${name(target.block)}`;
      }
      const wiring = edit.chain.edges.map((e) => `${e.from}>${e.to}`).sort().join(' ');
      if (offered?.has(wiring)) return fail(SAME);
      return finish(compileGrid(edit.chain, { ...opts, hints: edit.hints }), label, [], [], wiring);
    }

    const here = pos.get(id);
    if (!here) return fail(`${x.name} is not on the grid`);

    if (target.kind === 'swap') {
      const y = target.block;
      const there = pos.get(y);
      if (y === id || !there) return fail(`Can't swap ${x.name} with that`);
      const other = (n: number) => (n === id ? y : n === y ? id : n);
      const blocks = chain.blocks.map((b) => (b.id === id ? { ...b, pos: there } : b.id === y ? { ...b, pos: here } : b));
      const edges = chain.edges.map((e) => ({ from: other(e.from), to: other(e.to) }));
      return finish(compileGrid({ blocks, edges }, { ...opts, pushOnly: true }), `Swap ${x.name} and ${name(y)}`, [], [
        [id, there],
        [y, here]
      ]);
    }

    // a plain grid move into a free cell
    const p = target.pos;
    if (p.row < -1 || p.row > grid.rows || p.col < 0 || p.col >= grid.cols) return fail('That cell is off the grid');
    if ([...pos.entries()].some(([n, q]) => n !== id && key(q) === key(p))) return fail('That cell is taken');
    const col = (n: number) => pos.get(n)?.col ?? -1;
    const dropped = chain.edges.filter((e) => (e.to === id && col(e.from) >= p.col) || (e.from === id && col(e.to) <= p.col));
    const blocks = chain.blocks.map((b) => (b.id === id ? { ...b, pos: p } : b));
    const edges = chain.edges.filter((e) => !dropped.includes(e));
    const edgeRow = p.row < 0 ? 'a new top row' : p.row >= grid.rows ? 'a new bottom row' : null;
    const label = `Move ${x.name} ${edgeRow ? `to ${edgeRow}, column ${p.col + 1}` : `to r${p.row + 1}c${p.col + 1}`}` + (dropped.length ? ` (drops ${dropped.map((e) => `${name(e.from)} → ${name(e.to)}`).join(', ')})` : '');
    return finish(compileGrid({ blocks, edges }, { ...opts, pushOnly: true }), label, dropped, [[id, p]]);
  } catch (e) {
    return fail((e as Error).message);
  }
}

/** The drops on offer for a block, worked out in full. Splices that wire it in the same (after a block
 *  and before the one it alone feeds, or a connection and the side of the block it is the only one
 *  out of or into) are offered once, as the first of them: a side of a block over a connection. */
export function moveOptions(chain: Chain, grid: Grid, id: number): MovePlan[] {
  const plans: MovePlan[] = [];
  const seen = new Set<string>();
  const landed = new Set<string>();
  for (const t of moveTargets(chain, grid, id)) {
    // the same cell can be next to two blocks: offer it beside each
    const k = describe(t) + (t.kind === 'cell' && t.beside ? `@${t.beside.block}${t.beside.dir}` : '');
    if (seen.has(k)) continue;
    seen.add(k);
    const plan = planMove(chain, grid, id, t, landed);
    if (!plan.ok && plan.error === SAME) continue;
    if (plan.ok && plan.wiring !== undefined) landed.add(plan.wiring);
    plans.push(plan);
  }
  return plans;
}
