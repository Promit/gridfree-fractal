// Dragging blocks to new places. Every drop is checked three ways: the grid it compiles to is a legal
// device grid, the chain on that grid is exactly the chain the drop means, and the write plan run
// through the device rules lands on that grid (and the undo plan lands back on the original).
import { describe, expect, it } from 'vitest';
import type { BlockInfo, Chain, Edge, Grid } from './types';
import { SHUNT_BASE } from './types';
import { gridToChain } from './chain';
import { compileGrid } from './compile';
import { applyOps, diffGrids, gridSignature } from './diff';
import { insertAfter, insertBefore, insertOnEdge, removeBlock } from './ops';
import { mulberry32, randomGrid } from './testing';
import { findSlots } from './gaps';
import { moveOptions, moveTargets, planMove, type MovePlan, type MoveTarget } from './move';
import { MOCK_PRESETS } from '../presets';
import catalogJson from '../data/fm9-blocks.json';

const catalog = catalogJson as BlockInfo[];
const nameOf = (id: number) => (id >= SHUNT_BASE ? 'Shunt' : (catalog.find((b) => b.effectId === id)?.name ?? `#${id}`));
const preset = (id: string) => MOCK_PRESETS.find((p) => p.id === id)!.grid();
const edgeSet = (edges: Edge[]) => edges.map((e) => `${e.from}>${e.to}`).sort();
const chainOf = (g: Grid) => gridToChain(g, catalog);
const cellOf = (g: Grid, id: number) => {
  const c = g.cells.find((x) => !x.isShunt && x.effectId === id)!;
  return { row: c.row, col: c.col };
};

const IN = 37, OUT = 42, WAH = 94, VOL = 102, COMP = 46, DRV = 118, AMP1 = 58, AMP2 = 59, CAB1 = 62, CAB2 = 63, DLY = 70, PEQ = 54;

/** A legal device grid holding exactly `blocks`. */
function expectLegalGrid(g: Grid, blocks: number[]) {
  const at = new Map<string, (typeof g.cells)[number]>();
  for (const c of g.cells) {
    expect(c.row, `row of ${c.effectId}`).toBeGreaterThanOrEqual(0);
    expect(c.row).toBeLessThan(g.rows);
    expect(c.col, `col of ${c.effectId}`).toBeGreaterThanOrEqual(0);
    expect(c.col).toBeLessThan(g.cols);
    const k = `${c.row},${c.col}`;
    expect(at.has(k), `two cells at r${c.row + 1}c${c.col + 1}`).toBe(false);
    at.set(k, c);
    expect(c.isShunt, `${c.effectId} shunt flag`).toBe(c.effectId >= SHUNT_BASE);
  }
  const real = g.cells.filter((c) => !c.isShunt).map((c) => c.effectId);
  expect([...real].sort((a, b) => a - b)).toEqual([...blocks].sort((a, b) => a - b));
  const shunts = g.cells.filter((c) => c.isShunt).map((c) => c.effectId);
  expect(new Set(shunts).size, 'shunt ids are unique').toBe(shunts.length);
  for (const c of g.cells) {
    for (const r of c.fromRows) expect(at.has(`${r},${c.col - 1}`), `cable into r${c.row + 1}c${c.col + 1} from an empty cell`).toBe(true);
    if (c.isShunt) {
      expect(c.fromRows.length, `shunt r${c.row + 1}c${c.col + 1} has no input`).toBeGreaterThan(0);
      expect(
        g.cells.some((d) => d.col === c.col + 1 && d.fromRows.includes(c.row)),
        `shunt r${c.row + 1}c${c.col + 1} feeds nothing`
      ).toBe(true);
    }
  }
}

