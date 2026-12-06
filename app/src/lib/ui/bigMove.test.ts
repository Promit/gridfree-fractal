import { describe, expect, it } from 'vitest';
import { bigDrop, bigMove } from './bigMove';
import { moveOptions } from '../model/move';
import { compileOn } from '../model/compile';
import { insertOnEdge } from '../model/ops';
import type { Grid } from '../model/types';
import { MOCK_PRESETS } from '../presets';
import { gridToChain } from '../model/chain';
import type { BlockInfo } from '../model/types';
import catalogJson from '../data/fm9-blocks.json';

const catalog = catalogJson as BlockInfo[];
const nameOf = (id: number) => `#${id}`;
const info = (n: string) => catalog.find((b) => b.name === n)!;
/** A grid with blocks `id` at [row, col]. */
const gridOf = (...at: [number, number, number][]): Grid => ({
  model: 'fm9',
  name: 't',
  rows: 6,
  cols: 14,
  cells: at.map(([effectId, row, col]) => ({ row, col, effectId, name: `#${effectId}`, isShunt: false, fromRows: [] }))
});
const before = gridOf([1, 2, 1], [2, 2, 2], [3, 2, 3], [7, 2, 5]);

describe('big moves', () => {
  it('an add is big when it moves two blocks or more, however they make room', () => {
    const pushed = gridOf([1, 2, 2], [2, 2, 3], [3, 2, 4], [7, 2, 5]);
    expect(bigMove({ strategy: 'stable', moved: [1], grid: gridOf([1, 2, 2], [2, 2, 2], [3, 2, 3], [7, 2, 5]) }, before, nameOf, false)).toBeNull();
    expect(bigMove({ strategy: 'stable', moved: [1, 2, 3], grid: pushed }, before, nameOf, false)).toMatchObject({ short: 'moves 3 blocks', how: 'pushes #1, #2 and #3 right' });
    const slid = gridOf([1, 3, 1], [2, 3, 2], [3, 2, 3], [7, 2, 5]);
    expect(bigMove({ strategy: 'slide', slid: 1, moved: [1, 2], grid: slid }, before, nameOf, false)?.how).toBe('slides #1 and #2 down a row');
  });

  it('says which way the blocks go, as the view is drawn', () => {
    // squeezed both ways into spare columns; then the same push drawn top to bottom
    const squeezed = gridOf([1, 2, 0], [2, 2, 2], [3, 2, 4], [7, 2, 5]);
    expect(bigMove({ strategy: 'compact', moved: [1, 3], grid: squeezed }, before, nameOf, false)?.how).toBe('slides #1 left and #3 right into spare columns');
    // each way is said of the blocks that went that way, in the order left, right, up, down
    const spread = gridOf([1, 2, 0], [2, 2, 3], [3, 2, 4], [7, 2, 5]);
    expect(bigMove({ strategy: 'compact', moved: [2, 3, 1], grid: spread }, before, nameOf, false)?.how).toBe('slides #1 left and #2 and #3 right into spare columns');
    const pushed = gridOf([1, 2, 2], [2, 2, 3], [3, 2, 4], [7, 2, 5]);
    expect(bigMove({ strategy: 'stable', moved: [1, 2, 3], grid: pushed }, before, nameOf, true)?.how).toBe('pushes #1, #2 and #3 down');
  });

  it('an insert that pushes the rest of the line along is big (Shunts, its spare columns filled)', () => {
    let g: Grid = MOCK_PRESETS.find((m) => m.id === 'slots')!.grid();
    const add = (from: string, to: string, x: string) => {
      const e = insertOnEdge(gridToChain(g, catalog), { from: info(from).effectId, to: info(to).effectId }, info(x));
      const r = compileOn(g, e.chain, { hints: e.hints });
      if (!r.ok) throw new Error(r.error);
      const was = g;
      g = r.grid;
      return bigMove(r, was, nameOf, false);
    };
    expect(add('Compressor 1', 'Drive 1', 'Chorus 1')).toBeNull(); // into a spare column
    expect(add('Chorus 1', 'Drive 1', 'Flanger 1')).toBeNull(); // the other one
    const big = add('Input 1', 'Compressor 1', 'Phaser 1'); // no spare column left before them: Compressor 1 on to the Amps
    expect(big?.short).toBe('moves 6 blocks');
    expect(big?.how).toMatch(/^pushes 6 blocks \(.*\) right$/);
  });

  it('an insert between Cab and Parametric EQ moves Cab 1 left into a spare column, not the EQ and Output right (Shunts)', () => {
    const g: Grid = MOCK_PRESETS.find((m) => m.id === 'slots')!.grid();
    const e = insertOnEdge(gridToChain(g, catalog), { from: info('Cab 1').effectId, to: info('Parametric EQ 1').effectId }, info('Chorus 1'));
    const r = compileOn(g, e.chain, { hints: e.hints });
    if (!r.ok) throw new Error(r.error);
    expect(r.moved).toEqual([info('Cab 1').effectId]);
    expect(bigMove(r, g, nameOf, false)).toBeNull();
  });

  it('a drop is big when it moves two blocks or more besides the dropped one, whatever made the room', () => {
    expect(bigDrop({ strategy: 'stable', moved: [7], grid: gridOf([1, 2, 1], [2, 2, 2], [3, 2, 3], [7, 1, 5]) }, before, nameOf, false, 7)).toBeNull();
    const nudged = gridOf([1, 2, 2], [2, 2, 2], [3, 2, 3], [7, 2, 1]);
    // one neighbour nudged along, or a swap's partner, is what the drop target already shows
    expect(bigDrop({ strategy: 'stable', moved: [7, 1], grid: nudged }, before, nameOf, false, 7)).toBeNull();
    const pushed = gridOf([1, 2, 2], [2, 2, 3], [3, 2, 4], [7, 2, 1]);
    expect(bigDrop({ strategy: 'stable', moved: [1, 7, 2], grid: pushed }, before, nameOf, false, 7)).toMatchObject({ short: 'moves 2 blocks', how: 'pushes #1 and #2 right' });
  });

  it('swapping Amp 1 and Cab 1, or dropping Cab 1 before Amp 1, just happens (Shunts)', () => {
    const grid = MOCK_PRESETS.find((m) => m.id === 'slots')!.grid();
    const chain = gridToChain(grid, catalog);
    const amp = info('Amp 1').effectId;
    const cab = info('Cab 1').effectId;
    const drop = (self: number, label: string) => {
      const p = moveOptions(chain, grid, self).find((o) => o.ok && o.label === label);
      if (!p?.ok) throw new Error(`no ${label}`);
      return bigDrop(p, grid, nameOf, false, self);
    };
    expect(drop(amp, 'Swap Amp 1 and Cab 1')).toBeNull();
    expect(drop(cab, 'Swap Cab 1 and Amp 1')).toBeNull();
    expect(drop(cab, 'Move Cab 1 before Amp 1')).toBeNull();
    // moving Amp 1 ahead of the EQ pushes the EQ and Output along: still big
    expect(drop(amp, 'Move Amp 1 before Parametric EQ 1')?.short).toBe('moves 2 blocks');
  });

  it('every drop target on the offline presets that would move two other blocks is yellow, and no other', () => {
    let seen = 0;
    for (const m of MOCK_PRESETS) {
      const grid = m.grid();
      const chain = gridToChain(grid, catalog);
      for (const b of chain.blocks)
        for (const p of moveOptions(chain, grid, b.id)) {
          if (!p.ok) continue;
          const others = p.moved.filter((id) => id !== b.id);
          expect(!!bigDrop(p, grid, nameOf, false, b.id), `${m.id}: ${p.label}`).toBe(others.length >= 2);
          if (others.length >= 2) seen++;
        }
    }
    // some drops on the offline presets are big, so the yellow targets are exercised
    expect(seen).toBeGreaterThan(0);
  });
});
