import { describe, expect, it } from 'vitest';
import { bigDrop, bigMove } from './bigMove';
import { moveOptions } from '../model/move';
import { compileGrid } from '../model/compile';
import { insertOnEdge } from '../model/ops';
import type { Grid } from '../model/types';
import { MOCK_PRESETS } from '../presets';
import { gridToChain } from '../model/chain';
import type { BlockInfo } from '../model/types';
import catalogJson from '../data/fm9-blocks.json';

const catalog = catalogJson as BlockInfo[];
const nameOf = (id: number) => `#${id}`;

describe('big moves', () => {
  it('an add is big when it moves two blocks or more, however they make room', () => {
    expect(bigMove({ strategy: 'stable', moved: [1] }, nameOf, 5, false)).toBeNull();
    expect(bigMove({ strategy: 'compact', moved: [1] }, nameOf, 5, false)).toBeNull();
    expect(bigMove({ strategy: 'stable', moved: [1, 2, 3] }, nameOf, 5, false)).toMatchObject({ short: 'moves 3 blocks', how: 'pushes #1, #2 and #3 along' });
    expect(bigMove({ strategy: 'slide', slid: 1, moved: [1, 2] }, nameOf, 5, false)?.how).toBe('slides #1 and #2 down a row');
  });

  it('an insert that pushes the rest of the line along is big (Shunts, its spare columns filled)', () => {
    const info = (n: string) => catalog.find((b) => b.name === n)!;
    let g: Grid = MOCK_PRESETS.find((m) => m.id === 'slots')!.grid();
    const add = (from: string, to: string, x: string) => {
      const e = insertOnEdge(gridToChain(g, catalog), { from: info(from).effectId, to: info(to).effectId }, info(x));
      const r = compileGrid(e.chain, { rows: g.rows, cols: g.cols, model: g.model, name: g.name, prev: g, hints: e.hints });
      if (!r.ok) throw new Error(r.error);
      g = r.grid;
      return bigMove(r, nameOf, 0, false);
    };
    expect(add('Compressor 1', 'Drive 1', 'Chorus 1')).toBeNull(); // into a spare column
    expect(add('Chorus 1', 'Drive 1', 'Flanger 1')).toBeNull(); // the other one
    expect(add('Input 1', 'Compressor 1', 'Phaser 1')?.short).toBe('moves 6 blocks'); // Compressor 1 on to the Amps
  });

  it('a drop is big whenever a block other than the dropped one moves, whatever made the room', () => {
    expect(bigDrop({ strategy: 'stable', moved: [7] }, nameOf, 3, false, 7)).toBeNull();
    expect(bigDrop({ strategy: 'stable', moved: [7, 1] }, nameOf, 3, false, 7)).toMatchObject({ short: 'moves 1 block', how: 'pushes #1 along' });
    expect(bigDrop({ strategy: 'compact', moved: [1, 7, 2] }, nameOf, 3, false, 7)?.short).toBe('moves 2 blocks');
  });

  it('every drop target on the offline presets that would move another block is yellow', () => {
    let seen = 0;
    for (const m of MOCK_PRESETS) {
      const grid = m.grid();
      const chain = gridToChain(grid, catalog);
      for (const b of chain.blocks)
        for (const p of moveOptions(chain, grid, b.id)) {
          if (!p.ok) continue;
          const others = p.moved.filter((id) => id !== b.id);
          expect(!!bigDrop(p, nameOf, 0, false, b.id), `${m.id}: ${p.label}`).toBe(others.length > 0);
          if (others.length && (p.strategy === 'stable' || others.length === 1)) seen++;
        }
    }
    // drops the old test (an add's) left plain though they moved other blocks
    expect(seen).toBeGreaterThan(0);
  });
});
