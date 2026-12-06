// The compiler keeps a preset's shape. Every block stays on its row and in its order there (lines stay
// lines, however many a preset has); an edit that doesn't fit squeezes out spare columns, moving as
// few blocks as it can; one that still doesn't fit is refused rather than re-arranging the preset.
import { describe, expect, it } from 'vitest';
import type { BlockInfo, Chain, Grid } from './types';
import { SHUNT_BASE } from './types';
import { gridToChain } from './chain';
import { compileGrid } from './compile';
import { applyOps, diffGrids, gridSignature } from './diff';
import { branchAtShunt, branchFromEdge, connectAll, insertAfter, insertAtShunt, insertBefore, insertOnEdge, parallelTo, replaceBlock, type ChainEdit } from './ops';
import { findSlots } from './gaps';
import { MOCK_PRESETS } from '../presets';
import { mulberry32, randomGrid } from './testing';
import catalogJson from '../data/fm9-blocks.json';

const catalog = catalogJson as BlockInfo[];
const info = (name: string) => catalog.find((b) => b.name === name)!;
const nameOf = (id: number) => (id >= SHUNT_BASE ? 'Shunt' : (catalog.find((b) => b.effectId === id)?.name ?? `#${id}`));
const chainOf = (g: Grid) => gridToChain(g, catalog);
const edgeSet = (c: Chain) => c.edges.map((e) => `${e.from}>${e.to}`).sort();
const compile = (g: Grid, edit: ChainEdit) => compileGrid(edit.chain, { rows: g.rows, cols: g.cols, model: g.model, name: g.name, prev: g, hints: edit.hints });

/** Every add the chain view offers, with one stand-in block. */
function allAdds(chain: Chain): ChainEdit[] {
  const used = new Set(chain.blocks.map((b) => b.id));
  const x = catalog.find((b) => !used.has(b.effectId) && b.family !== 'input' && b.family !== 'output')!;
  return [
    ...chain.edges.flatMap((e) => [insertOnEdge(chain, e, x), branchFromEdge(chain, e, x, -1), branchFromEdge(chain, e, x, 1)]),
    ...chain.blocks.flatMap((b) => [parallelTo(chain, b.id, x, -1), parallelTo(chain, b.id, x, 1), insertBefore(chain, b.id, x), insertAfter(chain, b.id, x)])
  ];
}

/** Blocks on each row, left to right. */
const rowOrder = (c: Chain, ids: Set<number>) => {
  const rows = new Map<number, number[]>();
  for (const b of [...c.blocks].filter((x) => ids.has(x.id)).sort((p, q) => p.pos!.col - q.pos!.col)) rows.set(b.pos!.row, [...(rows.get(b.pos!.row) ?? []), b.id]);
  return [...rows].sort((a, b) => a[0] - b[0]);
};

function expectShapeKept(grid: Grid, edit: ChainEdit) {
  const before = chainOf(grid);
  const res = compile(grid, edit);
  if (!res.ok) return res;
  const after = chainOf(res.grid);
  expect(edgeSet(after), `${edit.label}: wiring`).toEqual(edgeSet(edit.chain));
  const old = new Set(before.blocks.map((b) => b.id));
  // a block keeps its row, unless rows slid over to make room for one off the grid: then a whole line
  // moves one row, together, and the lines keep their order
  const rowNow = (id: number) => after.blocks.find((x) => x.id === id)!.pos!.row;
  for (const b of before.blocks) expect(rowNow(b.id) - b.pos!.row, `${edit.label}: ${b.name} keeps its row`).toBe(res.strategy === 'slide' && rowNow(b.id) !== b.pos!.row ? res.slid : 0);
  for (const b of before.blocks) for (const c of before.blocks) if (b.pos!.row === c.pos!.row) expect(rowNow(b.id), `${edit.label}: ${b.name} and ${c.name} stay in line`).toBe(rowNow(c.id));
  const lines = (c: Chain) => rowOrder(c, old).map(([, ids]) => ids);
  expect(lines(after), `${edit.label}: order on each row`).toEqual(lines(before));
  const written = applyOps(grid, diffGrids(grid, res.grid), nameOf);
  expect(gridSignature(written)).toBe(gridSignature(res.grid));
  return res;
}

