// Signal chain → compact visual layout. Independent of the device grid: empty cells, shunts and
// wasted rows are gone, and blocks are re-arranged so the main path reads as one straight line.
//
//  x    = longest-path layer (every block sits right of all of its inputs), Outputs pinned right
//  lane = 0 for the spine (the longest path); other paths get lanes above (<0) or below (>0),
//         following where they sit on the device grid when that is known
//  y    = lanes compacted to consecutive rows, components stacked top to bottom
import type { Chain } from './types';
import { preds, succs, topoOrder } from './chain';

export interface LayoutNode {
  id: number;
  x: number;
  y: number;
  lane: number;
  component: number;
  spine: boolean;
}

export interface LayoutEdge {
  from: number;
  to: number;
  /** Orthogonal waypoints in layout units; consecutive points differ in x or in y, never both. */
  points: [number, number][];
  /** Where the edge's hover handles go. */
  mid: [number, number];
}

export interface LayoutComponent {
  index: number;
  top: number;
  rows: number;
  main: boolean;
  blockIds: number[];
}

export interface Layout {
  nodes: Map<number, LayoutNode>;
  edges: LayoutEdge[];
  components: LayoutComponent[];
  width: number;
  height: number;
}

const NODE_PAD = 0.3; // half-width a block claims on its lane
const GAP = 0.5; // minimum free run between two things sharing a lane
const BEND = 0.5; // a lane change happens this far from the block it starts or ends at

type Span = [number, number];

class LaneBook {
  #occ = new Map<number, Span[]>();
  readonly entries: [number, Span][] = [];
  free(lane: number, s: Span): boolean {
    return !(this.#occ.get(lane) ?? []).some(([a, b]) => s[0] < b + GAP && a < s[1] + GAP);
  }
  take(lane: number, s: Span) {
    const list = this.#occ.get(lane) ?? [];
    list.push(s);
    this.#occ.set(lane, list);
    this.entries.push([lane, s]);
  }
}

function components(chain: Chain): number[][] {
  const adj = new Map<number, number[]>(chain.blocks.map((b) => [b.id, []]));
  for (const e of chain.edges) {
    adj.get(e.from)?.push(e.to);
    adj.get(e.to)?.push(e.from);
  }
  const seen = new Set<number>();
  const out: number[][] = [];
  for (const b of chain.blocks) {
    if (seen.has(b.id)) continue;
    const comp: number[] = [];
    const stack = [b.id];
    while (stack.length) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      comp.push(id);
      stack.push(...(adj.get(id) ?? []));
    }
    out.push(comp);
  }
  return out;
}

/** Heaviest path through `ids` (each block scores `weight`), using only edges inside `ids`. */
function heaviestPath(chain: Chain, ids: Set<number>, order: number[], weight: (id: number) => number): number[] {
  const best = new Map<number, { score: number; prev: number | null }>();
  for (const id of order) {
    if (!ids.has(id)) continue;
    let score = weight(id);
    let prev: number | null = null;
    for (const p of preds(chain, id)) {
      const bp = best.get(p);
      if (bp && bp.score + weight(id) > score) {
        score = bp.score + weight(id);
        prev = p;
      }
    }
    best.set(id, { score, prev });
  }
  let end: number | null = null;
  for (const [id, b] of best) if (end === null || b.score > best.get(end)!.score) end = id;
  const path: number[] = [];
  for (let at = end; at !== null; at = best.get(at)!.prev) path.unshift(at);
  return path;
}

/** The horizontal runs [lane, x1, x2] an edge draws without a detour (see the routing below). */
function runsOf(la: number, lb: number, xa: number, xb: number): [number, number, number][] {
  if (la === lb) return [[la, xa, xb]];
  if (Math.abs(la) <= Math.abs(lb)) return [[la, xa, xa + BEND], [lb, xa + BEND, xb]];
  return [[la, xa, xb - BEND], [lb, xb - BEND, xb]];
}

function mostCommonRow(rows: number[]): number {
  const n = new Map<number, number>();
  for (const r of rows) n.set(r, (n.get(r) ?? 0) + 1);
  let best = 0;
  let bestN = -1;
  for (const [r, c] of n) if (c > bestN || (c === bestN && r < best)) [best, bestN] = [r, c];
  return best;
}

interface Placed {
  ids: number[];
  x: Map<number, number>;
  lane: Map<number, number>;
  /** edge key → lane of its detour */
  via: Map<string, number>;
  book: LaneBook;
  homeRow: number | undefined;
}

type BlockById = Map<number, Chain['blocks'][number]>;

const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;

