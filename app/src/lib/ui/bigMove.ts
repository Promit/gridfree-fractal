// An add that moves two or more blocks out of the way (pushed along their row, squeezed into spare
// columns, or rows sliding over at the top or bottom of the grid) is a big move: drawn yellow, with a tip
// that says what moves and which way, and it asks before it writes anything. So is a drop that moves two or
// more blocks besides the one dropped: the dragged block is meant to move, and so is a swap's partner, or a
// single neighbour nudged along to make room, which the drop target shows anyway.
import type { Grid } from '../model/types';
import { diffGrids } from '../model/diff';
import type { Strategy } from '../model/compile';

/** "a", "a and b", "a, b and c". */
export const listNames = (ns: string[]) => (ns.length < 2 ? ns.join('') : `${ns.slice(0, -1).join(', ')} and ${ns.at(-1)}`);

export interface BigMove {
  /** For a button: "moves 4 blocks". */
  short: string;
  /** What makes room: "slides Input 1, Amp 1 and Output 1 down a row". */
  how: string;
  /** In full, for a tooltip or the drop label. */
  tip: string;
}

type Compiled = { strategy: Strategy; slid?: -1 | 1; moved: number[]; grid: Grid };

/** Whether a compiled add is a big move, and what it moves: two blocks or more, however they make room. One
 *  block nudged along its row is not. `prev`: the grid before it. */
export function bigMove(r: Compiled, prev: Grid, nameOf: (id: number) => string, vertical: boolean): BigMove | null {
  if (r.moved.length < 2) return null;
  return describe(r, prev, r.moved, nameOf, vertical);
}

/** Whether a drop of block `self` is a big move: whether two or more other blocks change cells, the same
 *  threshold as an add's, not counting the dropped block itself. Such a target is drawn yellow, and the drop
 *  asks first. */
export function bigDrop(r: Compiled, prev: Grid, nameOf: (id: number) => string, vertical: boolean, self: number): BigMove | null {
  const others = r.moved.filter((id) => id !== self);
  return others.length < 2 ? null : describe(r, prev, others, nameOf, vertical);
}

const WAYS = ['left', 'right', 'up', 'down'];

/**
 * Which way a block went, as the view shows it: "right", or "right and down". A grid column is a step
 * along the chain and a grid row a lane across it, so drawn turned (top to bottom), a column further on
 * is down and a row further down is to the right.
 */
function way(prev: Map<number, { row: number; col: number }>, next: Map<number, { row: number; col: number }>, id: number, vertical: boolean): string {
  const a = prev.get(id);
  const b = next.get(id);
  if (!a || !b) return '';
  const went = new Set<string>();
  const along = Math.sign(b.col - a.col);
  const across = Math.sign(b.row - a.row);
  if (along) went.add(vertical ? (along > 0 ? 'down' : 'up') : along > 0 ? 'right' : 'left');
  if (across) went.add(vertical ? (across > 0 ? 'right' : 'left') : across > 0 ? 'down' : 'up');
  return listNames(WAYS.filter((w) => went.has(w)));
}

/** "Amp 1 and Cab 1", or "6 blocks (Amp 1, Cab 1, Chorus 1 and 3 more)". */
const who = (names: string[]) => (names.length <= 4 ? listNames(names) : `${names.length} blocks (${names.slice(0, 3).join(', ')} and ${names.length - 3} more)`);

/** The blocks and which way each went: "Amp 1 and Cab 1 right", or when they went different ways,
 *  "Cab 1 left and Amp 2 right", so each way is said of the blocks that went that way. */
function whoWent(prev: Grid, next: Grid, ids: number[], nameOf: (id: number) => string, vertical: boolean): string {
  const at = (g: Grid) => new Map(g.cells.filter((c) => !c.isShunt).map((c) => [c.effectId, c]));
  const before = at(prev);
  const after = at(next);
  const groups = new Map<string, string[]>();
  for (const id of ids) {
    const w = way(before, after, id, vertical);
    groups.set(w, [...(groups.get(w) ?? []), nameOf(id)]);
  }
  const order = (w: string) => WAYS.indexOf(w.split(' ')[0]);
  return listNames([...groups].sort(([a], [b]) => order(a) - order(b)).map(([w, names]) => `${who(names)} ${w}`.trim()));
}

function describe(r: Compiled, prev: Grid, others: number[], nameOf: (id: number) => string, vertical: boolean): BigMove {
  let how: string;
  if (r.strategy === 'slide') {
    // a grid row is a lane across the chain: drawn turned, the lanes run left to right
    const way = r.slid === undefined ? '' : vertical ? (r.slid > 0 ? 'one lane right' : 'one lane left') : r.slid > 0 ? 'down a row' : 'up a row';
    how = `slides ${who(others.map(nameOf))} ${way}`;
  } else {
    const went = whoWent(prev, r.grid, others, nameOf, vertical);
    how = r.strategy === 'compact' ? `slides ${went} into spare columns` : `pushes ${went}`;
  }
  how = how.replace(/ {2,}/g, ' ').trim();
  const n = others.length === 1 ? '1 block' : `${others.length} blocks`;
  return { short: `moves ${n}`, how, tip: `Big move: ${how} to make room (${diffGrids(prev, r.grid).length} writes)` };
}
