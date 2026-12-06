import { describe, expect, it } from 'vitest';
import type { BlockInfo, Grid } from './types';
import { connectable, gridToChain } from './chain';
import { computeLayout } from './layout';
import { compileGrid } from './compile';
import { applyOps, diffGrids, gridSignature } from './diff';
import { branchFromEdge, centreCell, firstBlock, insertOnEdge, parallelTo, removeBlock, removeEdge } from './ops';
import { closeGaps, findGaps, findSlots, realEdge, withGaps } from './gaps';
import giftOfTone from '../data/fixtures/fm9-gift-of-tone.json';
import fm3Preset5 from '../data/fixtures/fm3-preset-5.json';
import catalogJson from '../data/fm9-blocks.json';

const catalog = catalogJson as BlockInfo[];
const info = (name: string) => catalog.find((b) => b.name === name)!;
const nameOf = (id: number) => catalog.find((b) => b.effectId === id)?.name ?? 'Shunt';
const fm9 = giftOfTone as Grid;
const edgeNames = (g: Grid) => {
  const c = gridToChain(g, catalog);
  const n = (id: number) => c.blocks.find((b) => b.id === id)!.name;
  return c.edges.map((e) => `${n(e.from)}>${n(e.to)}`).sort();
};

/** Compile an edited chain against `grid`, run the write plan through the device rules, and
 *  check the device would end up with exactly the target grid. */
function roundTrip(grid: Grid, edit: { chain: ReturnType<typeof gridToChain>; hints?: Map<number, { row: number; col: number }> }) {
  const res = compileGrid(edit.chain, { rows: grid.rows, cols: grid.cols, model: grid.model, name: grid.name, prev: grid, hints: edit.hints });
  if (!res.ok) throw new Error(res.error);
  const ops = diffGrids(grid, res.grid);
  const after = applyOps(grid, ops, nameOf);
  expect(gridSignature(after)).toBe(gridSignature(res.grid));
  return { res, ops, after };
}

describe('gridToChain', () => {
  it('collapses shunts into block-to-block edges (FM9 Gift of Tone)', () => {
    expect(edgeNames(fm9)).toEqual(
      ['Amp 1>Cab 1', 'Cab 1>Delay 1', 'Delay 1>Parametric EQ 1', 'Drive 1>Amp 1', 'Input 1>Volume/Pan 1', 'Input 1>Wah 1', 'Parametric EQ 1>Output 1', 'Volume/Pan 1>Drive 1', 'Wah 1>Drive 1']
        .map((s) => s.replace('Volume/Pan 1', fm9.cells.find((c) => c.effectId === 102)!.name).replace('Parametric EQ 1', fm9.cells.find((c) => c.effectId === 54)!.name))
        .sort()
    );
  });
  it('reads a straight FM3 chain', () => {
    const c = gridToChain(fm3Preset5 as Grid);
    expect(c.blocks).toHaveLength(12);
    expect(c.edges).toHaveLength(11);
  });
});

