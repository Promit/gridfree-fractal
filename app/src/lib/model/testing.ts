// Test helpers: a seeded random number generator and random presets built the way a user builds them.
import type { BlockInfo, Grid } from './types';
import { gridToChain } from './chain';
import { compileGrid } from './compile';
import { branchFromEdge, centreCell, insertOnEdge, parallelTo, removeBlock } from './ops';
import catalogJson from '../data/fm9-blocks.json';

const catalog = catalogJson as BlockInfo[];
const byName = (n: string) => catalog.find((b) => b.name === n)!;
const chainOf = (g: Grid) => gridToChain(g, catalog);

export function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A preset built the way a user would: from Input → Output, by random inserts, branches, parallels and removals. */
export function randomGrid(r: () => number, rows: number, cols: number): Grid {
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const pool = catalog.filter((b) => b.family !== 'input' && b.family !== 'output' && b.family !== 'shunt').sort(() => r() - 0.5);
  const opts = { rows, cols, model: rows === 6 ? 'fm9' : 'fm3', name: 'fuzz' };
  // Input → Output on the grid's middle row, from the first column
  const [input, output] = [byName('Input 1'), byName('Output 1')];
  const block = (b: BlockInfo) => ({ id: b.effectId, name: b.name, family: b.family });
  const { row } = centreCell(rows, cols);
  const hints = new Map([
    [input.effectId, { row, col: 0 }],
    [output.effectId, { row, col: 1 }]
  ]);
  let res = compileGrid({ blocks: [block(input), block(output)], edges: [{ from: input.effectId, to: output.effectId }] }, { ...opts, hints });
  if (!res.ok) throw new Error(res.error);
  let grid = res.grid;
  const steps = 3 + Math.floor(r() * (rows === 6 ? 14 : 9));
  for (let i = 0; i < steps && pool.length; i++) {
    const chain = chainOf(grid);
    const inner = chain.blocks.filter((b) => b.family !== 'input' && b.family !== 'output');
    const roll = r();
    let edit;
    if (roll < 0.12 && inner.length) edit = removeBlock(chain, pick(inner).id);
    else if (roll < 0.32 && inner.length) edit = parallelTo(chain, pick(inner).id, pool.pop()!, r() < 0.5 ? -1 : 1);
    else if (roll < 0.45) edit = branchFromEdge(chain, pick(chain.edges), pool.pop()!, r() < 0.5 ? -1 : 1);
    else edit = insertOnEdge(chain, pick(chain.edges), pool.pop()!);
    res = compileGrid(edit.chain, { ...opts, prev: grid, hints: edit.hints });
    if (res.ok) grid = res.grid;
  }
  return grid;
}
