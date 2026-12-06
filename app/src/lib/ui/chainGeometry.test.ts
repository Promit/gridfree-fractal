import { describe, expect, it } from 'vitest';
import { BW, BH, geometry } from './chainGeometry';
import { computeLayout } from '../model/layout';
import { gridToChain } from '../model/chain';
import { feedbackLinks } from '../model/feedback';
import { MOCK_PRESETS } from '../presets';
import type { BlockInfo } from '../model/types';
import catalogJson from '../data/fm9-blocks.json';

const catalog = catalogJson as BlockInfo[];
/** The numbers of a path, as [x, y] pairs. */
const pointsOf = (d: string) => {
  const n = (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
  return Array.from({ length: n.length / 2 }, (_, i) => [n[2 * i], n[2 * i + 1]]);
};

describe('chain geometry', () => {
  for (const vertical of [false, true]) {
    const geo = geometry(vertical);
    const way = vertical ? 'turned' : 'sideways';

    it(`draws every connection of every offline preset from tile to tile, ${way}`, () => {
      for (const p of MOCK_PRESETS) {
        const layout = computeLayout(gridToChain(p.grid(), catalog));
        const { width, height } = geo.size(layout);
        for (const e of layout.edges) {
          const pts = pointsOf(geo.wire(e.points));
          const from = layout.nodes.get(e.from)!;
          const to = layout.nodes.get(e.to)!;
          expect(pts[0], `${p.id} ${e.from}>${e.to}`).toEqual(geo.at(from.x, from.y));
          expect(pts.at(-1), `${p.id} ${e.from}>${e.to}`).toEqual(geo.at(to.x, to.y));
          for (const [x, y] of pts) expect(x >= 0 && x <= width && y >= 0 && y <= height, `${p.id}: (${x}, ${y}) on the canvas`).toBe(true);
        }
      }
    });

    it(`curves a lane change instead of turning a corner, ${way}`, () => {
      const d = geo.wire([
        [0, 0],
        [0.5, 0],
        [0.5, 1],
        [1, 1]
      ]);
      expect(d).toMatch(/ C/);
      const pts = pointsOf(d);
      expect(pts[0]).toEqual(geo.at(0, 0));
      expect(pts.at(-1)).toEqual(geo.at(1, 1));
    });

    it(`runs a feedback loop from the Send's far side into the Return's near side, ${way}`, () => {
      const send = { x: 2, y: 0 };
      const ret = { x: 0, y: 0 };
      const pts = pointsOf(geo.feedback(send, ret, 0));
      const [sx, sy] = geo.at(send.x, send.y);
      const [rx, ry] = geo.at(ret.x, ret.y);
      // along the flow: past the Send's tile on the way out, short of the Return's on the way in
      expect(pts[0]).toEqual(vertical ? [sx, sy + BH / 2] : [sx + BW / 2, sy]);
      expect(pts.at(-1)).toEqual(vertical ? [rx, ry - BH / 2] : [rx - BW / 2, ry]);
    });
  }

  it('finds a feedback pair in some offline preset to draw', () => {
    // keeps the loop above from testing only a made-up pair
    expect(MOCK_PRESETS.some((p) => feedbackLinks(gridToChain(p.grid(), catalog)).length > 0)).toBe(true);
  });
});
