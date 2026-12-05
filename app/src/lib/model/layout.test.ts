// The chain view's layout follows the device grid. Checked on every offline preset and on random
// presets: blocks keep their order both ways, no view row or column is empty, no wire runs behind
// a block, and no wire handle sits under a tile.
import { describe, expect, it } from 'vitest';
import type { BlockInfo, Chain, Grid } from './types';
import { gridToChain } from './chain';
import { computeLayout, type Layout } from './layout';
import { findSlots, withGaps } from './gaps';
import { compileGrid } from './compile';
import { branchAtShunt } from './ops';
import { moveOptions } from './move';
import { MOCK_PRESETS } from '../presets';
import { mulberry32, randomGrid } from './testing';
import catalogJson from '../data/fm9-blocks.json';

const catalog = catalogJson as BlockInfo[];
const TILE_W = 0.39; // half a tile, in columns (152 px of a 196 px pitch)
const TILE_H = 0.355; // half a tile, in rows (88 px of a 124 px pitch)

function expectFollowsGrid(chain: Chain, l: Layout) {
  const placed = chain.blocks.filter((b) => b.pos);
  for (const a of placed)
    for (const b of placed) {
      const na = l.nodes.get(a.id)!;
      const nb = l.nodes.get(b.id)!;
      expect(Math.sign(nb.x - na.x), `${a.name} / ${b.name}: left-right`).toBe(Math.sign(b.pos!.col - a.pos!.col));
      expect(Math.sign(nb.y - na.y), `${a.name} / ${b.name}: above-below`).toBe(Math.sign(b.pos!.row - a.pos!.row));
    }
  const xs = new Set([...l.nodes.values()].map((n) => n.x));
  const ys = new Set([...l.nodes.values()].map((n) => n.y));
  expect(xs.size, 'every view column has a block').toBe(l.width);
  expect(ys.size, 'every view row has a block').toBe(l.height);
  const cells = [...l.nodes.values()].map((n) => `${n.x},${n.y}`);
  expect(new Set(cells).size, 'no two tiles share a cell').toBe(cells.length);
}

function expectCleanWires(l: Layout) {
  const nodes = [...l.nodes.values()];
  for (const e of l.edges) {
    for (let i = 1; i < e.points.length; i++) {
      const [x1, y1] = e.points[i - 1];
      const [x2, y2] = e.points[i];
      expect(x1 === x2 || y1 === y2, 'segments are horizontal or vertical').toBe(true);
      expect(x2 >= x1, 'wires never run backwards').toBe(true);
      if (y1 === y2) {
        // a horizontal run: no tile but its own ends' along the way
        const behind = nodes.find((n) => n.id !== e.from && n.id !== e.to && Math.abs(n.y - y1) < TILE_H && n.x > x1 && n.x < x2);
        expect(behind, `${e.from}→${e.to} runs behind ${behind?.id}`).toBeUndefined();
      } else {
        // a vertical run: only between columns, never through a tile
        const through = nodes.find((n) => Math.abs(n.x - x1) < TILE_W && n.y > Math.min(y1, y2) && n.y < Math.max(y1, y2));
        expect(through, `${e.from}→${e.to} crosses through ${through?.id}`).toBeUndefined();
      }
    }
    const [mx, my] = e.mid;
    const under = nodes.find((n) => Math.abs(n.x - mx) < TILE_W && Math.abs(n.y - my) < TILE_H);
    expect(under, `${e.from}→${e.to}: its handle is under ${under?.id}`).toBeUndefined();
  }
}

const check = (grid: Grid) => {
  const chain = gridToChain(grid, catalog);
  for (const c of [chain, withGaps(chain).chain]) {
    const l = computeLayout(c);
    expectFollowsGrid(c, l);
    expectCleanWires(l);
  }
};