/** Lay out one connected component on its own: x layers, a spine on lane 0, branches and detours around it. */
function placeComponent(chain: Chain, ids: number[], order: number[], byId: BlockById): Placed {
  const rowOf = (id: number) => byId.get(id)?.pos?.row;
  const inComp = new Set(ids);
  // ── x: longest-path layering, then pull terminal Outputs to the right edge
  const x = new Map<number, number>();
  for (const id of order) {
    if (!inComp.has(id)) continue;
    const ps = preds(chain, id);
    x.set(id, ps.length ? Math.max(...ps.map((p) => x.get(p)! + 1)) : 0);
  }
  const maxX = Math.max(...ids.map((id) => x.get(id)!));
  for (const id of ids) if (byId.get(id)?.family === 'output' && succs(chain, id).length === 0) x.set(id, maxX);
  // A block no Input feeds (its input was cut, or it never had one) would land in the first column
  // however far along the chain it feeds in. Pull it right instead, to just before what it feeds.
  const fed = new Set<number>();
  for (const id of order) {
    if (!inComp.has(id)) continue;
    if (byId.get(id)?.family === 'input' || preds(chain, id).some((p) => fed.has(p))) fed.add(id);
  }
  if (fed.size) {
    for (const id of [...order].reverse()) {
      if (!inComp.has(id) || fed.has(id)) continue;
      const ss = succs(chain, id);
      if (ss.length) x.set(id, Math.max(0, Math.min(...ss.map((s) => x.get(s)! - 1))));
    }
  }

  // ── lanes
  const lane = new Map<number, number>();
  const book = new LaneBook();
  // The spine follows the device's own main row: blocks on it (and Input/Output, the chain's
  // anchors) count strongly, blocks parked on other rows count slightly against. So a parallel
  // block next to a dry connection stays a branch instead of becoming the main line. Without
  // grid positions (a chain not placed yet) every block counts the same: plain longest path.
  const knownRows = ids.map(rowOf).filter((r): r is number => r !== undefined);
  const homeRow = knownRows.length ? mostCommonRow(knownRows) : undefined;
  // An Input that starts the chain, or an Output that ends it, anchors the main line wherever it
  // sits on the grid (one notch below a main-row block, so a main-row anchor wins a tie). An Input
  // or Output partway along (something feeds or follows it) counts by its row like any block.
  const anchors = (id: number) => {
    const fam = byId.get(id)?.family;
    return (fam === 'input' && preds(chain, id).length === 0) || (fam === 'output' && succs(chain, id).length === 0);
  };
  const spineWeight = (id: number) => {
    const r = rowOf(id);
    if (r === undefined || r === homeRow) return 1000;
    return anchors(id) ? 999 : -1;
  };
  const spine = heaviestPath(chain, inComp, order, spineWeight);
  for (const id of spine) lane.set(id, 0);
  book.take(0, [x.get(spine[0])! - NODE_PAD, x.get(spine[spine.length - 1])! + NODE_PAD]);

  // Branches are laid out one grid row at a time, nearest the main row first, so they stack in
  // the same order as on the device: a long branch further out can't claim the lane next to the
  // main line ahead of a short one nearer to it. Blocks with no grid row go with the main row.
  const home = homeRow ?? 0;
  const gridRow = (id: number) => rowOf(id) ?? home;
  const rowGroups = [...new Set(ids.filter((id) => !lane.has(id)).map(gridRow))].sort(
    (a, b) => Math.abs(a - home) - Math.abs(b - home) || a - b
  );
  let alternate = 1;
  for (;;) {
    const remaining = ids.filter((id) => !lane.has(id));
    if (!remaining.length) break;
    const groupRow = rowGroups.find((r) => remaining.some((id) => gridRow(id) === r))!;
    const left = new Set(remaining.filter((id) => gridRow(id) === groupRow));
    const path = heaviestPath(chain, left, order, () => 1);
    const first = path[0];
    const last = path[path.length - 1];
    const inAnchors = preds(chain, first).filter((p) => lane.has(p));
    const outAnchors = succs(chain, last).filter((s) => lane.has(s));
    const anchors = [...inAnchors, ...outAnchors];
    const parentLane = anchors.length ? anchors.map((a) => lane.get(a)!).sort((a, b) => Math.abs(b) - Math.abs(a))[0] : 0;

    // direction: follow the device grid when it says above/below, else nest outward, else alternate
    const pathRows = path.map(rowOf).filter((r): r is number => r !== undefined);
    const anchorRows = anchors.map(rowOf).filter((r): r is number => r !== undefined);
    let dir = 0;
    let fromGrid = false;
    if (pathRows.length && anchorRows.length) {
      const d = mean(pathRows) - mean(anchorRows);
      if (Math.abs(d) > 0.01) {
        dir = Math.sign(d);
        fromGrid = true;
      }
    }
    if (!dir) dir = parentLane !== 0 ? Math.sign(parentLane) : alternate;
    if (!fromGrid && parentLane === 0) alternate = -alternate;

    const span: Span = [
      Math.min(x.get(first)! - NODE_PAD, ...inAnchors.map((p) => x.get(p)! + BEND)),
      Math.max(x.get(last)! + NODE_PAD, ...outAnchors.map((s) => x.get(s)! - BEND))
    ];
    const candidates: number[] = [];
    for (let k = 1; k <= 12; k++) {
      if (fromGrid) candidates.push(parentLane + dir * k);
      else candidates.push(parentLane + dir * k, parentLane - dir * k);
    }
    if (fromGrid) for (let k = 1; k <= 12; k++) candidates.push(parentLane - dir * k);
    const chosen = candidates.find((l) => (l !== 0 || !anchors.length) && book.free(l, span)) ?? parentLane + dir * 13;
    for (const id of path) lane.set(id, chosen);
    book.take(chosen, span);
  }

  // ── detours: an edge whose horizontal run would pass through another block gets its own lane
  const via = new Map<string, number>();
  for (const e of chain.edges) {
    if (!inComp.has(e.from)) continue;
    const la = lane.get(e.from)!;
    const lb = lane.get(e.to)!;
    const xa = x.get(e.from)!;
    const xb = x.get(e.to)!;
    const blocked = runsOf(la, lb, xa, xb).some(([l, x1, x2]) =>
      ids.some((id) => id !== e.from && id !== e.to && lane.get(id) === l && x.get(id)! > x1 + 0.01 && x.get(id)! < x2 - 0.01)
    );
    if (!blocked) continue;
    const span: Span = [xa + BEND, xb - BEND];
    const dir = la !== 0 ? Math.sign(la) : -1; // a dry/bypass run around the spine goes above it
    const cands: number[] = [];
    for (let k = 1; k <= 12; k++) cands.push(la + dir * k, la - dir * k);
    const v = cands.find((l) => l !== 0 && book.free(l, span)) ?? la + dir * 13;
    book.take(v, span);
    via.set(`${e.from}>${e.to}`, v);
  }
  return { ids, x, lane, via, book, homeRow };
}