describe('computeLayout', () => {
  it('follows the grid: its rows and columns with blocks, in order, the empty ones gone', () => {
    const chain = gridToChain(fm9, catalog);
    const l = computeLayout(chain);
    const n = (id: number) => l.nodes.get(id)!;
    // Wah, Drive … Output share grid row 2; Input and Vol/Pan sit a row below, as on the device
    for (const id of [118, 58, 62, 70, 54, 42]) expect(n(id).y).toBe(n(94).y);
    expect(n(37).y).toBe(n(94).y + 1);
    expect(n(102).y).toBe(n(37).y);
    expect(l.height).toBe(2); // the 6-row grid has blocks on 2 rows
    expect(l.width).toBe(8); // 8 columns with blocks; the 4 shunt-only columns are gone
    expect(n(102).x).toBe(n(94).x); // Wah and Vol/Pan share a grid column
    expect(n(42).x).toBe(l.width - 1);
  });
  it('puts a new branch on the side it was added', () => {
    for (const dir of [-1, 1] as const) {
      const edit = branchFromEdge(gridToChain(fm9, catalog), { from: 62, to: 70 }, info('Reverb 1'), dir); // Cab → Delay
      const res = compileGrid(edit.chain, { rows: 6, cols: 14, model: 'fm9', name: 'x', prev: fm9, hints: edit.hints });
      if (!res.ok) throw new Error(res.error);
      const l = computeLayout(gridToChain(res.grid, catalog));
      expect(Math.sign(l.nodes.get(66)!.y - l.nodes.get(62)!.y)).toBe(dir);
      expect(l.nodes.get(62)!.y).toBe(l.nodes.get(70)!.y); // Cab and Delay stay on one line
    }
  });
  it('detours a dry path that would run through a block', () => {
    // Input → Amp → Output plus a direct Input → Output (dry) connection
    const chain = { blocks: [37, 58, 42].map((id) => ({ id, name: nameOf(id), family: catalog.find((b) => b.effectId === id)!.family })), edges: [{ from: 37, to: 58 }, { from: 58, to: 42 }, { from: 37, to: 42 }] };
    const l = computeLayout(chain);
    const dry = l.edges.find((e) => e.from === 37 && e.to === 42)!;
    expect(dry.points.length).toBe(6);
    expect(dry.mid[1]).not.toBe(l.nodes.get(58)!.y);
  });
  it('puts an Output added in parallel where the grid has it', () => {
    const out2 = info('Output 2').effectId;
    const add = parallelTo(gridToChain(fm9, catalog), 62, info('Output 2'), -1); // above Cab
    const res = compileGrid(add.chain, { rows: 6, cols: 14, model: 'fm9', name: 'x', prev: fm9, hints: add.hints });
    if (!res.ok) throw new Error(res.error);
    const l = computeLayout(gridToChain(res.grid, catalog));
    expect(l.nodes.get(62)!.y).toBe(l.nodes.get(58)!.y); // Cab stays on the Amp's row
    expect(l.nodes.get(out2)!.y).toBeLessThan(l.nodes.get(62)!.y); // Output 2 above it, as on the grid
  });
  it('keeps stacked branches in grid row order when a lower one grows longer', () => {
    const [x1, x2, x3] = ['Reverb 1', 'Chorus 1', 'Flanger 1'].map((n) => info(n));
    let grid = fm9;
    const step = (edit: { chain: ReturnType<typeof gridToChain>; hints?: Map<number, { row: number; col: number }> }) => {
      const r = compileGrid(edit.chain, { rows: 6, cols: 14, model: 'fm9', name: 'x', prev: grid, hints: edit.hints });
      if (!r.ok) throw new Error(r.error);
      grid = r.grid;
    };
    step(parallelTo(gridToChain(grid, catalog), 58, x1, 1)); // below Amp
    step(parallelTo(gridToChain(grid, catalog), x1.effectId, x2, 1)); // below that
    step(insertOnEdge(gridToChain(grid, catalog), { from: x2.effectId, to: 62 }, x3)); // right of the lowest one
    const chain = gridToChain(grid, catalog);
    const row = (id: number) => chain.blocks.find((b) => b.id === id)!.pos!.row;
    expect(row(x1.effectId)).toBeLessThan(row(x2.effectId)); // the grid keeps them stacked
    const l = computeLayout(chain);
    const y = (id: number) => l.nodes.get(id)!.y;
    expect(y(58)).toBeLessThan(y(x1.effectId)); // Amp, then x1, then x2/x3 below it, as on the grid
    expect(y(x1.effectId)).toBeLessThan(y(x2.effectId));
    expect(y(x2.effectId)).toBe(y(x3.effectId));
  });
  it('keeps a block whose input was cut next to the block it feeds', () => {
    const rev = info('Reverb 1').effectId;
    const drive = info('Drive 1').effectId;
    const add = parallelTo(gridToChain(fm9, catalog), 58, info('Reverb 1'), -1); // above Amp
    const r1 = compileGrid(add.chain, { rows: 6, cols: 14, model: 'fm9', name: 'x', prev: fm9, hints: add.hints });
    if (!r1.ok) throw new Error(r1.error);
    const g1 = r1.grid;
    const cut = removeEdge(gridToChain(g1, catalog), { from: drive, to: rev });
    const r2 = compileGrid(cut.chain, { rows: 6, cols: 14, model: 'fm9', name: 'x', prev: g1, hints: cut.hints });
    if (!r2.ok) throw new Error(r2.error);
    const l = computeLayout(gridToChain(r2.grid, catalog));
    expect(l.nodes.get(rev)!.x).toBe(l.nodes.get(58)!.x); // still beside Amp, feeding Cab
    expect(l.nodes.get(rev)!.y).toBeLessThan(l.nodes.get(58)!.y); // and still above
  });
  it('puts unconnected blocks where the grid has them', () => {
    const blk = (id: number, row: number, col: number) => ({ id, name: nameOf(id), family: catalog.find((b) => b.effectId === id)!.family, pos: { row, col } });
    // main: Input r2c0 → Amp r2c1 → Cab r2c2 → Output r2c3; loose: one block at r0c2, a pair r4c5 → r4c6
    const chain = {
      blocks: [blk(37, 2, 0), blk(58, 2, 1), blk(62, 2, 2), blk(42, 2, 3), blk(66, 0, 2), blk(70, 4, 5), blk(74, 4, 6)],
      edges: [{ from: 37, to: 58 }, { from: 58, to: 62 }, { from: 62, to: 42 }, { from: 70, to: 74 }]
    };
    const l = computeLayout(chain);
    const n = (id: number) => l.nodes.get(id)!;
    expect(n(66).x).toBe(n(62).x); // same grid column as Cab
    expect(n(66).y).toBeLessThan(n(62).y); // above, as on the grid
    expect(n(70).x).toBe(n(42).x + 1); // past Output (the empty grid column between is squeezed out)
    expect(n(74).x).toBe(n(70).x + 1);
    expect(n(70).y).toBeGreaterThan(n(62).y); // below
    expect(l.height).toBe(3); // the grid's three rows with blocks: no stacked-up extra rows
  });
});

