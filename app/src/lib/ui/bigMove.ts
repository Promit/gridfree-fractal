// An add that moves two or more blocks out of the way (pushed along their row, squeezed into spare
// columns, or rows sliding over at the top or bottom of the grid) is a big move: drawn yellow, with a tip
// that says what moves, and it asks before it writes anything. So is a drop that moves any block but the
// one dropped.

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

type Compiled = { strategy: 'stable' | 'compact' | 'slide'; slid?: -1 | 1; moved: number[] };

/** Whether a compiled add is a big move, and what it moves: two blocks or more, however they make room. One
 *  block nudged along its row is not. */
export function bigMove(r: Compiled, nameOf: (id: number) => string, writes: number, vertical: boolean): BigMove | null {
  if (r.moved.length < 2) return null;
  return describe(r, r.moved, nameOf, writes, vertical);
}

/** Whether a drop of block `self` is a big move: whether any other block changes cells, as the drop then
 *  asks first. A target that would is drawn yellow, so nothing moves that the drag didn't show. */
export function bigDrop(r: Compiled, nameOf: (id: number) => string, writes: number, vertical: boolean, self: number): BigMove | null {
  const others = r.moved.filter((id) => id !== self);
  return others.length ? describe(r, others, nameOf, writes, vertical) : null;
}

function describe(r: Compiled, others: number[], nameOf: (id: number) => string, writes: number, vertical: boolean): BigMove {
  const names = others.map(nameOf);
  const who = names.length <= 4 ? listNames(names) : `${names.length} blocks (${names.slice(0, 3).join(', ')} and ${names.length - 3} more)`;
  // a grid row is a lane across the chain: drawn turned, the lanes run left to right
  const way = r.slid === undefined ? '' : vertical ? (r.slid > 0 ? 'one lane right' : 'one lane left') : r.slid > 0 ? 'down a row' : 'up a row';
  const how = r.strategy === 'slide' ? `slides ${who} ${way}` : r.strategy === 'compact' ? `slides ${who} into spare columns` : `pushes ${who} along`;
  const n = others.length === 1 ? '1 block' : `${others.length} blocks`;
  return { short: `moves ${n}`, how, tip: `Big move: ${how} to make room (${writes} writes)` };
}
