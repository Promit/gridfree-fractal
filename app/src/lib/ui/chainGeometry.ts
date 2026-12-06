// Where the chain view draws things. The layout is in flow steps (x, along the chain) and lanes (y, across
// it). Drawn sideways, flow runs left to right and lanes top to bottom; drawn turned, flow runs top to
// bottom and lanes left to right. Tiles stay upright either way.
import type { Layout } from '../model/layout';

/** A block tile's size, and the margin round the whole chain. */
export const BW = 152;
export const BH = 88;
export const PAD = 48;

export type Geometry = ReturnType<typeof geometry>;

export function geometry(vertical: boolean) {
  const F = vertical ? 172 : 236; // flow pitch: room between tiles for their side bars and a wire's tools
  const L = vertical ? 184 : 124; // lane pitch
  const K = (F - (vertical ? BH : BW)) / 2; // half the gap between two tiles along the flow: lane changes curve inside it
  const fpos = (x: number) => PAD + x * F + F / 2;
  const lpos = (y: number) => PAD + y * L + L / 2;
  /** A canvas point from a position along the flow (f) and across it (l). */
  const xy = (f: number, l: number): [number, number] => (vertical ? [l, f] : [f, l]);
  const m = (f: number, l: number) => xy(f, l).join(',');

  /** A wire through corner points (flow, lane), with the corners rounded off. */
  function rounded(pts: [number, number][], r: number): string {
    let d = `M${m(...pts[0])}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const [pf, pl] = pts[i - 1];
      const [f, l] = pts[i];
      const [nf, nl] = pts[i + 1];
      const a = Math.min(r, Math.hypot(f - pf, l - pl) / 2);
      const b = Math.min(r, Math.hypot(nf - f, nl - l) / 2);
      d += ` L${m(f - Math.sign(f - pf) * a, l - Math.sign(l - pl) * a)} Q${m(f, l)} ${m(f + Math.sign(nf - f) * b, l + Math.sign(nl - l) * b)}`;
    }
    return `${d} L${m(...pts[pts.length - 1])}`;
  }

  return {
    /** Canvas position of a layout point. */
    at: (x: number, y: number) => xy(fpos(x), lpos(y)),
    /** The canvas size for a layout. */
    size: (layout: Layout) => ({
      width: PAD * 2 + (vertical ? layout.height * L : layout.width * F),
      height: PAD * 2 + (vertical ? layout.width * F : layout.height * L)
    }),

    /** A connection through its layout points. A lane change is an S-curve from K before it to K after
     *  it, instead of a corner. */
    wire(points: [number, number][]): string {
      const P = points.map(([x, y]) => [fpos(x), lpos(y)] as const);
      let d = `M${m(P[0][0], P[0][1])}`;
      for (let i = 1; i < P.length; i++) {
        const [f, l] = P[i];
        const next = P[i + 1];
        if (next && next[0] === f && next[1] !== l) {
          d += ` L${m(f - K, l)} C${m(f, l)} ${m(f, next[1])} ${m(f + K, next[1])}`;
          i++;
        } else d += ` L${m(f, l)}`;
      }
      return d;
    },

    /**
     * Feedback Send N feeds Return N inside the device, with no cable: the way a signal goes back. Drawn
     * as a loop out of the Send, back along the gap between rows on the Return's side (below it, when
     * both are on one row), and into the Return, so it never runs behind a tile. `k` sets apart two
     * pairs that would share a track.
     */
    feedback(send: { x: number; y: number }, ret: { x: number; y: number }, k: number): string {
      const half = vertical ? BH / 2 : BW / 2;
      const sf = fpos(send.x) + half;
      const rf = fpos(ret.x) - half;
      const track = lpos(send.y === ret.y ? send.y + 0.5 : send.y + Math.sign(ret.y - send.y) * 0.5) + k * 8;
      return rounded(
        [
          [sf, lpos(send.y)],
          [sf + K, lpos(send.y)],
          [sf + K, track],
          [rf - K, track],
          [rf - K, lpos(ret.y)],
          [rf, lpos(ret.y)]
        ],
        14
      );
    }
  };
}