/** The chain a drop should produce, worked out from what the drop means rather than from the grid. */
function expectedChain(chain: Chain, id: number, t: MoveTarget, rows: number): { edges: string[]; at?: [number, { row: number; col: number }][] } {
  const x = chain.blocks.find((b) => b.id === id)!;
  const posOf = (n: number) => chain.blocks.find((b) => b.id === n)!.pos!;
  if (t.kind === 'insert' || t.kind === 'before' || t.kind === 'after') {
    const rest = removeBlock(chain, id).chain;
    const info: BlockInfo = { effectId: id, name: x.name, family: x.family, label: x.name, group: '', instance: 0 };
    const e = t.kind === 'insert' ? insertOnEdge(rest, t.edge, info) : t.kind === 'before' ? insertBefore(rest, t.block, info) : insertAfter(rest, t.block, info);
    return { edges: edgeSet(e.chain.edges) };
  }
  if (t.kind === 'swap') {
    const o = (n: number) => (n === id ? t.block : n === t.block ? id : n);
    return {
      edges: edgeSet(chain.edges.map((e) => ({ from: o(e.from), to: o(e.to) }))),
      at: [
        [id, posOf(t.block)],
        [t.block, posOf(id)]
      ]
    };
  }
  const keep = chain.edges.filter((e) => !(e.to === id && posOf(e.from).col >= t.pos.col) && !(e.from === id && posOf(e.to).col <= t.pos.col));
  // just off the grid, rows slide over and the block lands on the edge row
  return { edges: edgeSet(keep), at: [[id, { row: Math.min(rows - 1, Math.max(0, t.pos.row)), col: t.pos.col }]] };
}

/** Everything a successful drop has to get right. */
function expectGoodPlan(chain: Chain, grid: Grid, plan: MovePlan & { ok: true }) {
  const id = plan.block;
  const t = plan.target;
  const blocks = chain.blocks.map((b) => b.id);
  expectLegalGrid(plan.grid, blocks);

  const after = chainOf(plan.grid);
  const want = expectedChain(chain, id, t, grid.rows);
  expect(edgeSet(after.edges), `${plan.label}: the chain on the grid`).toEqual(want.edges);
  for (const [n, p] of want.at ?? []) expect(cellOf(plan.grid, n), `${plan.label}: where ${nameOf(n)} lands`).toEqual(p);

  // only the blocks the drop is about move, except a splice, which may have to make room
  const moved = [...plan.moved].sort((a, b) => a - b);
  if (t.kind === 'cell' && plan.strategy !== 'slide') expect(moved).toEqual([id]);
  if (plan.strategy === 'slide') {
    // the others that moved slid one row, whole lines at a time, keeping their columns
    const was = (n: number) => chain.blocks.find((b) => b.id === n)!.pos!;
    for (const n of moved.filter((m) => m !== id)) expect(cellOf(plan.grid, n), `${nameOf(n)} slides a row`).toEqual({ row: was(n).row + plan.slid!, col: was(n).col });
    for (const n of moved.filter((m) => m !== id))
      for (const b of chain.blocks) if (b.id !== id && b.pos!.row === was(n).row) expect(moved, `${nameOf(b.id)} slides with ${nameOf(n)}`).toContain(b.id);
  }
  if (t.kind === 'swap') expect(moved).toEqual([id, t.block].sort((a, b) => a - b));
  if (t.kind === 'cell') {
    expect(edgeSet(plan.dropped)).toEqual(edgeSet(chain.edges.filter((e) => !want.edges.includes(`${e.from}>${e.to}`))));
  } else expect(plan.dropped).toEqual([]);
  // the moved list is honest: every block not in it sits where it was
  for (const b of chain.blocks) if (!plan.moved.includes(b.id)) expect(cellOf(plan.grid, b.id), `${nameOf(b.id)} stays`).toEqual(b.pos);

  // the device ends up on the planned grid, and the undo plan takes it back
  const ops = diffGrids(grid, plan.grid);
  expect(ops.length).toBeGreaterThan(0);
  const written = applyOps(grid, ops, nameOf);
  expect(gridSignature(written)).toBe(gridSignature(plan.grid));
  const undone = applyOps(written, diffGrids(written, grid), nameOf);
  expect(gridSignature(undone)).toBe(gridSignature(grid));
}

