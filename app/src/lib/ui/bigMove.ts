// An add that moves two or more blocks out of the way (pushed along their row, squeezed into spare
// columns, or rows sliding over at the top or bottom of the grid) is a big move: drawn yellow, with a tip
// that says what moves and which way, and it asks before it writes anything. So is a drop that moves any
// block but the one dropped.
import type { Grid } from '../model/types';
import { diffGrids } from '../model/diff';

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

type Compiled = { strategy: 'stable' | 'compact' | 'slide'; slid?: -1 | 1; moved: number[]; grid: Grid };

/** Whether a compiled add is a big move, and what it moves: two blocks or more, however they make room. One
 *  block nudged along its row is not. `prev`: the grid before it. */
export function bigMove(r: Compiled, prev: Grid, nameOf: (id: number) => string, vertical: boolean): BigMove | null {
  if (r.moved.length < 2) return null;
  return describe(r, prev, r.moved, nameOf, vertical);
}

/** Whether a drop of block `self` is a big move: whether any other block changes cells, as the drop then
 *  asks first. A target that would is drawn yellow, so nothing moves that the drag didn't show. */
export function bigDrop(r: Compiled, prev: Grid, nameOf: (id: number) => string, vertical: boolean, self: number): BigMove | null {
  const others = r.moved.filter((id) => id !== self);
  return others.length ? describe(r, prev, others, nameOf, vertical) : null;
}

/**
 * Which ways the blocks went, as the view shows it: "right", "left and right", "right and down". A grid
 * column is a step along the chain and a grid row a lane across it, so drawn turned (top to bottom), a
 * column further on is down and a row further down is to the right.
 */
function ways(prev: Grid, next: Grid, ids: number[], vertical: boolean): string {
  const at = (g: Grid) => new Map(g.cells.filter((c) => !c.isShunt).map((c) => [c.effectId, c]));
  const before = at(prev);
  const after = at(next);
  const went = new Set<string>();
  for (const id of ids) {
    const a = before.get(id);
    const b = after.get(id);
    if (!a || !b) continue;
    const along = Math.sign(b.col - a.col);
    const across = Math.sign(b.row - a.row);
    if (along) went.add(vertical ? (along > 0 ? 'down' : 'up') : along > 0 ? 'right' : 'left');
    if (across) went.add(vertical ? (across > 0 ? 'right' : 'left') : across > 0 ? 'down' : 'up');
  }
  return listNames(['left', 'right', 'up', 'down'].filter((w) => went.has(w)));
}

function describe(r: Compiled, prev: Grid, others: number[], nameOf: (id: number) => string, vertical: boolean): BigMove {
  const names = others.map(nameOf);
  const who = names.length <= 4 ? listNames(names) : `${names.length} blocks (${names.slice(0, 3).join(', ')} and ${names.length - 3} more)`;
  let how: string;
  if (r.strategy === 'slide') {
    // a grid row is a lane across the chain: drawn turned, the lanes run left to right
    const way = r.slid === undefined ? '' : vertical ? (r.slid > 0 ? 'one lane right' : 'one lane left') : r.slid > 0 ? 'down a row' : 'up a row';
    how = `slides ${who} ${way}`;
  } else {
    const way = ways(prev, r.grid, others, vertical);
    how = r.strategy === 'compact' ? `slides ${who} ${way} into spare columns` : `pushes ${who} ${way}`;
  }
  how = how.replace(/ {2,}/g, ' ').trim();
  const n = others.length === 1 ? '1 block' : `${others.length} blocks`;
  return { short: `moves ${n}`, how, tip: `Big move: ${how} to make room (${diffGrids(prev, r.grid).length} writes)` };
}
