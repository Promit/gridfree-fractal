// Signal chain → concrete device grid. The inverse of gridToChain: chooses a cell for every block,
// then lays shunts and cables so each block→block connection becomes adjacent-column cables.
//
// Placement is stable: a block stays in its current cell unless an input now sits at or right of
// it, so a small edit costs a few writes rather than a re-layout of the whole preset. When that
// pushes blocks along, or does not fit at all, squeezing spare columns out instead is tried too, and
// whichever moves fewer blocks wins (pushing, on a tie): an insert after a block with spare columns
// before it moves that block left rather than everything after it right. Every block keeps its row
// and its order. A block added beside another whose column is full on that side
// gets a new row right beside it: the rows from that block to the nearest free row slide one row over,
// whole, to open it. A block dropped just off the grid (above the top row or below the bottom one) gets
// a new edge row the same way. The preset is never re-arranged into some other shape: an edit that
// still does not fit is refused.
import type { Chain, Edge, Grid, GridCell, GridPos } from './types';
import { SHUNT_BASE, cellKey as key } from './types';
import { gridToChain, preds, reaches, topoOrder } from './chain';
import { centreCell, type Hint } from './ops';

/** How room was made: blocks pushed along their rows, squeezed into spare columns, or rows slid over. */
export type Strategy = 'stable' | 'compact' | 'slide';

export type CompileResult =
  /** `slid`: with strategy 'slide', which way the rows moved (+1 down, -1 up). */
  | { ok: true; grid: Grid; moved: number[]; strategy: Strategy; slid?: -1 | 1 }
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
  /** Only push blocks along to make room, never squeeze spare columns while pushing fits: for moves
   *  that place blocks exactly, where anything else moving would be a surprise. */
  pushOnly?: boolean;
}

type Placement = { ok: true; pos: Map<number, GridPos> } | { ok: false; error: string };