describe('compile keeps the preset’s shape', () => {
  it('every add on every offline preset and on 60 random ones', () => {
    const grids: Grid[] = MOCK_PRESETS.filter((p) => p.id !== 'empty').map((p) => p.grid());
    for (let s = 1; s <= 60; s++) grids.push(s % 3 === 0 ? randomGrid(mulberry32(s), 4, 12) : randomGrid(mulberry32(s), 6, 14));
    let ok = 0;
    let refused = 0;
    for (const g of grids)
      for (const edit of allAdds(chainOf(g))) {
        const res = expectShapeKept(g, edit);
        if (res.ok) ok++;
        else {
          expect(res.error).toMatch(/room|route|fit/i);
          refused++;
        }
      }
    expect(ok).toBeGreaterThan(3000);
    expect(refused / (ok + refused)).toBeLessThan(0.05);
  }, 60_000);

  it('leaves one line alone when inserting into the other (Killing (D))', () => {
    const grid = MOCK_PRESETS.find((m) => m.id === 'killing')!.grid();
    const chain = chainOf(grid);
    const id = (n: string) => chain.blocks.find((b) => b.name === n)!.id;
    const returnLine = ['Return 1', 'Amp 1', 'Cab 1', 'GEQ 1', 'Delay 1', 'Output 1'].map(id);
    for (const [a, b] of [['Input 1', 'Pitch 1'], ['Drive 1', 'Send 1'], ['Pitch 1', 'Flanger 1']]) {
      const res = expectShapeKept(grid, insertOnEdge(chain, { from: id(a), to: id(b) }, info('Chorus 1')));
      expect(res.ok).toBe(true);
      if (res.ok) for (const r of returnLine) expect(res.moved).not.toContain(r);
    }
  });

  it('makes room by squeezing out spare columns, moving only the blocks it has to', () => {
    // FM3 row 2: Input c1, two spare columns, then Comp … Output packed into c4–c12
    const ids = [37, 46, 90, 118, 58, 62, 70, 78, 106, 42]; // Input, Comp, Phaser, Drive, Amp, Cab, Delay, Chorus, Tremolo, Output
    const cols = [0, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    const blocks = ids.map((id, i) => ({ id, name: nameOf(id), family: catalog.find((b) => b.effectId === id)!.family, pos: { row: 1, col: cols[i] } }));
    const edges = ids.slice(1).map((id, i) => ({ from: ids[i], to: id }));
    const built = compileGrid({ blocks, edges }, { rows: 4, cols: 12, model: 'fm3', name: 'packed' });
    if (!built.ok) throw new Error(built.error);
    const grid = built.grid;
    const res = expectShapeKept(grid, insertOnEdge(chainOf(grid), { from: 118, to: 58 }, info('Reverb 1'))); // Drive → Amp
    expect(res.ok && res.strategy).toBe('compact');
    if (!res.ok) return;
    expect(res.moved.sort()).toEqual([46, 90, 118].sort()); // Comp, Phaser, Drive slide left; Amp onwards stay
  });

  it('changes a block in its own cell, keeping its connections and moving nothing', () => {
    const grids: Grid[] = MOCK_PRESETS.filter((p) => p.id !== 'empty').map((p) => p.grid());
    for (let s = 1; s <= 20; s++) grids.push(randomGrid(mulberry32(s), 6, 14));
    for (const g of grids) {
      const c = chainOf(g);
      const used = new Set(c.blocks.map((b) => b.id));
      const x = catalog.find((b) => !used.has(b.effectId) && b.family !== 'input' && b.family !== 'output')!;
      for (const b of c.blocks) {
        const edit = replaceBlock(c, b.id, x);
        const res = compile(g, edit);
        expect(res.ok, `${edit.label}`).toBe(true);
        if (!res.ok) continue;
        const after = chainOf(res.grid);
        expect(after.blocks.find((k) => k.id === x.effectId)!.pos, edit.label).toEqual(b.pos);
        expect(res.moved, edit.label).toEqual([]);
        expect(edgeSet(after), edit.label).toEqual(edgeSet(edit.chain));
        const ops = diffGrids(g, res.grid);
        expect(gridSignature(applyOps(g, ops, nameOf))).toBe(gridSignature(res.grid));
        // its own cell is cleared and placed; elsewhere at most a dead-end shunt is tidied away
        const here = (o: { row?: number; col?: number }) => o.row === b.pos!.row && o.col === b.pos!.col;
        for (const o of ops) if (o.kind === 'place' || o.kind === 'clear') expect(here(o) || (o.kind === 'clear' && /^Shunt/.test(o.was)), `${edit.label}: ${JSON.stringify(o)}`).toBe(true);
      }
    }
  });

  it('fills a shunt, or branches right above or below it, moving nothing', () => {
    const grids: Grid[] = MOCK_PRESETS.filter((p) => p.id !== 'empty').map((p) => p.grid());
    for (let s = 1; s <= 30; s++) grids.push(randomGrid(mulberry32(s), 6, 14));
    let tried = 0;
    let merged = 0; // shunts that several inputs run through
    for (const g of grids) {
      const c = chainOf(g);
      const used = new Set(c.blocks.map((b) => b.id));
      const x = catalog.find((b) => !used.has(b.effectId) && b.family !== 'input' && b.family !== 'output')!;
      // a cell with a block or another shunt in it is taken: a branch there goes further out (see below)
      const taken = new Set(g.cells.map((k) => `${k.row},${k.col}`));
      for (const s of findSlots(c)) {
        if (!Number.isInteger(s.pos.row)) continue;
        for (const dir of [0, -1, 1] as const) {
          const at = { row: s.pos.row + dir, col: s.pos.col };
          if (at.row < 0 || at.row >= g.rows || (dir !== 0 && taken.has(`${at.row},${at.col}`))) continue;
          const edit = dir === 0 ? insertAtShunt(c, s.froms, s.to, x, at) : branchAtShunt(c, s.froms, s.to, x, at, dir);
          const res = compile(g, edit);
          if (!res.ok) continue; // a branch may not route; the button is hidden then
          tried++;
          if (s.froms.length > 1) merged++;
          expect(chainOf(res.grid).blocks.find((k) => k.id === x.effectId)!.pos, edit.label).toEqual(at);
          if (dir === 0) expect(res.moved, edit.label).toEqual([]);
          // everything that ran through the shunt now runs through the new block
          const after = chainOf(res.grid);
          for (const p of s.froms) expect(after.edges.some((e) => e.from === p && e.to === x.effectId), edit.label).toBe(true);
          expect(after.edges.some((e) => e.from === x.effectId && e.to === s.to), edit.label).toBe(true);
          if (dir === 0) for (const p of s.froms) expect(after.edges.some((e) => e.from === p && e.to === s.to), edit.label).toBe(false);
        }
      }
    }
    expect(tried).toBeGreaterThan(50);
    expect(merged).toBeGreaterThan(0);
  });

  it('puts an add on the wire out of a shunt tile in the last column of the tile (Shunts)', () => {
    // fill the first of the upper pair of shunts, Amp 1 → Cab 1: that leaves one shunt there, level
    // with the wire out of the lower pair, Amp 2 → Cab 2, so a + on that wire stands for that column
    let grid = MOCK_PRESETS.find((m) => m.id === 'slots')!.grid();
    const slotTo = (c: Chain, name: string) => findSlots(c).find((s) => s.to === info(name).effectId)!;
    const upper = slotTo(chainOf(grid), 'Cab 1');
    const filled = compile(grid, insertAtShunt(chainOf(grid), upper.froms, upper.to, info('Compressor 2'), upper.pos));
    if (!filled.ok) throw new Error(filled.error);
    grid = filled.grid;
    const lower = slotTo(chainOf(grid), 'Cab 2');
    expect([lower.pos.row, lower.pos.col, lower.count]).toEqual([2, 6, 2]);
    const last = { row: lower.pos.row, col: lower.pos.col + lower.count - 1 };
    const cellOf = (g: Grid, name: string) => g.cells.filter((c) => c.name === name).map((c) => [c.row, c.col]);
    const ins = compile(grid, insertOnEdge(chainOf(grid), { from: lower.from, to: lower.to }, info('Chorus 1'), last));
    expect(ins.ok && ins.moved).toEqual([]);
    if (ins.ok) expect(cellOf(ins.grid, 'Chorus 1')).toEqual([[2, 7]]);
    for (const dir of [-1, 1] as const) {
      const br = compile(grid, branchFromEdge(chainOf(grid), { from: lower.from, to: lower.to }, info('Chorus 1'), dir, last));
      if (br.ok) expect(cellOf(br.grid, 'Chorus 1')[0][1]).toBe(7);
    }
    // without an aim it still goes right after Amp 2, as the + on the wire into the tile does
    const plain = compile(grid, insertOnEdge(chainOf(grid), { from: lower.from, to: lower.to }, info('Chorus 1')));
    if (plain.ok) expect(cellOf(plain.grid, 'Chorus 1')).toEqual([[2, 6]]);
  });

  it('an add after a block that feeds two takes over both, and before one fed by two, both (Shunts)', () => {
    const grid = MOCK_PRESETS.find((m) => m.id === 'slots')!.grid();
    const c = chainOf(grid);
    const [drv, x, y] = [info('Drive 1'), info('Chorus 1'), info('Flanger 1')].map((b) => b.effectId);
    const after = expectShapeKept(grid, insertAfter(c, drv, info('Chorus 1')));
    if (!after.ok) throw new Error(after.error);
    // Drive steps left into the spare columns before it, rather than both Amps (and on) stepping right
    expect(after.moved).toEqual([drv]);
    const ca = chainOf(after.grid);
    expect(ca.edges.filter((e) => e.from === drv).map((e) => e.to)).toEqual([x]);
    expect(ca.edges.filter((e) => e.from === x).map((e) => e.to).sort()).toEqual([info('Amp 1').effectId, info('Amp 2').effectId].sort());
    const peq = info('Parametric EQ 1').effectId;
    const before = expectShapeKept(grid, insertBefore(c, peq, info('Flanger 1')));
    if (!before.ok) throw new Error(before.error);
    const cb = chainOf(before.grid);
    expect(cb.edges.filter((e) => e.to === peq).map((e) => e.from)).toEqual([y]);
    expect(cb.edges.filter((e) => e.to === y).map((e) => e.from).sort()).toEqual([info('Cab 1').effectId, info('Cab 2').effectId].sort());
  });

  it('connects several at once, and refuses ones already there or that loop back', () => {
    const grid = MOCK_PRESETS.find((m) => m.id === 'slots')!.grid();
    const c = chainOf(grid);
    // what runs into Drive's shunt (Compressor) on to Amp 2 as well, and Amp 1 on to Cab 2
    const edit = connectAll(c, [{ from: 46, to: 59 }, { from: 58, to: 63 }]);
    expect(edit.label).toBe('Connect Compressor 1 → Amp 2, Amp 1 → Cab 2');
    const res = expectShapeKept(grid, edit);
    expect(res.ok).toBe(true);
    expect(() => connectAll(c, [{ from: 46, to: 118 }])).toThrow(/already/);
    expect(() => connectAll(c, [{ from: 62, to: 46 }])).toThrow(/back into itself/);
  });

  it('refuses an edit that cannot fit, rather than re-arranging the preset', () => {
    const grid = MOCK_PRESETS.find((m) => m.id === 'fm3')!.grid(); // 12 blocks in 12 columns
    const res = compile(grid, insertOnEdge(chainOf(grid), { from: 46, to: 90 }, info('Reverb 2')));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/room/i);
  });
});