/** Every option for every block of a grid. */
function sweep(grid: Grid) {
  const chain = chainOf(grid);
  let good = 0;
  let bad = 0;
  for (const b of chain.blocks) {
    const opts = moveOptions(chain, grid, b.id);
    for (const p of opts) {
      if (p.ok) {
        expectGoodPlan(chain, grid, p);
        good++;
      } else {
        expect(p.error.length).toBeGreaterThan(0);
        bad++;
      }
    }
  }
  return { good, bad };
}

describe('move: every drop on every offline preset', () => {
  for (const p of MOCK_PRESETS.filter((m) => m.id !== 'empty')) {
    it(p.label, () => {
      const { good } = sweep(p.grid());
      expect(good).toBeGreaterThan(0);
    });
  }
  it('has nothing to drag on an empty preset', () => {
    expect(chainOf(preset('empty')).blocks).toHaveLength(0);
  });
});

describe('move: what is on offer', () => {
  const grid = preset('gift');
  const chain = chainOf(grid);
  const targets = moveTargets(chain, grid, DRV);

  it('never offers a connection the block is on, itself, or a taken cell', () => {
    for (const t of targets) {
      if (t.kind === 'insert') expect(t.edge.from !== DRV && t.edge.to !== DRV).toBe(true);
      if (t.kind === 'swap' || t.kind === 'before' || t.kind === 'after') expect(t.block).not.toBe(DRV);
      if (t.kind === 'cell') expect(chain.blocks.some((b) => b.pos!.row === t.pos.row && b.pos!.col === t.pos.col)).toBe(false);
    }
  });
  it('offers every other connection, every other block to swap with, and the free ends', () => {
    const inserts = targets.filter((t) => t.kind === 'insert');
    expect(inserts).toHaveLength(chain.edges.filter((e) => e.from !== DRV && e.to !== DRV).length);
    expect(targets.filter((t) => t.kind === 'swap')).toHaveLength(chain.blocks.length - 1);
    expect(targets.filter((t) => t.kind === 'before').map((t) => (t as { block: number }).block)).toEqual([IN]);
    expect(targets.filter((t) => t.kind === 'after').map((t) => (t as { block: number }).block)).toEqual([OUT]);
  });
  it('offers the free cells right above and below each block, its own included', () => {
    const beside = targets.filter((t) => t.kind === 'cell' && t.beside) as Extract<MoveTarget, { kind: 'cell' }>[];
    for (const t of beside) {
      const b = chain.blocks.find((x) => x.id === t.beside!.block);
      const s = findSlots(chain).find((x) => x.id === t.beside!.block);
      if (b) expect(t.pos).toEqual({ row: b.pos!.row + t.beside!.dir, col: b.pos!.col });
      else expect(t.pos.row === s!.pos.row + t.beside!.dir && t.pos.col >= s!.pos.col && t.pos.col < s!.pos.col + s!.count).toBe(true);
    }
    expect(beside.some((t) => t.beside!.block === DRV && t.beside!.dir === -1)).toBe(true);
  });
  it('offers the free cells right above and below each empty slot, once per side', () => {
    // Killing (D): Delay dragged down-left under GEQ leaves a slot on Delay → Output; the cell under it is a drop
    const g0 = preset('killing');
    const c0 = chainOf(g0);
    const id = (c: Chain, n: string) => c.blocks.find((b) => b.name === n)!.id;
    const delay = id(c0, 'Delay 1');
    const first = planMove(c0, g0, delay, { kind: 'cell', pos: { row: 2, col: 3 }, beside: { block: id(c0, 'GEQ 1'), dir: 1 } });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const c = chainOf(first.grid);
    const slot = findSlots(c).find((s) => s.to === id(c, 'Output 1'))!;
    expect(slot.pos).toEqual({ row: 1, col: 4 });
    const opts = moveOptions(c, first.grid, delay);
    const under = opts.filter((o) => o.target.kind === 'cell' && o.target.beside?.block === slot.id);
    expect(under).toHaveLength(1); // the cell above holds Drive
    const plan = under[0];
    expect(plan.ok && plan.target.kind === 'cell' && plan.target.pos).toEqual({ row: 2, col: 4 });
    expect(plan.ok && plan.dropped).toEqual([]); // GEQ → Delay is gone already; Delay → Output stays
    // and every slot in the offline presets: at most one drop on each side
    for (const p of MOCK_PRESETS.filter((m) => m.id !== 'empty')) {
      const pg = p.grid();
      const pc = chainOf(pg);
      for (const b of pc.blocks.slice(0, 4))
        for (const s of findSlots(pc)) for (const dir of [-1, 1]) expect(moveOptions(pc, pg, b.id).filter((o) => o.target.kind === 'cell' && o.target.beside?.block === s.id && o.target.beside.dir === dir).length).toBeLessThanOrEqual(1);
    }
  });
  it('never offers a drop that changes nothing', () => {
    for (const b of chain.blocks) for (const p of moveOptions(chain, grid, b.id)) if (p.ok) expect(gridSignature(p.grid)).not.toBe(gridSignature(grid));
  });
  it('offers each empty slot once, at its best column', () => {
    const g = preset('slots');
    const c = chainOf(g);
    for (const b of c.blocks) {
      const opts = moveOptions(c, g, b.id);
      for (const s of findSlots(c)) {
        const mine = opts.filter((o) => o.target.kind === 'cell' && o.target.slot === s.id);
        expect(mine.length).toBeLessThanOrEqual(1);
        const pick = mine[0];
        if (!pick?.ok || pick.target.kind !== 'cell') continue;
        // no other column of that slot keeps more of the block's connections
        for (let k = 0; k < s.count; k++) {
          const alt = planMove(c, g, b.id, { kind: 'cell', pos: { row: s.pos.row, col: s.pos.col + k }, slot: s.id });
          if (alt.ok) expect(pick.dropped.length).toBeLessThanOrEqual(alt.dropped.length);
        }
      }
    }
  });
});