function placeBlocks(chain: Chain, rows: number, cols: number, hintOf: (id: number) => Hint | undefined, defaultRow: number, reserved: Set<string>): Placement {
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
    const wantRow = Math.min(rows - 1, Math.max(0, h?.row ?? (ps.length ? pos.get(ps[0])!.row : defaultRow)));
    const dir = h?.dir ?? 1;
    // a cell kept for a block already on the grid is not for a new block
    const isNew = !chain.blocks.find((b) => b.id === id)?.pos;
    let placed = false;
    for (; col < cols && !placed; col++) {
      for (let k = 0; k < rows * 2 && !placed; k++) {
        // wantRow, then alternate outward, starting on the preferred side
        const off = k === 0 ? 0 : Math.ceil(k / 2) * (k % 2 === 1 ? dir : -dir);
        const row = wantRow + off;
        if (row < 0 || row >= rows || taken.has(key(row, col))) continue;
        if (isNew && reserved.has(key(row, col))) continue;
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

function routeOnce(chain: Chain, pos: Map<number, GridPos>, rows: number, prev: Grid | undefined, share: boolean): Routed {
  const block = new Map<string, number>(); // cell → block id
  for (const [id, p] of pos) block.set(key(p.row, p.col), id);
  // A shunt carries one signal. Connections may share it only when they all leave the same block
  // (same signal) or all end at the same block (mixing early is the same as mixing at the input).
  const shuntEdges = new Map<string, Edge[]>();
  const canCarry = (k: string, e: Edge) => {
    if (block.has(k)) return false;
    const es = shuntEdges.get(k);
    return !es || (share && (es.every((x) => x.from === e.from) || es.every((x) => x.to === e.to)));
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
    // One carrier cell (a shunt) in each column from the one after a to the one before b. A cable
    // can go from any row to any row of the next column, so the carriers needn't share a row: take
    // the cheapest path through the cells that can carry this signal. Cheapest means reusing shunts
    // this compile already laid, then shunts the device already has, then staying on a's row (else
    // b's), changing rows as little as possible.
    const change = (r1: number, r2: number) => (r1 === r2 ? 0 : 4 + Math.abs(r1 - r2));
    const cellCost = (r: number, c: number) =>
      (shuntEdges.has(key(r, c)) ? -100 : prevShunt.has(key(r, c)) ? -10 : 0) + (r === a.row ? 0 : r === b.row ? 0.5 : 1 + 0.25 * Math.abs(r - a.row));
    let best: { cost: number; path: number[] }[] = [{ cost: 0, path: [] }]; // per row of the previous column; start: a's row
    let prevRows = [a.row];
    for (let c = a.col + 1; c < b.col; c++) {
      const next: { cost: number; path: number[] }[] = [];
      const nextRows: number[] = [];
      for (let r = 0; r < rows; r++) {
        if (!canCarry(key(r, c), e)) continue;
        let pick: { cost: number; path: number[] } | null = null;
        prevRows.forEach((pr, i) => {
          const cost = best[i].cost + change(pr, r) + cellCost(r, c);
          if (!pick || cost < pick.cost) pick = { cost, path: [...best[i].path, r] };
        });
        next.push(pick!);
        nextRows.push(r);
      }
      if (!next.length) return { ok: false, error: `No free cells in column ${c + 1} to route ${e.from} → ${e.to}` };
      best = next;
      prevRows = nextRows;
    }
    const end = best.map((s, i) => ({ ...s, cost: s.cost + change(prevRows[i], b.row) })).sort((x, y) => x.cost - y.cost)[0];
    const path = end.path;
    path.forEach((r, i) => {
      const k = key(r, a.col + 1 + i);
      shuntEdges.set(k, [...(shuntEdges.get(k) ?? []), e]);
    });
    cable(a.row, a.col, path[0]);
    for (let i = 1; i < path.length; i++) cable(path[i - 1], a.col + i, path[i]);
    cable(path[path.length - 1], b.col - 1, b.row);
  }

  // shunt ids: keep the id a shunt already has in that cell, give new shunts the lowest free ids
  const usedIds = new Set<number>();
  for (const k of shuntEdges.keys()) if (prevShunt.has(k)) usedIds.add(prevShunt.get(k)!);
  let next = SHUNT_BASE;
  const nextId = () => {
    while (usedIds.has(next)) next++;
    usedIds.add(next);
    return next;
  };

  const names = new Map(chain.blocks.map((b) => [b.id, b.name]));
  const cells: GridCell[] = [];
  for (const [id, p] of pos) cells.push({ row: p.row, col: p.col, effectId: id, name: names.get(id) ?? `#${id}`, isShunt: false, fromRows: [] });
  for (const k of shuntEdges.keys()) {
    const [row, col] = k.split(',').map(Number);
    const id = prevShunt.get(k) ?? nextId();
    cells.push({ row, col, effectId: id, name: 'Shunt', isShunt: true, fromRows: [] });
  }
  for (const c of cells) c.fromRows = [...(fromRows.get(key(c.row, c.col)) ?? [])].sort((x, y) => x - y);
  cells.sort((x, y) => x.col - y.col || x.row - y.row);
  return { ok: true, cells };
}

/**
 * Lay shunts and cables for every connection, then read the wiring back off the cells: it has to be
 * exactly the chain's connections. Cables join cells, not connections, so shunts shared by two
 * connections can leak a signal onto a third (two that end at one block share a shunt, and from
 * there it feeds a shunt that two leaving another block share). When that happens, route again
 * with every connection on shunts of its own.
 */
function route(chain: Chain, pos: Map<number, GridPos>, rows: number, prev: Grid | undefined): Routed {
  const want = new Set(chain.edges.map((e) => `${e.from}>${e.to}`));
  const exact = (cells: GridCell[]) => {
    const got = gridToChain({ model: '', name: '', rows, cols: 0, cells }).edges.map((e) => `${e.from}>${e.to}`);
    return got.length === want.size && got.every((k) => want.has(k));
  };
  const shared = routeOnce(chain, pos, rows, prev, true);
  if (!shared.ok || exact(shared.cells)) return shared;
  const own = routeOnce(chain, pos, rows, prev, false);
  if (!own.ok || exact(own.cells)) return own;
  return { ok: false, error: 'The connections can only be routed through shared shunts that would mix signals' };
}

/**
 * Cells that keep every block on its row and in its order there: lines stay lines. A block stays in
 * its cell unless an input, or the block before it on its row, now needs it further right; then it
 * moves right along its row and pushes what follows it there. Blocks in columns `squeeze` = [from,
 * until) also move left, as far as what follows them needs, squeezing out spare columns there (null:
 * none do).
 *
 * A block not placed yet joins the order of the row its hint is on when it is wired to a block on
 * that row (an insert into that line). Otherwise (a block in parallel) it pushes nothing: it only
 * needs a free cell in its column, which placement finds (and so does every new block, with
 * `freshInLine` off). Null when the hints contradict the wiring.
 */
function lineHints(chain: Chain, hintOf: (id: number) => Hint | undefined, squeeze: [number, number] | null, freshInLine = true): Map<number, Hint> | null {
  type Spot = { row: number; col: number; fresh: boolean };
  const at = new Map<number, Spot>();
  for (const b of chain.blocks) {
    const h = b.pos ?? hintOf(b.id);
    if (h) at.set(b.id, { row: h.row, col: h.col, fresh: !b.pos });
  }
  const placedOnRow = (n: number, row: number) => !at.get(n)?.fresh && at.get(n)?.row === row;
  const inLine = (id: number) => {
    const s = at.get(id)!;
    return !s.fresh || (freshInLine && chain.edges.some((e) => (e.from === id && placedOnRow(e.to, s.row)) || (e.to === id && placedOnRow(e.from, s.row))));
  };
  // what each block has to stay right of: its inputs, and the block before it on its row
  const after = new Map<number, number[]>([...at.keys()].map((id) => [id, []]));
  for (const e of chain.edges) if (at.has(e.from) && at.has(e.to)) after.get(e.to)!.push(e.from);
  const byRow = new Map<number, number[]>();
  for (const [id, s] of at) if (inLine(id)) byRow.set(s.row, [...(byRow.get(s.row) ?? []), id]);
  for (const ids of byRow.values()) {
    // two in one cell: the one that feeds the other goes first, else the new block
    const tie = (a: number, b: number) => (reaches(chain, a, b) ? -1 : reaches(chain, b, a) ? 1 : Number(at.get(b)!.fresh) - Number(at.get(a)!.fresh));
    ids.sort((a, b) => at.get(a)!.col - at.get(b)!.col || tie(a, b));
    for (let i = 1; i < ids.length; i++) after.get(ids[i])!.push(ids[i - 1]);
  }
  // longest path, in dependency order
  const col = new Map<number, number>();
  const left = new Map([...after].map(([id, ps]) => [id, ps.length]));
  const users = new Map<number, number[]>([...at.keys()].map((id) => [id, []]));
  for (const [id, ps] of after) for (const p of ps) users.get(p)!.push(id);
  const ready = [...left].filter(([, n]) => n === 0).map(([id]) => id);
  const order: number[] = [];
  const slides = (s: Spot) => squeeze !== null && (s.fresh || (s.col >= squeeze[0] && s.col < squeeze[1]));
  while (ready.length) {
    const id = ready.pop()!;
    order.push(id);
    const s = at.get(id)!;
    const lo = Math.max(0, ...after.get(id)!.map((p) => col.get(p)! + 1));
    col.set(id, slides(s) ? lo : Math.max(lo, s.col));
    for (const u of users.get(id)!) {
      left.set(u, left.get(u)! - 1);
      if (left.get(u) === 0) ready.push(u);
    }
  }
  // A block that slides goes only as far left as what follows it needs, not all the way: back where it
  // was (or its hint) if that still fits, else just left of the first block after it. Last first, so
  // what follows is settled.
  if (squeeze !== null)
    for (const id of [...order].reverse()) {
      const s = at.get(id)!;
      if (!slides(s)) continue;
      const hi = Math.min(Infinity, ...users.get(id)!.map((u) => col.get(u)! - 1));
      col.set(id, Math.max(col.get(id)!, Math.min(s.col, hi)));
    }
  if (col.size !== at.size) return null;
  return new Map([...at].map(([id, s]) => [id, { row: s.row, col: col.get(id)!, dir: hintOf(id)?.dir }]));
}

/** A new row opened at row `at`: the rows from `at` to the nearest free row, that way (`by`), slide one row over. */
type Opening = { at: number; by: 1 | -1 };

/**
 * A new block added beside something (a hint with a `dir`) goes on that side: its hint moves outward
 * past the blocks and shunts already in its column to the first free cell that way. When that side is full up to
 * the edge, it asks for a new row right beside the block it was added to (`open`), which `slideRows`
 * makes by sliding that block's row (and the rows past it, up to a free one) away from that side.
 */
function sideHints(chain: Chain, opts: CompileOptions): { hints?: Map<number, Hint>; open: Map<number, Opening> } {
  const open = new Map<number, Opening>();
  if (!opts.hints) return { hints: opts.hints, open };
  const placed = new Set(chain.blocks.filter((b) => b.pos).map((b) => b.id));
  // a shunt beside it is taken too: it carries another line's signal, which would have to detour
  // around the new block (across this block's line) to get past
  const taken = new Set([
    ...chain.blocks.filter((b) => b.pos).map((b) => key(b.pos!.row, b.pos!.col)),
    ...(opts.prev?.cells ?? []).filter((c) => c.isShunt).map((c) => key(c.row, c.col))
  ]);
  const onGrid = (r: number) => r >= 0 && r < opts.rows;
  const hints = new Map(
    [...opts.hints].map(([id, h]) => {
      if (placed.has(id) || !h.dir || !onGrid(h.row)) return [id, h];
      const step = h.dir;
      let row = h.row;
      while (onGrid(row) && taken.has(key(row, h.col))) row += step;
      // full to the edge: take the row of the block it is beside (the one before the hinted row), whose
      // line slides away to make room
      const at = h.row - step;
      if (!onGrid(row) && onGrid(at)) {
        open.set(id, { at, by: -step as 1 | -1 });
        return [id, { ...h, row: at }];
      }
      return [id, { ...h, row }];
    })
  );
  return { hints, open };
}

/**
 * Room for a new row: asked for beside a block (`open`), or just off the grid by a block dropped
 * there (it lands on the edge row). The rows from there to the nearest row with no block (or shunt)
 * on it slide one row toward it, whole, so every line keeps its shape and its order. Null when
 * nothing asks for a new row.
 */
function slideRows(chain: Chain, opts: CompileOptions, open: Map<number, Opening>): CompileResult | null {
  const { rows } = opts;
  const offGrid = (r: number) => r < 0 || r >= rows;
  const placed = new Set(chain.blocks.filter((b) => b.pos).map((b) => b.id));
  const asked = [...chain.blocks.filter((b) => b.pos).map((b) => b.pos!.row), ...[...(opts.hints ?? [])].filter(([id]) => !placed.has(id)).map(([, h]) => h.row)];
  const openings = [...open.values(), ...asked.filter(offGrid).map((r): Opening => (r < 0 ? { at: 0, by: 1 } : { at: rows - 1, by: -1 }))];
  if (!openings.length) return null;
  const { at, by } = openings[0];
  if (openings.some((o) => o.at !== at || o.by !== by) || asked.some((r) => r < -1 || r > rows)) return { ok: false, error: 'There is room for only one new row at a time' };
  const used = new Set([
    ...chain.blocks.filter((b) => b.pos && !offGrid(b.pos.row)).map((b) => b.pos!.row),
    ...(opts.prev?.cells ?? []).filter((c) => c.isShunt).map((c) => c.row)
  ]);
  let free = at;
  while (!offGrid(free) && used.has(free)) free += by;
  if (offGrid(free)) return { ok: false, error: `No room for a new row: every row has something on it (grid is ${rows}×${opts.cols})` };
  const slides = (r: number) => (by > 0 ? r >= at && r < free : r <= at && r > free);
  // what asked for the new row goes on it; everything else on the rows between slides one row over
  const move = <T extends GridPos>(p: T, asks: boolean): T => (asks || offGrid(p.row) ? { ...p, row: at } : slides(p.row) ? { ...p, row: p.row + by } : p);
  const blocks = chain.blocks.map((b) => (b.pos ? { ...b, pos: move(b.pos, false) } : b));
  const hints = new Map([...(opts.hints ?? [])].map(([id, h]) => [id, move(h, !placed.has(id) && open.has(id))]));
  // the shunts on those rows slide with them (they keep their ids, and the cell opened stays empty)
  const prev = opts.prev && { ...opts.prev, cells: opts.prev.cells.map((c) => (slides(c.row) ? { ...c, row: c.row + by } : c)) };
  const res = compileGrid({ blocks, edges: chain.edges }, { ...opts, hints, prev });
  if (!res.ok) return res;
  const now = new Map(res.grid.cells.filter((c) => !c.isShunt).map((c) => [c.effectId, c]));
  const onGrid = (p: GridPos) => p.row >= 0 && p.row < rows;
  const moved = chain.blocks.filter((b) => b.pos && onGrid(b.pos) && (now.get(b.id)?.row !== b.pos.row || now.get(b.id)?.col !== b.pos.col)).map((b) => b.id);
  return { ...res, moved, strategy: 'slide', slid: by };
}

export function compileGrid(chain: Chain, input: CompileOptions): CompileResult {
  const side = sideHints(chain, input);
  const opts = { ...input, hints: side.hints };
  const slid = slideRows(chain, opts, side.open);
  if (slid) return slid;
  const { rows, cols } = opts;
  // the row a block goes on when nothing says where: the middle (row 3 on a 6-row grid, row 2 on a 4-row one)
  const defaultRow = centreCell(rows, cols).row;
  const current = new Map(chain.blocks.filter((b) => b.pos).map((b) => [b.id, b.pos!]));
  const given = (id: number) => current.get(id) ?? opts.hints?.get(id);

  const attempt = (hints: Map<number, Hint> | null) => {
    if (!hints) return null;
    const hintOf = (id: number) => hints.get(id) ?? given(id);
    const reserved = new Set([...current.keys()].map((id) => hints.get(id)).filter((h) => h !== undefined).map((h) => key(h.row, h.col)));
    const placed = placeBlocks(chain, rows, cols, hintOf, defaultRow, reserved);
    if (!placed.ok) return placed;
    const routed = route(chain, placed.pos, rows, opts.prev);
    if (!routed.ok) return routed;
    const moved = chain.blocks.filter((b) => b.pos && (placed.pos.get(b.id)!.row !== b.pos.row || placed.pos.get(b.id)!.col !== b.pos.col)).map((b) => b.id);
    return { ok: true as const, cells: routed.cells, moved };
  };
  const done = (r: { cells: GridCell[]; moved: number[] }, strategy: 'stable' | 'compact'): CompileResult => ({
    ok: true,
    grid: { model: opts.model, name: opts.name, rows, cols, cells: r.cells },
    moved: r.moved,
    strategy
  });

  // a new block that can't join its line's order (its hint is behind something it feeds) just finds room
  const lines = (squeeze: [number, number] | null) => lineHints(chain, given, squeeze) ?? lineHints(chain, given, squeeze, false);
  const stable = attempt(lines(null));
  if (stable?.ok && (!stable.moved.length || opts.pushOnly)) return done(stable, 'stable');

  // Pushes blocks along, or doesn't fit as it is: squeeze out spare columns instead, moving as few
  // blocks as possible. Try every run of columns to squeeze, and keep the one that moves the fewest
  // blocks, if that is fewer than pushing does.
  let best: { cells: GridCell[]; moved: number[] } | null = null;
  const edges = [...new Set([...current.values()].map((p) => p.col))].sort((a, b) => a - b);
  edges.push(cols);
  for (let i = 0; i < edges.length - 1; i++)
    for (let j = i + 1; j < edges.length; j++) {
      const r = attempt(lines([edges[i], edges[j]]));
      if (r?.ok && (!best || r.moved.length < best.moved.length)) best = r;
    }
  if (best && (!stable?.ok || best.moved.length < stable.moved.length)) return done(best, 'compact');
  if (stable?.ok) return done(stable, 'stable');
  return { ok: false, error: `${stable?.error ?? 'The new blocks contradict the wiring'} (grid is ${rows}×${cols})` };
}

/** Compile `chain` onto the grid as it is now: same size and model, keeping its shunt ids. */
export const compileOn = (grid: Grid, chain: Chain, extra: Partial<CompileOptions> = {}) =>
  compileGrid(chain, { rows: grid.rows, cols: grid.cols, model: grid.model, name: grid.name, prev: grid, ...extra });
