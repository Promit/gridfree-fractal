import { describe, expect, it } from 'vitest';
import { bigDrop, bigMove } from './bigMove';
import { moveOptions } from '../model/move';
import { MOCK_PRESETS } from '../presets';
import { gridToChain } from '../model/chain';
import type { BlockInfo } from '../model/types';
import catalogJson from '../data/fm9-blocks.json';

const catalog = catalogJson as BlockInfo[];
const nameOf = (id: number) => `#${id}`;

describe('big moves', () => {
  it('an add is big only when it slides or squeezes other blocks, not when it pushes them along', () => {
    expect(bigMove({ strategy: 'stable', moved: [1, 2, 3] }, nameOf, 5, false)).toBeNull();
    expect(bigMove({ strategy: 'compact', moved: [1] }, nameOf, 5, false)).toBeNull();
    expect(bigMove({ strategy: 'slide', slid: 1, moved: [1, 2] }, nameOf, 5, false)?.how).toBe('slides #1 and #2 down a row');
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