describe('move: splicing into the chain', () => {
  it('moves Drive after the Amp, joining its old inputs straight to the Amp', () => {
    const grid = preset('gift');
    const chain = chainOf(grid);
    const plan = planMove(chain, grid, DRV, { kind: 'insert', edge: { from: AMP1, to: CAB1 } });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expectGoodPlan(chain, grid, plan);
    expect(edgeSet(chainOf(plan.grid).edges)).toEqual(
      edgeSet([
        { from: IN, to: WAH },
        { from: IN, to: VOL },
        { from: WAH, to: AMP1 },
        { from: VOL, to: AMP1 },
        { from: AMP1, to: DRV },
        { from: DRV, to: CAB1 },
        { from: CAB1, to: DLY },
        { from: DLY, to: PEQ },
        { from: PEQ, to: OUT }
      ])
    );
    expect(plan.label).toBe('Move Drive 1 between Amp 1 and Cab 1');
  });

  it('makes room on a packed row by moving the blocks after the drop, and says which', () => {
    const grid = preset('fm3'); // 12 blocks in a row, every column used
    const chain = chainOf(grid);
    const plan = planMove(chain, grid, 66 /* Reverb */, { kind: 'insert', edge: { from: 46, to: 90 } }); // Comp → Phaser
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expectGoodPlan(chain, grid, plan);
    expect(plan.moved.length).toBeGreaterThan(1);
    expect(plan.moved).toContain(66);
  });

  it('lets the Input go after the Output (legal on the device)', () => {
    const grid = preset('gift');
    const chain = chainOf(grid);
    const plan = planMove(chain, grid, IN, { kind: 'after', block: OUT });
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expectGoodPlan(chain, grid, plan);
      expect(edgeSet(chainOf(plan.grid).edges)).toContain(`${OUT}>${IN}`);
    }
  });

  it('refuses, without throwing, when the grid has no column to spare', () => {
    // 14 blocks fill every column of row 3, and one more sits beside the middle one
    const ids = catalog.filter((b) => b.family !== 'input' && b.family !== 'output').slice(0, 13).map((b) => b.effectId);
    const row = [IN, ...ids.slice(0, 12), OUT];
    const extra = ids[12];
    const blocks = row.map((id, col) => ({ id, name: nameOf(id), family: 'x', pos: { row: 2, col } }));
    blocks.push({ id: extra, name: nameOf(extra), family: 'x', pos: { row: 3, col: 6 } });
    const edges = row.slice(1).map((id, i) => ({ from: row[i], to: id }));
    edges.push({ from: row[5], to: extra }, { from: extra, to: row[7] });
    const res = compileGrid({ blocks, edges }, { rows: 6, cols: 14, model: 'fm9', name: 'full' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const chain = chainOf(res.grid);
    const plan = planMove(chain, res.grid, extra, { kind: 'insert', edge: { from: row[0], to: row[1] } });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.error).toMatch(/room|fit|route/i);
    // and the rest of what it offers is still sound
    sweep(res.grid);
  });
});

