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
  for (const b of before.blocks) expect(after.blocks.find((x) => x.id === b.id)!.pos!.row, `${edit.label}: ${b.name} keeps its row`).toBe(b.pos!.row);
  expect(rowOrder(after, old), `${edit.label}: order on each row`).toEqual(rowOrder(before, old));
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
      const taken = new Set(c.blocks.map((b) => `${b.pos!.row},${b.pos!.col}`));
      for (const s of findSlots(c)) {
        if (!Number.isInteger(s.pos.row)) continue;
        for (const dir of [0, -1, 1] as const) {
          const at = { row: s.pos.row + dir, col: s.pos.col };
          if (at.row < 0 || at.row >= g.rows || taken.has(`${at.row},${at.col}`)) continue;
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
