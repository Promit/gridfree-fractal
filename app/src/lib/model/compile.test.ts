// The compiler keeps a preset's shape. Every block stays on its row and in its order there (lines stay
// lines, however many a preset has); an edit that doesn't fit squeezes out spare columns, moving as
// few blocks as it can; one that still doesn't fit is refused rather than re-arranging the preset.
import { describe, expect, it } from 'vitest';
import type { BlockInfo, Chain, Grid } from './types';
import { SHUNT_BASE } from './types';
import { gridToChain } from './chain';
import { compileGrid } from './compile';
import { applyOps, diffGrids, gridSignature } from './diff';
import { branchFromEdge, insertAfter, insertBefore, insertOnEdge, parallelTo, type ChainEdit } from './ops';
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

  it('refuses an edit that cannot fit, rather than re-arranging the preset', () => {
    const grid = MOCK_PRESETS.find((m) => m.id === 'fm3')!.grid(); // 12 blocks in 12 columns
    const res = compile(grid, insertOnEdge(chainOf(grid), { from: 46, to: 90 }, info('Reverb 2')));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/room/i);
  });
});