describe('move: swapping two blocks', () => {
  it('swaps two blocks in series and keeps the wiring, so their order flips', () => {
    const grid = preset('twin');
    const chain = chainOf(grid);
    const plan = planMove(chain, grid, COMP, { kind: 'swap', block: DRV });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expectGoodPlan(chain, grid, plan);
    const e = edgeSet(chainOf(plan.grid).edges);
    expect(e).toContain(`${WAH}>${DRV}`);
    expect(e).toContain(`${DRV}>${COMP}`);
    expect(e).toContain(`${COMP}>${AMP1}`);
    expect(e).toContain(`${COMP}>${AMP2}`);
    expect(plan.moved.sort()).toEqual([COMP, DRV].sort());
  });

  it('swaps two parallel amps: they trade lanes and cabs', () => {
    const grid = preset('twin');
    const chain = chainOf(grid);
    const plan = planMove(chain, grid, AMP1, { kind: 'swap', block: AMP2 });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expectGoodPlan(chain, grid, plan);
    const e = edgeSet(chainOf(plan.grid).edges);
    expect(e).toContain(`${AMP2}>${CAB1}`);
    expect(e).toContain(`${AMP1}>${CAB2}`);
  });

  it('swaps blocks far apart (Input with Output)', () => {
    const grid = preset('gift');
    const chain = chainOf(grid);
    const plan = planMove(chain, grid, IN, { kind: 'swap', block: OUT });
    expect(plan.ok).toBe(true);
    if (plan.ok) expectGoodPlan(chain, grid, plan);
  });
});