describe('compile + diff', () => {
  it('an unchanged chain compiles back to the same grid with no writes', () => {
    const chain = gridToChain(fm9, catalog);
    const res = compileGrid(chain, { rows: 6, cols: 14, model: 'fm9', name: fm9.name, prev: fm9 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.moved).toEqual([]);
    expect(diffGrids(fm9, res.grid)).toEqual([]);
  });

  it('inserting into a shunt gap reuses the gap without moving anything', () => {
    const chain = gridToChain(fm9, catalog);
    const edit = insertOnEdge(chain, { from: 118, to: 58 }, info('Compressor 1')); // Drive → Amp has a shunt between
    const { res, ops } = roundTrip(fm9, edit);
    expect(res.ok && res.moved).toEqual([]);
    expect(ops.filter((o) => o.kind === 'place').map((o) => o.kind === 'place' && o.name)).toEqual(['Compressor 1']);
    expect(edgeNames(res.ok ? res.grid : fm9)).toContain('Compressor 1>Amp 1');
  });

  it('inserting between adjacent blocks moves the fewest blocks: the Amp left into spare columns, not the rest right', () => {
    const chain = gridToChain(fm9, catalog);
    const edit = insertOnEdge(chain, { from: 58, to: 62 }, info('Reverb 1')); // Amp → Cab are adjacent
    const { res } = roundTrip(fm9, edit);
    if (!res.ok) throw new Error();
    const names = res.moved.map(nameOf);
    expect(names).toEqual(['Amp 1']);
    expect(res.strategy).toBe('compact');
  });

  it('branches above and below, and parallel blocks, round-trip through the device rules', () => {
    let chain = gridToChain(fm9, catalog);
    let grid = fm9;
    for (const make of [
      (c: typeof chain) => branchFromEdge(c, { from: 62, to: 70 }, info('Reverb 1'), -1),
      (c: typeof chain) => branchFromEdge(c, { from: 62, to: 70 }, info('Chorus 1'), 1),
      (c: typeof chain) => parallelTo(c, 58, info('Amp 2'), 1)
    ]) {
      const edit = make(chain);
      const { res, after } = roundTrip(grid, edit);
      if (!res.ok) throw new Error();
      grid = after;
      chain = gridToChain(grid, catalog);
    }
    expect(edgeNames(grid)).toEqual(expect.arrayContaining(['Cab 1>Reverb 1', 'Reverb 1>Delay 1', 'Cab 1>Chorus 1', 'Chorus 1>Delay 1', 'Drive 1>Amp 2', 'Amp 2>Cab 1']));
  });

  it('removing a series block bridges the gap; removing one leg of a split does not add a dry path', () => {
    const chain = gridToChain(fm9, catalog);
    const noAmp = removeBlock(chain, 58);
    expect(noAmp.chain.edges).toContainEqual({ from: 118, to: 62 });
    const noWah = removeBlock(chain, 94); // Wah is one leg of Input → {Wah, Vol/Pan} → Drive
    expect(noWah.chain.edges).not.toContainEqual({ from: 37, to: 118 });
    roundTrip(fm9, noWah);
  });

  it('refuses a chain that cannot fit the grid', () => {
    const blocks = catalog.filter((b) => b.group === 'block').slice(0, 16);
    const chain = { blocks: blocks.map((b) => ({ id: b.effectId, name: b.name, family: b.family })), edges: blocks.slice(1).map((b, i) => ({ from: blocks[i].effectId, to: b.effectId })) };
    const res = compileGrid(chain, { rows: 6, cols: 14, model: 'fm9', name: 'x' });
    expect(res.ok).toBe(false);
  });
});

describe('gaps', () => {
  const chain = () => gridToChain(fm9, catalog);
  it('finds each spare column inside the chain (Gift of Tone has four)', () => {
    const gaps = findGaps(chain());
    // Drive c4 (inputs end c2), Amp c6 (Drive c4), PEQ c10 (Delay c8), Output c12 (PEQ c10): grid columns 0-indexed
    expect(gaps.map((g) => [g.to, g.pos.col]).sort((a, b) => a[1] - b[1])).toEqual([
      [info('Drive 1').effectId, 2],
      [58, 4],
      [54, 8],
      [42, 10]
    ]);
  });
  it('lays slots out as columns of their own, on the connection they sit on', () => {
    const g = withGaps(chain());
    const l = computeLayout(g.chain);
    expect(l.width).toBe(12); // 8 blocks + 4 slots: the grid's own columns
    const amp = l.nodes.get(58)!;
    const slot = [...g.gaps.values()].find((s) => s.to === 58)!;
    expect(l.nodes.get(slot.id)!.y).toBe(amp.y);
    expect(l.nodes.get(slot.id)!.x).toBe(amp.x - 1);
    const e = l.edges.find((x) => x.to === slot.id)!;
    expect(realEdge(e, g.gaps)).toEqual({ from: info('Drive 1').effectId, to: 58 });
  });
  it('closes a slot the way that moves fewest blocks: pushing the 4 before Amp right beats pulling the 5 after it left', () => {
    const c = chain();
    const slot = findSlots(c).find((s) => s.to === 58)!; // before Amp
    const res = closeGaps(c, [slot], fm9);
    if (!res.ok) throw new Error(res.error);
    const names = res.moved.map(nameOf).sort();
    expect(res.directions).toEqual(['push']);
    expect(names).toEqual(['Drive 1', 'Input 1', 'Wah 1', nameOf(102)].sort());
    const after = gridToChain(res.grid, catalog);
    expect(findGaps(after)).toHaveLength(3); // that one closed, the others kept their size
    expect(after.edges.length).toBe(c.edges.length);
    const ops = diffGrids(fm9, res.grid);
    expect(gridSignature(applyOps(fm9, ops, nameOf))).toBe(gridSignature(res.grid));
  });
  it('closing the slot before the last block moves only that block', () => {
    const c = chain();
    const res = closeGaps(c, [findSlots(c).find((s) => s.to === 42)!], fm9);
    if (!res.ok) throw new Error(res.error);
    expect(res.moved).toEqual([42]);
    expect(res.directions).toEqual(['pull']);
  });
});

describe('slots: collapsing and closing', () => {
  it('after deleting Drive from Gift of Tone, closes the 3 columns by pushing the 3 blocks before them', () => {
    const drive = info('Drive 1').effectId;
    const del = removeBlock(gridToChain(fm9, catalog), drive);
    const r = compileGrid(del.chain, { rows: 6, cols: 14, model: 'fm9', name: 'x', prev: fm9, hints: del.hints });
    if (!r.ok) throw new Error(r.error);
    const chain = gridToChain(r.grid, catalog);
    const slot = findSlots(chain).find((g) => g.to === 58)!;
    expect(slot.count).toBe(3);
    const res = closeGaps(chain, [slot], r.grid);
    if (!res.ok) throw new Error(res.error);
    expect(res.moved.map(nameOf).sort()).toEqual(['Input 1', 'Wah 1', nameOf(102)].sort());
    expect(res.directions).toEqual(['push', 'push', 'push']);
  });
  const blk = (id: number, row: number, col: number) => ({ id, name: nameOf(id), family: catalog.find((b) => b.effectId === id)!.family, pos: { row, col } });
  const place = (chain: { blocks: ReturnType<typeof blk>[]; edges: { from: number; to: number }[] }) => {
    const r = compileGrid(chain, { rows: 6, cols: 14, model: 'fm9', name: 'x' });
    if (!r.ok) throw new Error(r.error);
    return r.grid;
  };
  it('shows the spare columns on one connection as one slot, and closing it removes all of them', () => {
    // Input c0 -> Amp c1 -> (c2, c3 empty) -> Cab c4 -> Output c5
    const grid = place({ blocks: [blk(37, 2, 0), blk(58, 2, 1), blk(62, 2, 4), blk(42, 2, 5)], edges: [{ from: 37, to: 58 }, { from: 58, to: 62 }, { from: 62, to: 42 }] });
    const chain = gridToChain(grid, catalog);
    const slots = findSlots(chain);
    expect(slots).toHaveLength(1);
    expect(slots[0].count).toBe(2);
    const g = withGaps(chain);
    expect(computeLayout(g.chain).width).toBe(5); // 4 blocks + one slot tile, not two
    const res = closeGaps(chain, slots, grid);
    if (!res.ok) throw new Error(res.error);
    expect(findGaps(gridToChain(res.grid, catalog))).toHaveLength(0);
    expect(res.moved).toHaveLength(2); // Cab and Output (or Input and Amp): two blocks, two columns each
    expect(gridSignature(applyOps(grid, diffGrids(grid, res.grid), nameOf))).toBe(gridSignature(res.grid));
  });
  it('closes stacked slots together, moving shared blocks once per column', () => {
    // Input c0 fans out to Amp r1 and Reverb r3 (c1); each has an empty c2 before Cab r1 / Delay r3 (c3); both feed Output c4
    const grid = place({
      blocks: [blk(37, 2, 0), blk(58, 1, 1), blk(66, 3, 1), blk(62, 1, 3), blk(70, 3, 3), blk(42, 2, 4)],
      edges: [{ from: 37, to: 58 }, { from: 37, to: 66 }, { from: 58, to: 62 }, { from: 66, to: 70 }, { from: 62, to: 42 }, { from: 70, to: 42 }]
    });
    const chain = gridToChain(grid, catalog);
    const slots = findSlots(chain);
    expect(slots.map((g) => g.pos.col)).toEqual([2, 2]);
    const l = computeLayout(withGaps(chain).chain);
    const ys = slots.map((g) => l.nodes.get(g.id)!);
    expect(ys[0].x).toBe(ys[1].x); // same column of the view: the view merges them into one tile
    const res = closeGaps(chain, slots, grid);
    if (!res.ok) throw new Error(res.error);
    expect(findGaps(gridToChain(res.grid, catalog))).toHaveLength(0);
    expect(res.moved).toHaveLength(3); // one side of the fan: Cab, Delay, Output (or Input, Amp, Reverb)
  });
});

describe('connectable', () => {
  it('offers a connection only where there is none, and none that loops back', () => {
    const chain = gridToChain(fm9, catalog);
    const id = (n: string) => chain.blocks.find((b) => b.name === n)!.id;
    const ids = chain.blocks.map((b) => b.id);
    const [inp, out] = [id('Input 1'), id('Output 1')];
    // the input is upstream of everything, the output downstream: nothing can feed one or leave the other
    expect(ids.some((b) => connectable(chain, b, inp))).toBe(false);
    expect(ids.some((b) => connectable(chain, out, b))).toBe(false);
    for (const e of chain.edges) expect(connectable(chain, e.from, e.to)).toBe(false);
    expect(connectable(chain, inp, inp)).toBe(false);
    // a skip ahead along the line is fine
    expect(connectable(chain, inp, out)).toBe(true);
  });
});

describe('the first block of an empty preset', () => {
  it('goes in the top left cell of the grid centre', () => {
    expect(centreCell(6, 14)).toEqual({ row: 2, col: 6 });
    expect(centreCell(4, 12)).toEqual({ row: 1, col: 5 });
    const empty: Grid = { model: 'fm9', name: 'Empty', rows: 6, cols: 14, cells: [] };
    const edit = firstBlock(gridToChain(empty, catalog), info('Amp 1'), centreCell(empty.rows, empty.cols));
    const { after } = roundTrip(empty, edit);
    expect(after.cells.map((c) => [c.row, c.col, nameOf(c.effectId)])).toEqual([[2, 6, 'Amp 1']]);
  });
  it('is only for an empty preset', () => {
    expect(() => firstBlock(gridToChain(fm9, catalog), info('Amp 2'), { row: 2, col: 6 })).toThrow();
  });
});