/**
 * Where a device grid column falls on the main chain's x axis: the x of main-chain blocks in that
 * column, else interpolated between the nearest columns either side, else one step per column past
 * the ends. Undefined when the main chain has no grid positions.
 */
function columnToX(main: Placed, byId: BlockById): ((col: number) => number) | undefined {
  const pts = main.ids
    .map((id) => ({ col: byId.get(id)?.pos?.col, x: main.x.get(id)! }))
    .filter((p): p is { col: number; x: number } => p.col !== undefined);
  if (!pts.length) return undefined;
  return (col) => {
    const at = pts.filter((p) => p.col === col);
    if (at.length) return Math.min(...at.map((p) => p.x));
    const lo = pts.filter((p) => p.col < col).sort((a, b) => b.col - a.col || b.x - a.x)[0];
    const hi = pts.filter((p) => p.col > col).sort((a, b) => a.col - b.col || a.x - b.x)[0];
    if (lo && hi) return lo.x + ((col - lo.col) * (hi.x - lo.x)) / (hi.col - lo.col);
    return lo ? lo.x + (col - lo.col) : hi!.x - (hi!.col - col);
  };
}

export function computeLayout(chain: Chain): Layout {
  const byId: BlockById = new Map(chain.blocks.map((b) => [b.id, b]));
  const rowOf = (id: number) => byId.get(id)?.pos?.row;
  const order = topoOrder(chain, (id) => (byId.get(id)?.pos?.col ?? 99) * 10 + (rowOf(id) ?? 5));

  const comps = components(chain)
    .map((ids) => ({ ids, hasIO: ids.some((id) => byId.get(id)?.family === 'input') && ids.some((id) => byId.get(id)?.family === 'output') }))
    .sort((a, b) => Number(b.hasIO) - Number(a.hasIO) || b.ids.length - a.ids.length);
  if (!comps.length) return { nodes: new Map(), edges: [], components: [], width: 1, height: 1 };

  // The main chain is laid out first. Every other component (blocks not wired to it) goes where it
  // sits on the device: by the main-chain blocks from the same grid columns, on the side its grid
  // row is on, in the nearest free lanes. Never on the main line itself.
  const main = placeComponent(chain, comps[0].ids, order, byId);
  const x = new Map(main.x);
  const lane = new Map(main.lane);
  const via = new Map(main.via);
  const book = main.book;
  const compOf = new Map<number, number>(main.ids.map((id) => [id, 0]));
  const colX = columnToX(main, byId);
  const mainEnd = Math.max(...main.ids.map((id) => main.x.get(id)!));

  comps.slice(1).forEach(({ ids }, i) => {
    const ci = i + 1;
    const c = placeComponent(chain, ids, order, byId);
    // horizontal: line its first placed block up with that block's grid column
    const anchor = ids.filter((id) => byId.get(id)?.pos).sort((p, q) => c.x.get(p)! - c.x.get(q)!)[0];
    let dx = colX && anchor !== undefined ? Math.round(colX(byId.get(anchor)!.pos!.col)) - c.x.get(anchor)! : mainEnd + 1;
    dx = Math.max(dx, -Math.min(...ids.map((id) => c.x.get(id)!)));
    // vertical: the side of the main chain its grid rows are on (no rows known: nearest free side)
    const rows = ids.map(rowOf).filter((r): r is number => r !== undefined);
    const side = rows.length && main.homeRow !== undefined ? Math.sign(mean(rows) - main.homeRow) : 0;
    const shifts: number[] = [];
    for (let k = 1; k <= 24; k++) shifts.push(...(side ? [side * k] : [k, -k]));
    if (side) for (let k = 1; k <= 24; k++) shifts.push(-side * k);
    const fits = (s: number) => c.book.entries.every(([l, [a, b]]) => l + s !== 0 && book.free(l + s, [a + dx, b + dx]));
    const shift = shifts.find(fits) ?? (side || 1) * 25;
    for (const id of ids) {
      x.set(id, c.x.get(id)! + dx);
      lane.set(id, c.lane.get(id)! + shift);
      compOf.set(id, ci);
    }
    for (const [k, l] of c.via) via.set(k, l + shift);
    for (const [l, [a, b]] of c.book.entries) book.take(l + shift, [a + dx, b + dx]);
  });

  // ── compact lanes to rows
  const used = [...new Set([...lane.values(), ...via.values()])].sort((a, b) => a - b);
  const rowOfLane = new Map(used.map((l, i) => [l, i]));
  const nodes = new Map<number, LayoutNode>();
  for (const blk of chain.blocks) {
    const l = lane.get(blk.id)!;
    const ci = compOf.get(blk.id)!;
    nodes.set(blk.id, { id: blk.id, x: x.get(blk.id)!, y: rowOfLane.get(l)!, lane: l, component: ci, spine: ci === 0 && l === 0 });
  }
  const edgeVia = new Map([...via].map(([k, l]) => [k, rowOfLane.get(l)!] as const));
  const result: LayoutComponent[] = comps.map(({ ids }, ci) => {
    const ys = ids.map((id) => nodes.get(id)!.y);
    return { index: ci, top: Math.min(...ys), rows: Math.max(...ys) - Math.min(...ys) + 1, main: ci === 0, blockIds: ids };
  });
  const top = used.length;

  const edges: LayoutEdge[] = chain.edges.map((e) => {
    const a = nodes.get(e.from)!;
    const b = nodes.get(e.to)!;
    const via = edgeVia.get(`${e.from}>${e.to}`);
    let points: [number, number][];
    let mid: [number, number];
    if (via !== undefined) {
      const vy = via;
      points = [[a.x, a.y], [a.x + BEND, a.y], [a.x + BEND, vy], [b.x - BEND, vy], [b.x - BEND, b.y], [b.x, b.y]];
      mid = [(a.x + b.x) / 2, vy];
    } else if (a.y === b.y) {
      points = [[a.x, a.y], [b.x, b.y]];
      mid = [(a.x + b.x) / 2, a.y];
    } else if (Math.abs(a.lane) <= Math.abs(b.lane)) {
      // leaving toward an outer lane: change lanes right after the source
      points = [[a.x, a.y], [a.x + BEND, a.y], [a.x + BEND, b.y], [b.x, b.y]];
      mid = [(a.x + BEND + b.x) / 2, b.y];
    } else {
      // coming back in: run along the outer lane, change lanes right before the target
      points = [[a.x, a.y], [b.x - BEND, a.y], [b.x - BEND, b.y], [b.x, b.y]];
      mid = [(a.x + b.x - BEND) / 2, a.y];
    }
    return { from: e.from, to: e.to, points, mid };
  });

  const width = Math.max(1, ...[...nodes.values()].map((n) => n.x + 1));
  return { nodes, edges, components: result, width, height: Math.max(1, top) };
}