describe('layout follows the grid', () => {
  for (const p of MOCK_PRESETS.filter((m) => m.id !== 'empty')) it(p.label, () => check(p.grid()));

  it('after every drag on the offline presets', () => {
    for (const p of MOCK_PRESETS.filter((m) => m.id !== 'empty')) {
      const grid = p.grid();
      const chain = gridToChain(grid, catalog);
      for (const b of chain.blocks) for (const plan of moveOptions(chain, grid, b.id)) if (plan.ok) check(plan.grid);
    }
  }, 60_000);

  it('on 150 random presets', () => {
    for (let seed = 1; seed <= 150; seed++) check(seed % 3 === 0 ? randomGrid(mulberry32(seed), 4, 12) : randomGrid(mulberry32(seed), 6, 14));
  });

  it('routes a dry wire round the block it would pass behind, through the gap between rows', () => {
    const grid = MOCK_PRESETS.find((m) => m.id === 'twin')!.grid();
    const l = computeLayout(gridToChain(grid, catalog));
    const dry = l.edges.find((e) => e.from === 78 && e.to === 54)!; // Chorus → EQ, past the Delay
    const row = l.nodes.get(70)!.y;
    expect(dry.points.some(([, y]) => y !== row && y % 1 !== 0)).toBe(true);
    expect(l.height).toBe(2); // no lane of its own
  });

  it('bends a wire right after a split and right before a merge', () => {
    const grid = MOCK_PRESETS.find((m) => m.id === 'gift')!.grid();
    const l = computeLayout(gridToChain(grid, catalog));
    const n = (id: number) => l.nodes.get(id)!;
    const wire = (a: number, b: number) => l.edges.find((e) => e.from === a && e.to === b)!;
    // Input splits to Wah (a row up) and Vol/Pan: the wire goes up just after Input
    expect(wire(37, 94).points[1]).toEqual([n(37).x + 0.5, n(37).y]);
    expect(wire(37, 94).points[2]).toEqual([n(37).x + 0.5, n(94).y]);
    // Wah and Vol/Pan merge into Drive (a row up from Vol/Pan): the wire goes up just before Drive
    const merge = wire(102, 118).points;
    expect(merge[merge.length - 2]).toEqual([n(118).x - 0.5, n(118).y]);
  });

  it('puts the Shunts preset’s two parallel shunts on neighbouring view rows, so they stack', () => {
    const g = withGaps(gridToChain(MOCK_PRESETS.find((m) => m.id === 'slots')!.grid(), catalog));
    const l = computeLayout(g.chain);
    const slots = [...g.gaps.values()].filter((s) => s.pos.col === 6);
    expect(slots.map((s) => [s.pos.row, s.count])).toEqual([[1, 2], [2, 2]]);
    const [a, b] = slots.map((s) => l.nodes.get(s.id)!);
    expect(a.x).toBe(b.x);
    expect(Math.abs(a.y - b.y)).toBe(1);
  });

  it('runs every input of a block through the shunt before it, as on the device', () => {
    // Shunts preset: a branch above the wide shunt before Drive. Compressor 1's dry wire and the new
    // block's output both run through the shunt left at r3c4 into Drive: both wires go into its tile.
    const grid = MOCK_PRESETS.find((m) => m.id === 'slots')!.grid();
    const chain = gridToChain(grid, catalog);
    const s = findSlots(chain).find((x) => x.to === 118)!;
    const x = catalog.find((b) => b.name === 'Compressor 2')!;
    const edit = branchAtShunt(chain, s.froms, s.to, x, { row: s.pos.row - 1, col: s.pos.col }, -1);
    const res = compileGrid(edit.chain, { rows: grid.rows, cols: grid.cols, model: grid.model, name: grid.name, prev: grid, hints: edit.hints });
    if (!res.ok) throw new Error(res.error);
    const after = gridToChain(res.grid, catalog);
    const g = withGaps(after);
    const shunt = [...g.gaps.values()].find((v) => v.to === 118)!;
    expect(shunt.froms.sort()).toEqual([46, x.effectId].sort());
    expect(g.chain.edges.filter((e) => e.to === 118)).toEqual([{ from: shunt.id, to: 118 }]); // one wire on into Drive
    expect(g.chain.edges.filter((e) => e.to === shunt.id).map((e) => e.from).sort()).toEqual([46, x.effectId].sort());
    const l = computeLayout(g.chain);
    expectFollowsGrid(g.chain, l);
    expectCleanWires(l);
  });

  it('shows Killing (D) as its two lines, each straight on its own row', () => {
    const grid = MOCK_PRESETS.find((m) => m.id === 'killing')!.grid();
    const chain = gridToChain(grid, catalog);
    const l = computeLayout(chain);
    const y = (name: string) => l.nodes.get(chain.blocks.find((b) => b.name === name)!.id)!.y;
    const sendLine = ['Input 1', 'Pitch 1', 'Flanger 1', 'Drive 1', 'Send 1'].map(y);
    const returnLine = ['Return 1', 'Amp 1', 'Cab 1', 'GEQ 1', 'Delay 1', 'Output 1'].map(y);
    expect(new Set(sendLine).size).toBe(1);
    expect(new Set(returnLine).size).toBe(1);
    expect(sendLine[0]).toBeLessThan(returnLine[0]); // the Send line above, as on the grid
    expect(l.height).toBe(2);
    expect(l.edges.every((e) => e.points.length === 2)).toBe(true); // no wire changes rows
  });

  it('treats two separate chains alike: neither is the main one', () => {
    const blk = (id: number, row: number, col: number) => ({ id, name: `#${id}`, family: catalog.find((b) => b.effectId === id)!.family, pos: { row, col } });
    const in2 = catalog.find((b) => b.name === 'Input 2')!.effectId;
    const out2 = catalog.find((b) => b.name === 'Output 2')!.effectId;
    // Input 1 → Amp → Output 1 on grid row 2, Input 2 → Reverb → Output 2 on row 4
    const chain = {
      blocks: [blk(37, 1, 0), blk(58, 1, 1), blk(42, 1, 2), blk(in2, 3, 0), blk(66, 3, 3), blk(out2, 3, 4)],
      edges: [{ from: 37, to: 58 }, { from: 58, to: 42 }, { from: in2, to: 66 }, { from: 66, to: out2 }]
    };
    const l = computeLayout(chain);
    expectFollowsGrid(chain, l);
    expectCleanWires(l);
    expect(Object.keys([...l.nodes.values()][0]).sort()).toEqual(['id', 'x', 'y']);
  });

  it('gives a block not placed yet (a preview) a cell of its own next to its inputs', () => {
    const grid = MOCK_PRESETS.find((m) => m.id === 'gift')!.grid();
    const chain = gridToChain(grid, catalog);
    const extra = { id: 66, name: 'Reverb 1', family: 'reverb' }; // between Amp and Cab, not on the grid
    const edges = chain.edges.filter((e) => !(e.from === 58 && e.to === 62));
    edges.push({ from: 58, to: 66 }, { from: 66, to: 62 });
    const l = computeLayout({ blocks: [...chain.blocks, extra], edges });
    const n = (id: number) => l.nodes.get(id)!;
    expect(n(66).y).toBe(n(58).y);
    expect(n(66).x).toBe(n(58).x + 1);
    expect(n(62).x).toBe(n(66).x + 1);
    const cells = [...l.nodes.values()].map((x) => `${x.x},${x.y}`);
    expect(new Set(cells).size).toBe(cells.length);
    expectCleanWires(l);
  });
});
