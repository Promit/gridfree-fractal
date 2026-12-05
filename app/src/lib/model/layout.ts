// Signal chain → the chain view's layout. It follows the device grid: the view is the grid with the
// rows and columns that hold no blocks squeezed out (columns that only carry wiring, rows of shunts).
//
//  x = the block's grid column, counting only columns with blocks in them (an empty slot counts)
//  y = the block's grid row, counting only rows with blocks in them
//
// So blocks keep their places relative to each other exactly as on the device: what is above, below,
// left or right of what. Nothing is treated as a main line: a preset can be any shape. Wires may cross. A wire that would run behind a block bends through the gap
// between two rows instead. A chain with no grid positions at all (nothing placed yet) has no grid
// to follow and gets the flow layout.
import type { Chain, GridPos } from './types';
import { preds, succs } from './chain';
import { flowLayout } from './layout-flow';

export interface LayoutNode {
  id: number;
  x: number;
  y: number;
}

export interface LayoutEdge {
  from: number;
  to: number;
  /** Orthogonal waypoints in layout units; consecutive points differ in x or in y, never both. */
  points: [number, number][];
  /** Where the edge's hover handles go: on a stretch of the wire that no tile covers. */
  mid: [number, number];
}

export interface Layout {
  nodes: Map<number, LayoutNode>;
  edges: LayoutEdge[];
  width: number;
  height: number;
}

const BEND = 0.5; // a wire changes rows halfway between two columns
const HALF = 0.39; // half a tile's width, in columns: wire handles go outside it
const ROW_GAP = 0.5; // the gap between two rows, from either row's centre
const NUDGE = 0.06; // wires sharing a gap run side by side, this far apart (two each way still fit in the gap)

function mostCommon(xs: number[]): number {
  const n = new Map<number, number>();
  for (const v of xs) n.set(v, (n.get(v) ?? 0) + 1);
  let best = xs[0];
  for (const [v, c] of n) if (c > n.get(best)! || (c === n.get(best)! && v < best)) best = v;
  return best;
}

/**
 * A grid cell for every block. A block not placed yet (a preview of a failed edit) goes just right of
 * its inputs, on the row of the latest one; failing that just left of what it feeds; failing that
 * at the end of the busiest row.
 */
function cellsOf(chain: Chain): Map<number, GridPos> {
  const cell = new Map<number, GridPos>();
  for (const b of chain.blocks) if (b.pos) cell.set(b.id, b.pos);
  let pending = chain.blocks.filter((b) => !b.pos).map((b) => b.id);
  let k = 0;
  while (pending.length) {
    const next: number[] = [];
    for (const id of pending) {
      const ps = preds(chain, id).filter((p) => cell.has(p));
      const ss = succs(chain, id).filter((s) => cell.has(s));
      const nudge = 0.001 * ++k; // two unplaced blocks never share a cell
      if (ps.length) {
        const p = ps.sort((a, b) => cell.get(b)!.col - cell.get(a)!.col)[0];
        cell.set(id, { row: cell.get(p)!.row, col: cell.get(p)!.col + 0.5 + nudge });
      } else if (ss.length) {
        const s = ss.sort((a, b) => cell.get(a)!.col - cell.get(b)!.col)[0];
        cell.set(id, { row: cell.get(s)!.row, col: cell.get(s)!.col - 0.5 + nudge });
      } else next.push(id);
    }
    if (next.length === pending.length) {
      const all = [...cell.values()];
      const row = mostCommon(all.map((c) => c.row));
      const end = Math.max(...all.map((c) => c.col));
      next.forEach((id, i) => cell.set(id, { row, col: end + 1 + i }));
      break;
    }
    pending = next;
  }
  return cell;
}

