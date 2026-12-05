// Signal chain → concrete device grid. The inverse of gridToChain: chooses a cell for every block,
// then lays shunts and cables so each block→block connection becomes adjacent-column cables.
//
// Placement is stable: a block stays in its current cell unless an input now sits at or right of
// it, so a small edit costs a few writes rather than a re-layout of the whole preset. When the
// stable placement cannot be routed, it falls back to the visual layout's arrangement.
import type { Chain, Edge, Grid, GridCell, GridPos } from './types';
import { SHUNT_BASE } from './types';
import { preds, topoOrder } from './chain';
import { computeLayout } from './layout';
import type { Hint } from './ops';

export type CompileResult =
  | { ok: true; grid: Grid; moved: number[]; strategy: 'stable' | 'relayout' | 'fresh' }
  | { ok: false; error: string };

export interface CompileOptions {
  rows: number;
  cols: number;
  model: string;
  name: string;
  /** The grid as it is now: keeps shunt ids stable. */
  prev?: Grid;
  /** Placement hints for blocks that have no position yet. */
  hints?: Map<number, Hint>;
}

const key = (row: number, col: number) => `${row},${col}`;

type Placement = { ok: true; pos: Map<number, GridPos> } | { ok: false; error: string };

function placeBlocks(chain: Chain, rows: number, cols: number, hintOf: (id: number) => Hint | undefined, mainRow: number): Placement {
  const order = topoOrder(chain, (id) => {
    const h = hintOf(id);
    return h ? h.col * 100 + h.row : 99999;
  });
  const taken = new Set<string>();
  const pos = new Map<number, GridPos>();
  for (const id of order) {
    const ps = preds(chain, id).filter((p) => pos.has(p));
    const minCol = ps.length ? Math.max(...ps.map((p) => pos.get(p)!.col + 1)) : 0;
    const h = hintOf(id);
    let col = Math.max(minCol, h?.col ?? minCol);
    const wantRow = Math.min(rows - 1, Math.max(0, h?.row ?? (ps.length ? pos.get(ps[0])!.row : mainRow)));
    const dir = h?.dir ?? 1;
    let placed = false;
    for (; col < cols && !placed; col++) {
      for (let k = 0; k < rows * 2 && !placed; k++) {
        // wantRow, then alternate outward, starting on the preferred side
        const off = k === 0 ? 0 : Math.ceil(k / 2) * (k % 2 === 1 ? dir : -dir);
        const row = wantRow + off;
        if (row < 0 || row >= rows || taken.has(key(row, col))) continue;
        taken.add(key(row, col));
        pos.set(id, { row, col });
        placed = true;
      }
      if (placed) break;
    }
    if (!placed) return { ok: false, error: `Not enough room: ${chain.blocks.find((b) => b.id === id)?.name ?? id} does not fit in ${cols} columns` };
  }
  return { ok: true, pos };
}

type Routed = { ok: true; cells: GridCell[] } | { ok: false; error: string };

