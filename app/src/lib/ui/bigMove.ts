// An add or a drop that only fits by moving other blocks out of the way (rows sliding over at the top or
// bottom of the grid, or blocks squeezed into spare columns) is a big move: drawn yellow, with a tip that
// says what moves, and it asks before it writes anything.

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

/** Whether a compiled add or drop is a big move, and what it moves. `self`: the block being dropped, which doesn't count. */
export function bigMove(
  r: { strategy: 'stable' | 'compact' | 'slide'; slid?: -1 | 1; moved: number[] },
  nameOf: (id: number) => string,
  writes: number,
  vertical: boolean,
  self?: number
): BigMove | null {
  const others = r.moved.filter((id) => id !== self);
  if (r.strategy === 'stable' || others.length < 2) return null;
  const names = others.map(nameOf);
  const who = names.length <= 4 ? listNames(names) : `${names.length} blocks (${names.slice(0, 3).join(', ')} and ${names.length - 3} more)`;
  // a grid row is a lane across the chain: drawn turned, the lanes run left to right
  const way = r.slid === undefined ? '' : vertical ? (r.slid > 0 ? 'one lane right' : 'one lane left') : r.slid > 0 ? 'down a row' : 'up a row';
  const how = r.strategy === 'slide' ? `slides ${who} ${way}` : `slides ${who} into spare columns`;
  return { short: `moves ${others.length} blocks`, how, tip: `Big move: ${how} to make room (${writes} writes)` };
}