export function computeLayout(chain: Chain): Layout {
  if (!chain.blocks.length) return { nodes: new Map(), edges: [], width: 1, height: 1 };
  if (!chain.blocks.some((b) => b.pos)) return flowLayout(chain);
  const byId = new Map(chain.blocks.map((b) => [b.id, b]));
  const cell = cellsOf(chain);

  const cols = [...new Set([...cell.values()].map((c) => c.col))].sort((a, b) => a - b);
  const rows = [...new Set([...cell.values()].map((c) => c.row))].sort((a, b) => a - b);
  const xOfCol = new Map(cols.map((c, i) => [c, i]));
  const yOfRow = new Map(rows.map((r, i) => [r, i]));

  const nodes = new Map<number, LayoutNode>();
  for (const b of chain.blocks) {
    const c = cell.get(b.id)!;
    const x = xOfCol.get(c.col)!;
    const y = yOfRow.get(c.row)!;
    nodes.set(b.id, { id: b.id, x, y });
  }

  // ── wires
  const at = new Map<string, number>();
  for (const n of nodes.values()) at.set(`${n.x},${n.y}`, n.id);
  /** Is there a block on row y strictly between x1 and x2? */
  const blocked = (y: number, x1: number, x2: number) => {
    for (let x = Math.floor(x1) + 1; x < x2; x++) if (at.has(`${x},${y}`)) return true;
    return false;
  };
  // runs through a gap between rows, kept apart when they overlap
  const gapRuns = new Map<number, [number, number, number][]>(); // gap y → [x1, x2, offset]
  const gapLane = (g: number, x1: number, x2: number) => {
    const runs = gapRuns.get(g) ?? [];
    const offsets = [0, -NUDGE, NUDGE, -2 * NUDGE, 2 * NUDGE];
    const off = offsets.find((o) => !runs.some(([a, b, ro]) => ro === o && x1 < b + 0.1 && a < x2 + 0.1)) ?? 0;
    runs.push([x1, x2, off]);
    gapRuns.set(g, runs);
    return g + off;
  };
  const height = rows.length;

  const edges: LayoutEdge[] = chain.edges.map((e) => {
    const a = nodes.get(e.from)!;
    const b = nodes.get(e.to)!;
    const viaGap = (g: number): LayoutEdge => {
      const gy = gapLane(g, a.x + BEND, b.x - BEND);
      return {
        from: e.from,
        to: e.to,
        points: [[a.x, a.y], [a.x + BEND, a.y], [a.x + BEND, gy], [b.x - BEND, gy], [b.x - BEND, b.y], [b.x, b.y]],
        mid: [(a.x + b.x) / 2, gy]
      };
    };
    if (a.y === b.y) {
      if (!blocked(a.y, a.x, b.x)) return { from: e.from, to: e.to, points: [[a.x, a.y], [b.x, b.y]], mid: [(a.x + HALF + b.x - HALF) / 2, a.y] };
      // behind a block: go round through the gap above (below on the top row)
      return viaGap(a.y > 0 || height === 1 ? a.y - ROW_GAP : a.y + ROW_GAP);
    }
    // changing rows: right after the source where it splits, right before the target where it
    // merges (the side with more wires), whichever runs past no block
    const early = { ok: !blocked(b.y, a.x + BEND, b.x), points: [[a.x, a.y], [a.x + BEND, a.y], [a.x + BEND, b.y], [b.x, b.y]] as [number, number][], mid: [(a.x + BEND + b.x - HALF) / 2, b.y] as [number, number] };
    const late = { ok: !blocked(a.y, a.x, b.x - BEND), points: [[a.x, a.y], [b.x - BEND, a.y], [b.x - BEND, b.y], [b.x, b.y]] as [number, number][], mid: [(a.x + HALF + b.x - BEND) / 2, a.y] as [number, number] };
    const merge = preds(chain, e.to).length > succs(chain, e.from).length;
    const [first, second] = merge ? [late, early] : [early, late];
    const pick = first.ok ? first : second.ok ? second : null;
    if (pick) return { from: e.from, to: e.to, points: pick.points, mid: pick.mid };
    // both rows have blocks in the way: through the gap next to the target row, on the source's side
    return viaGap(b.y + (a.y < b.y ? -ROW_GAP : ROW_GAP));
  });

  return { nodes, edges, width: Math.max(1, cols.length), height: Math.max(1, height) };
}