function route(chain: Chain, pos: Map<number, GridPos>, rows: number, prev: Grid | undefined): Routed {
  const block = new Map<string, number>(); // cell → block id
  for (const [id, p] of pos) block.set(key(p.row, p.col), id);
  // A shunt carries one signal. Connections may share it only when they all leave the same block
  // (same signal) or all end at the same block (mixing early is the same as mixing at the input).
  const shuntEdges = new Map<string, Edge[]>();
  const canCarry = (k: string, e: Edge) => {
    if (block.has(k)) return false;
    const es = shuntEdges.get(k);
    return !es || es.every((x) => x.from === e.from) || es.every((x) => x.to === e.to);
  };
  const prevShunt = new Map<string, number>();
  for (const c of prev?.cells ?? []) if (c.isShunt) prevShunt.set(key(c.row, c.col), c.effectId);
  const fromRows = new Map<string, Set<number>>();
  const cable = (srcRow: number, srcCol: number, destRow: number) => {
    const k = key(destRow, srcCol + 1);
    const set = fromRows.get(k) ?? new Set<number>();
    set.add(srcRow);
    fromRows.set(k, set);
  };

  const span = (e: Edge) => pos.get(e.to)!.col - pos.get(e.from)!.col;
  const edges = [...chain.edges].sort((e, f) => span(e) - span(f) || pos.get(e.from)!.col - pos.get(f.from)!.col || pos.get(e.from)!.row - pos.get(f.from)!.row);
  for (const e of edges) {
    const a = pos.get(e.from)!;
    const b = pos.get(e.to)!;
    if (b.col <= a.col) return { ok: false, error: `Connection runs backwards (${e.from} → ${e.to})` };
    if (b.col === a.col + 1) {
      cable(a.row, a.col, b.row);
      continue;
    }
    // carriers along one row, from the column after a to the column before b. Prefer a row that
    // reuses shunts this compile already laid, then shunts the device already has, then a's row.
    const cost = (r: number) => {
      let c = r === a.row ? 0 : r === b.row ? 1 : 2 + Math.abs(r - a.row);
      for (let col = a.col + 1; col < b.col; col++) {
        if (shuntEdges.has(key(r, col))) c -= 100;
        else if (prevShunt.has(key(r, col))) c -= 10;
      }
      return c;
    };
    const carrierRow = Array.from({ length: rows }, (_, r) => r)
      .filter((r) => {
        for (let c = a.col + 1; c < b.col; c++) if (!canCarry(key(r, c), e)) return false;
        return true;
      })
      .sort((r1, r2) => cost(r1) - cost(r2))[0];
    if (carrierRow === undefined) return { ok: false, error: `No free row to route ${e.from} → ${e.to}` };
    for (let c = a.col + 1; c < b.col; c++) {
      const k = key(carrierRow, c);
      shuntEdges.set(k, [...(shuntEdges.get(k) ?? []), e]);
    }
    cable(a.row, a.col, carrierRow);
    for (let c = a.col + 1; c < b.col - 1; c++) cable(carrierRow, c, carrierRow);
    cable(carrierRow, b.col - 1, b.row);
  }

  // shunt ids: keep the id a shunt already has in that cell, give new shunts the lowest free ids
  const shuntOwner = shuntEdges;
  const usedIds = new Set<number>();
  for (const k of shuntOwner.keys()) if (prevShunt.has(k)) usedIds.add(prevShunt.get(k)!);
  let next = SHUNT_BASE;
  const nextId = () => {
    while (usedIds.has(next)) next++;
    usedIds.add(next);
    return next;
  };

  const names = new Map(chain.blocks.map((b) => [b.id, b.name]));
  const cells: GridCell[] = [];
  for (const [id, p] of pos) cells.push({ row: p.row, col: p.col, effectId: id, name: names.get(id) ?? `#${id}`, isShunt: false, fromRows: [] });
  for (const k of shuntOwner.keys()) {
    const [row, col] = k.split(',').map(Number);
    const id = prevShunt.has(k) && usedIds.has(prevShunt.get(k)!) ? prevShunt.get(k)! : nextId();
    cells.push({ row, col, effectId: id, name: 'Shunt', isShunt: true, fromRows: [] });
  }
  for (const c of cells) c.fromRows = [...(fromRows.get(key(c.row, c.col)) ?? [])].sort((x, y) => x - y);
  cells.sort((x, y) => x.col - y.col || x.row - y.row);
  return { ok: true, cells };
}

/** Hints that reproduce the visual layout on the grid, spine on `mainRow`. */
function layoutHints(chain: Chain, rows: number, mainRow: number): Map<number, Hint> {
  const layout = computeLayout(chain);
  const hints = new Map<number, Hint>();
  const main = layout.components[0];
  const spineY = [...layout.nodes.values()].find((n) => n.component === 0 && n.spine)?.y ?? 0;
  const shift = Math.max(0, Math.min(rows - (main?.rows ?? 1), mainRow - (spineY - (main?.top ?? 0)))) - (main?.top ?? 0);
  for (const n of layout.nodes.values()) hints.set(n.id, { row: n.y + shift, col: n.x });
  return hints;
}

export function compileGrid(chain: Chain, opts: CompileOptions): CompileResult {
  const { rows, cols } = opts;
  const mainRow = rows === 6 ? 2 : 1;
  const current = new Map(chain.blocks.filter((b) => b.pos).map((b) => [b.id, b.pos!]));
  const tries: ['stable' | 'relayout' | 'fresh', (id: number) => Hint | undefined][] = [
    ['stable', (id) => current.get(id) ?? opts.hints?.get(id)],
    ['relayout', ((h) => (id: number) => h.get(id))(layoutHints(chain, rows, mainRow))],
    ['fresh', () => undefined]
  ];
  let lastError = 'Could not place the chain';
  for (const [strategy, hintOf] of tries) {
    const placed = placeBlocks(chain, rows, cols, hintOf, mainRow);
    if (!placed.ok) {
      lastError = placed.error;
      continue;
    }
    const routed = route(chain, placed.pos, rows, opts.prev);
    if (!routed.ok) {
      lastError = routed.error;
      continue;
    }
    const moved = chain.blocks.filter((b) => b.pos && (placed.pos.get(b.id)!.row !== b.pos.row || placed.pos.get(b.id)!.col !== b.pos.col)).map((b) => b.id);
    return { ok: true, grid: { model: opts.model, name: opts.name, rows, cols, cells: routed.cells }, moved, strategy };
  }
  return { ok: false, error: `${lastError} (grid is ${rows}×${cols})` };
}