describe('compile: room beside the top and bottom rows', () => {
  const cell = (name: string, row: number, col: number, fromRows: number[] = []) => ({ row, col, effectId: info(name).effectId, name, isShunt: false, fromRows });
  /** Input → Amp → Output along one row of a 6×14 grid, plus any other cells. */
  const lineOn = (row: number, ...more: ReturnType<typeof cell>[]): Grid => ({
    model: 'fm9',
    name: 't',
    rows: 6,
    cols: 14,
    cells: [cell('Input 1', row, 0), cell('Amp 1', row, 1, [row]), cell('Output 1', row, 2, [row]), ...more]
  });
  const AMP = info('Amp 1').effectId;
  const at = (g: Grid, name: string) => {
    const c = g.cells.find((x) => x.name === name)!;
    return [c.row, c.col];
  };

  it('adds above a block on the top row by sliding that row down one', () => {
    const grid = lineOn(0);
    const res = expectShapeKept(grid, parallelTo(chainOf(grid), AMP, info('Drive 1'), -1));
    expect(res.ok && res.strategy).toBe('slide');
    if (!res.ok) return;
    expect(res.slid).toBe(1);
    expect(at(res.grid, 'Drive 1')).toEqual([0, 1]);
    expect(['Input 1', 'Amp 1', 'Output 1'].map((n) => at(res.grid, n))).toEqual([[1, 0], [1, 1], [1, 2]]);
    expect(res.moved.map(nameOf).sort()).toEqual(['Amp 1', 'Input 1', 'Output 1']);
  });

  it('adds below a block on the bottom row by sliding that row up one, and branches the same way', () => {
    const grid = lineOn(5);
    const add = expectShapeKept(grid, parallelTo(chainOf(grid), AMP, info('Drive 1'), 1));
    expect(add.ok && add.strategy).toBe('slide');
    if (add.ok) expect([at(add.grid, 'Drive 1'), at(add.grid, 'Amp 1')]).toEqual([[5, 1], [4, 1]]);
    const c = chainOf(grid);
    const branch = expectShapeKept(grid, branchFromEdge(c, c.edges.find((e) => e.to === AMP)!, info('Drive 1'), 1));
    expect(branch.ok && branch.strategy).toBe('slide');
    if (branch.ok) expect(at(branch.grid, 'Drive 1')[0]).toBe(5);
  });

  it('slides only the rows between the edge and the nearest free row', () => {
    // a second line on row 3: rows 1 and 2 are free, so only row 0 slides
    const grid = lineOn(0, cell('Input 2', 2, 0), cell('Delay 1', 2, 1, [2]), cell('Output 2', 2, 2, [2]));
    const res = expectShapeKept(grid, parallelTo(chainOf(grid), AMP, info('Drive 1'), -1));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.moved.map(nameOf).sort()).toEqual(['Amp 1', 'Input 1', 'Output 1']);
    expect(at(res.grid, 'Delay 1')).toEqual([2, 1]);
  });

  it('opens the new row right beside the block when its side is full up to the edge', () => {
    // Drive above the Amp on row 1, the Amp on row 2: "above the Amp" opens a row between them, and only
    // the Amp's line slides (down, to the free row 3); the Drive stays put
    const grid = lineOn(1, cell('Drive 1', 0, 1, [1]));
    grid.cells.find((c) => c.name === 'Output 1')!.fromRows = [0, 1];
    const res = expectShapeKept(grid, parallelTo(chainOf(grid), AMP, info('Cab 1'), -1));
    expect(res.ok && res.strategy).toBe('slide');
    if (!res.ok) return;
    expect([at(res.grid, 'Drive 1'), at(res.grid, 'Cab 1'), at(res.grid, 'Amp 1')]).toEqual([[0, 1], [1, 1], [2, 1]]);
    expect(res.moved.map(nameOf).sort()).toEqual(['Amp 1', 'Input 1', 'Output 1']);
  });

  it('slides only the line of the block it is beside (Killing (D): above the Amp)', () => {
    // Input → … → Send on row 1, Return → Amp → … → Output on row 2. Above the Amp is the Pitch, and
    // above that the edge: the Return line slides down a row, and the Input line stays where it is
    const grid = MOCK_PRESETS.find((m) => m.id === 'killing')!.grid();
    const chain = chainOf(grid);
    const amp = chain.blocks.find((b) => b.name.startsWith('Amp'))!;
    const res = expectShapeKept(grid, parallelTo(chain, amp.id, info('Cab 2'), -1));
    expect([res.ok && res.strategy, res.ok && res.slid]).toEqual(['slide', 1]);
    if (!res.ok) return;
    const row = (id: number) => res.grid.cells.find((c) => !c.isShunt && c.effectId === id)!.row;
    expect(row(info('Cab 2').effectId)).toBe(1);
    for (const b of chain.blocks) expect(row(b.id), b.name).toBe(b.pos!.row === 0 ? 0 : 2);
    expect(res.moved.sort()).toEqual(chain.blocks.filter((b) => b.pos!.row === 1).map((b) => b.id).sort());
  });

  it('treats a shunt beside the block as taken (Killing (D): above the Cab)', () => {
    // above the Cab is the Input line's shunt, and above that the edge. The new block doesn't take the
    // shunt's cell (that would send the Input line's signal on a detour below the Cab): the Return line
    // slides down a row instead, the new block goes between the lines, and the shunt stays where it is
    const grid = MOCK_PRESETS.find((m) => m.id === 'killing')!.grid();
    const chain = chainOf(grid);
    const cab = chain.blocks.find((b) => b.name.startsWith('Cab'))!;
    const shunt = grid.cells.find((c) => c.isShunt)!;
    expect([shunt.row, shunt.col]).toEqual([cab.pos!.row - 1, cab.pos!.col]);
    const res = expectShapeKept(grid, parallelTo(chain, cab.id, info('Cab 2'), -1));
    expect(res.ok && res.strategy).toBe('slide');
    if (!res.ok) return;
    expect(at(res.grid, 'Cab 2')).toEqual([cab.pos!.row, cab.pos!.col]);
    expect(res.grid.cells.filter((c) => c.isShunt).map((c) => [c.effectId, c.row, c.col])).toEqual([[shunt.effectId, shunt.row, shunt.col]]);
    expect(res.moved.sort()).toEqual(chain.blocks.filter((b) => b.pos!.row === cab.pos!.row).map((b) => b.id).sort());
  });

  it('refuses when every row has a block on it', () => {
    const grid: Grid = { ...lineOn(0), rows: 4, cols: 12 };
    grid.cells.push(cell('Drive 1', 1, 1, [0]), cell('Cab 1', 2, 1, [0]), cell('Delay 1', 3, 1, [0]));
    grid.cells.find((c) => c.name === 'Output 1')!.fromRows = [0, 1, 2, 3];
    const res = compile(grid, parallelTo(chainOf(grid), AMP, info('Reverb 1'), -1));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/room for a new row/);
  });

  it('an add above or below a block, or a branch beside a connection, always lands on that side', () => {
    const grids: Grid[] = MOCK_PRESETS.filter((p) => p.id !== 'empty').map((p) => p.grid());
    for (let s = 1; s <= 40; s++) grids.push(s % 3 === 0 ? randomGrid(mulberry32(s), 4, 12) : randomGrid(mulberry32(s), 6, 14));
    let landed = 0;
    for (const g of grids) {
      const chain = chainOf(g);
      const used = new Set(chain.blocks.map((b) => b.id));
      const x = catalog.find((b) => !used.has(b.effectId) && b.family !== 'input' && b.family !== 'output')!;
      const tries = [
        ...chain.blocks.flatMap((b) => ([-1, 1] as const).map((dir) => ({ edit: parallelTo(chain, b.id, x, dir), beside: b.id, dir }))),
        ...chain.edges.flatMap((e) => ([-1, 1] as const).map((dir) => ({ edit: branchFromEdge(chain, e, x, dir), beside: e.from, dir })))
      ];
      for (const { edit, beside, dir } of tries) {
        const res = compile(g, edit);
        if (!res.ok) continue;
        const row = (id: number) => res.grid.cells.find((c) => !c.isShunt && c.effectId === id)!.row;
        expect(Math.sign(row(x.effectId) - row(beside)), `${edit.label} beside ${nameOf(beside)} on ${g.name}`).toBe(dir);
        landed++;
      }
    }
    expect(landed).toBeGreaterThan(500);
  });
});
