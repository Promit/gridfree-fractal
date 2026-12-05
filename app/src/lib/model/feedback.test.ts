import { describe, expect, it } from 'vitest';
import type { Chain } from './types';
import { gridToChain } from './chain';
import { feedbackLinks } from './feedback';
import { MOCK_PRESETS } from '../presets';

const chainOf = (...ids: number[]): Chain => ({ blocks: ids.map((id) => ({ id, name: `#${id}`, family: '' })), edges: [] });

describe('feedback send → return links', () => {
  it('links Send N to Return N when both are in the preset', () => {
    expect(feedbackLinks(chainOf(37, 182, 186, 42))).toEqual([{ from: 182, to: 186 }]);
    expect(feedbackLinks(chainOf(183, 187, 185, 189))).toEqual([
      { from: 183, to: 187 },
      { from: 185, to: 189 }
    ]);
  });

  it('links nothing for a Send or Return on its own, or one whose number does not match', () => {
    expect(feedbackLinks(chainOf(182))).toEqual([]);
    expect(feedbackLinks(chainOf(186))).toEqual([]);
    expect(feedbackLinks(chainOf(182, 187))).toEqual([]);
  });

  it('finds the loop in Killing (D): Input → … → Send 1, and Return 1 → … → Output', () => {
    const grid = MOCK_PRESETS.find((p) => p.id === 'killing')!.grid();
    const chain = gridToChain(grid);
    expect(feedbackLinks(chain)).toEqual([{ from: 182, to: 186 }]);
    // and the grid itself has no cable between them: the link is inside the device
    expect(chain.edges.some((e) => e.from === 182 && e.to === 186)).toBe(false);
  });
});