describe('move: plain grid moves', () => {
  it('nudges a block up a row without touching its connections', () => {
    const grid = preset('gift');
    const chain = chainOf(grid);
    const plan = planMove(chain, grid, DRV, { kind: 'cell', pos: { row: 0, col: 3 }, beside: { block: DRV, dir: -1 } });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expectGoodPlan(chain, grid, plan);
    expect(plan.dropped).toEqual([]);
    expect(plan.moved).toEqual([DRV]);
  });

  it('drops, without asking, the connections that would run backwards from the new cell', () => {
    const grid = preset('gift');
    const chain = chainOf(grid);
    // the empty slot before the Amp (r2c5): the EQ's input, the Delay at c8, would be behind it
    const plan = planMove(chain, grid, PEQ, { kind: 'cell', pos: { row: 1, col: 4 } });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expectGoodPlan(chain, grid, plan);
    expect(edgeSet(plan.dropped)).toEqual([`${DLY}>${PEQ}`]);
    expect(edgeSet(chainOf(plan.grid).edges)).toContain(`${PEQ}>${OUT}`);
    expect(plan.label).toMatch(/drops Delay 1 → /);
  });

  it('refuses a taken cell or one off the grid', () => {
    const grid = preset('gift');
    const chain = chainOf(grid);
    expect(planMove(chain, grid, DRV, { kind: 'cell', pos: { row: 1, col: 5 } }).ok).toBe(false); // the Amp
    expect(planMove(chain, grid, DRV, { kind: 'cell', pos: { row: -2, col: 3 } }).ok).toBe(false);
    expect(planMove(chain, grid, DRV, { kind: 'cell', pos: { row: 7, col: 3 } }).ok).toBe(false);
    expect(planMove(chain, grid, DRV, { kind: 'cell', pos: { row: 0, col: 14 } }).ok).toBe(false);
  });

  it('drops above a block on the top row by sliding that row down one, and says so', () => {
    // Input → Amp → Drive → Output on row 1; Drive dragged to just above the Amp
    const c = (effectId: number, col: number, fromRows: number[] = []) => ({ row: 0, col, effectId, name: nameOf(effectId), isShunt: false, fromRows });
    const grid: Grid = { model: 'fm9', name: 't', rows: 6, cols: 14, cells: [c(IN, 0), c(AMP1, 1, [0]), c(DRV, 2, [0]), c(OUT, 3, [0])] };
    const chain = chainOf(grid);
    const t = moveTargets(chain, grid, DRV).find((x) => x.kind === 'cell' && x.pos.row === -1 && x.pos.col === 1);
    expect(t).toBeDefined();
    // never above or below itself off the grid: that would only move everything else
    expect(moveTargets(chain, grid, DRV).some((x) => x.kind === 'cell' && x.pos.row === -1 && x.pos.col === 2)).toBe(false);
    const plan = planMove(chain, grid, DRV, t!);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expectGoodPlan(chain, grid, plan);
    expect([plan.strategy, plan.slid]).toEqual(['slide', 1]);
    expect(cellOf(plan.grid, DRV)).toEqual({ row: 0, col: 1 });
    expect([IN, AMP1, OUT].map((n) => cellOf(plan.grid, n).row)).toEqual([1, 1, 1]);
    expect(plan.label).toMatch(/new top row/);
  });

  it('refuses to drop a block back on its own cell', () => {
    const grid = preset('gift');
    const chain = chainOf(grid);
    const back = planMove(chain, grid, DRV, { kind: 'cell', pos: { row: 1, col: 3 } });
    expect(back.ok).toBe(false);
  });
});

// ---- random chains, random drops, many in a row --------------------------------------------

describe('move: random presets', () => {
  it('every drop of every block is sound on 60 random presets (FM9 and FM3 sizes)', () => {
    let good = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const r = mulberry32(seed);
      const grid = seed % 3 === 0 ? randomGrid(r, 4, 12) : randomGrid(r, 6, 14);
      good += sweep(grid).good;
    }
    expect(good).toBeGreaterThan(1000);
  }, 60_000);

  it('stays sound over 25 drops in a row, on 30 random presets', () => {
    for (let seed = 101; seed <= 130; seed++) {
      const r = mulberry32(seed);
      let grid = seed % 3 === 0 ? randomGrid(r, 4, 12) : randomGrid(r, 6, 14);
      const blocks = chainOf(grid).blocks.map((b) => b.id);
      for (let step = 0; step < 25; step++) {
        const chain = chainOf(grid);
        if (!chain.blocks.length) break;
        const id = chain.blocks[Math.floor(r() * chain.blocks.length)].id;
        const ok = moveOptions(chain, grid, id).filter((p) => p.ok);
        if (!ok.length) continue;
        const plan = ok[Math.floor(r() * ok.length)] as MovePlan & { ok: true };
        expectGoodPlan(chain, grid, plan);
        // the device takes the writes in order and ends up on the plan
        grid = applyOps(grid, diffGrids(grid, plan.grid), nameOf);
        expect(gridSignature(grid)).toBe(gridSignature(plan.grid));
      }
      expect(chainOf(grid).blocks.map((b) => b.id).sort()).toEqual([...blocks].sort());
    }
  }, 60_000);

  it('works out all the drops for a block fast enough to start a drag', () => {
    const grid = preset('twin');
    const chain = chainOf(grid);
    const t = performance.now();
    for (const b of chain.blocks) moveOptions(chain, grid, b.id);
    expect((performance.now() - t) / chain.blocks.length).toBeLessThan(60);
  });
});
