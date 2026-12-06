// Edits on the signal chain. Pure: each returns a new chain plus a grid-placement hint for any new
// block, so the compiler can drop it next to what the user pointed at.
import type { BlockInfo, Chain, ChainBlock, Edge, GridPos } from './types';
import { preds, reaches, succs } from './chain';

export interface Hint extends GridPos {
  /** Preferred direction when the hinted row is taken: -1 up, +1 down. */
  dir?: number;
}

export interface ChainEdit {
  chain: Chain;
  hints: Map<number, Hint>;
  label: string;
}

const sameEdge = (a: Edge, b: Edge) => a.from === b.from && a.to === b.to;
const dedupe = (edges: Edge[]) => edges.filter((e, i) => edges.findIndex((f) => sameEdge(e, f)) === i);
const blockOf = (info: BlockInfo): ChainBlock => ({ id: info.effectId, name: info.name, family: info.family });
const posOf = (chain: Chain, id: number) => chain.blocks.find((b) => b.id === id)?.pos;

function assertNew(chain: Chain, info: BlockInfo) {
  if (chain.blocks.some((b) => b.id === info.effectId)) throw new Error(`${info.name} is already in the preset`);
}

/** a → X → b in place of a → b. */
/** X on the a → b connection. `at`: the cell the add was aimed at, when that isn't the one right after a
 *  (the + on the wire out of a shunt tile stands for the tile's last column). */
export function insertOnEdge(chain: Chain, edge: Edge, info: BlockInfo, at?: GridPos): ChainEdit {
  assertNew(chain, info);
  const a = posOf(chain, edge.from);
  const b = posOf(chain, edge.to);
  const edges = chain.edges.filter((e) => !sameEdge(e, edge));
  edges.push({ from: edge.from, to: info.effectId }, { from: info.effectId, to: edge.to });
  const hints = new Map<number, Hint>();
  if (at) hints.set(info.effectId, { ...at });
  else if (a || b) hints.set(info.effectId, { row: (a ?? b)!.row, col: a ? a.col + 1 : b!.col });
  return { chain: { blocks: [...chain.blocks, blockOf(info)], edges }, hints, label: `Insert ${info.name}` };
}

/** A new parallel path a → X → b next to the existing a → b connection, beside `at` if given (as for insertOnEdge). */
export function branchFromEdge(chain: Chain, edge: Edge, info: BlockInfo, dir: -1 | 1, at?: GridPos): ChainEdit {
  assertNew(chain, info);
  const a = posOf(chain, edge.from);
  const b = posOf(chain, edge.to);
  const edges = [...chain.edges, { from: edge.from, to: info.effectId }, { from: info.effectId, to: edge.to }];
  const hints = new Map<number, Hint>();
  if (at) hints.set(info.effectId, { row: at.row + dir, col: at.col, dir });
  else if (a || b) hints.set(info.effectId, { row: (a ?? b)!.row + dir, col: a ? a.col + 1 : b!.col, dir });
  return { chain: { blocks: [...chain.blocks, blockOf(info)], edges: dedupe(edges) }, hints, label: `Branch ${dir < 0 ? 'up' : 'down'}: ${info.name}` };
}

/**
 * X in a shunt's place, at `at`: every input whose signal runs through the shunt into b goes into
 * X instead, and X into b. With one input that is a plain insert on its connection; with several, X
 * gets what the shunt mixed, as a block put in that cell on the device would.
 */
export function insertAtShunt(chain: Chain, froms: number[], to: number, info: BlockInfo, at: GridPos): ChainEdit {
  assertNew(chain, info);
  const edges = chain.edges.filter((e) => !(e.to === to && froms.includes(e.from)));
  edges.push(...froms.map((p) => ({ from: p, to: info.effectId })), { from: info.effectId, to });
  return { chain: { blocks: [...chain.blocks, blockOf(info)], edges }, hints: new Map([[info.effectId, { ...at }]]), label: `Insert ${info.name}` };
}

/** X beside a shunt, at `at` (the cell above or below it): fed by every input running through it, into b, alongside it. */
export function branchAtShunt(chain: Chain, froms: number[], to: number, info: BlockInfo, at: GridPos, dir: -1 | 1): ChainEdit {
  assertNew(chain, info);
  const edges = [...chain.edges, ...froms.map((p) => ({ from: p, to: info.effectId })), { from: info.effectId, to }];
  return {
    chain: { blocks: [...chain.blocks, blockOf(info)], edges: dedupe(edges) },
    hints: new Map([[info.effectId, { ...at, dir }]]),
    label: `Branch ${dir < 0 ? 'up' : 'down'}: ${info.name}`
  };
}

/** New connections, all at once (refused if any would loop back). */
export function connectAll(chain: Chain, edges: Edge[]): ChainEdit {
  const name = (id: number) => chain.blocks.find((b) => b.id === id)?.name ?? `#${id}`;
  for (const { from, to } of edges)
    if (from === to || reaches(chain, to, from)) throw new Error(`${name(from)} → ${name(to)} would feed the signal back into itself`);
  const fresh = edges.filter((e) => !chain.edges.some((f) => sameEdge(e, f)));
  if (!fresh.length) throw new Error('Those are connected already');
  return { chain: { blocks: chain.blocks, edges: dedupe([...chain.edges, ...fresh]) }, hints: new Map(), label: `Connect ${fresh.map((e) => `${name(e.from)} → ${name(e.to)}`).join(', ')}` };
}

/** X in parallel with block B: same inputs, same outputs. */
export function parallelTo(chain: Chain, blockId: number, info: BlockInfo, dir: -1 | 1): ChainEdit {
  assertNew(chain, info);
  const edges = [...chain.edges];
  for (const p of preds(chain, blockId)) edges.push({ from: p, to: info.effectId });
  for (const s of succs(chain, blockId)) edges.push({ from: info.effectId, to: s });
  const at = posOf(chain, blockId);
  const hints = new Map<number, Hint>();
  if (at) hints.set(info.effectId, { row: at.row + dir, col: at.col, dir });
  return { chain: { blocks: [...chain.blocks, blockOf(info)], edges: dedupe(edges) }, hints, label: `Add ${info.name} ${dir < 0 ? 'above' : 'below'}` };
}

/** X right after B: B → X, and X takes over B's outputs. */
export function insertAfter(chain: Chain, blockId: number, info: BlockInfo): ChainEdit {
  assertNew(chain, info);
  const edges = chain.edges.map((e) => (e.from === blockId ? { from: info.effectId, to: e.to } : e));
  edges.push({ from: blockId, to: info.effectId });
  const at = posOf(chain, blockId);
  const hints = new Map<number, Hint>();
  if (at) hints.set(info.effectId, { row: at.row, col: at.col + 1 });
  return { chain: { blocks: [...chain.blocks, blockOf(info)], edges }, hints, label: `Insert ${info.name}` };
}

/** X right before B: X → B, and X takes over B's inputs. */
export function insertBefore(chain: Chain, blockId: number, info: BlockInfo): ChainEdit {
  assertNew(chain, info);
  const edges = chain.edges.map((e) => (e.to === blockId ? { from: e.from, to: info.effectId } : e));
  edges.push({ from: info.effectId, to: blockId });
  const at = posOf(chain, blockId);
  const hints = new Map<number, Hint>();
  if (at) hints.set(info.effectId, { row: at.row, col: Math.max(0, at.col - 1) });
  return { chain: { blocks: [...chain.blocks, blockOf(info)], edges }, hints, label: `Insert ${info.name}` };
}

/**
 * Remove block B. Its inputs are joined straight to its outputs only where nothing else already
 * carries that signal: removing one leg of a parallel split must not add a dry path in its place.
 */
export function removeBlock(chain: Chain, blockId: number): ChainEdit {
  const name = chain.blocks.find((b) => b.id === blockId)?.name ?? `#${blockId}`;
  const ps = preds(chain, blockId);
  const ss = succs(chain, blockId);
  const rest: Chain = { blocks: chain.blocks.filter((b) => b.id !== blockId), edges: chain.edges.filter((e) => e.from !== blockId && e.to !== blockId) };
  const bridges: Edge[] = [];
  for (const p of ps) for (const s of ss) if (!reaches(rest, p, s)) bridges.push({ from: p, to: s });
  return { chain: { blocks: rest.blocks, edges: dedupe([...rest.edges, ...bridges]) }, hints: new Map(), label: `Remove ${name}` };
}

/** X in place of B: the same cell and the same connections, a different block (B's settings go with it). */
export function replaceBlock(chain: Chain, blockId: number, info: BlockInfo): ChainEdit {
  assertNew(chain, info);
  const old = chain.blocks.find((b) => b.id === blockId);
  if (!old) throw new Error(`#${blockId} is not in the preset`);
  const swap = (n: number) => (n === blockId ? info.effectId : n);
  const blocks = chain.blocks.map((b) => (b.id === blockId ? { ...blockOf(info), pos: old.pos } : b));
  const hints = new Map<number, Hint>();
  if (old.pos) hints.set(info.effectId, { ...old.pos });
  return { chain: { blocks, edges: chain.edges.map((e) => ({ from: swap(e.from), to: swap(e.to) })) }, hints, label: `Change ${old.name} to ${info.name}` };
}

/** Start a chain from nothing: Input → Output. */
export function seedChain(input: BlockInfo, output: BlockInfo, rows: number): ChainEdit {
  const mid = rows === 6 ? 2 : 1;
  return {
    chain: { blocks: [blockOf(input), blockOf(output)], edges: [{ from: input.effectId, to: output.effectId }] },
    hints: new Map([
      [input.effectId, { row: mid, col: 0 }],
      [output.effectId, { row: mid, col: 1 }]
    ]),
    label: `Start chain: ${input.name} → ${output.name}`
  };
}

/** The cell an empty grid's first block goes in: the top left one of the grid's centre (r3c7 on a 6×14
 *  grid), so the chain has room to grow every way. */
export const centreCell = (rows: number, cols: number): GridPos => ({ row: Math.floor((rows - 1) / 2), col: Math.floor((cols - 1) / 2) });

/** The first block of an empty preset, in the cell `at`. */
export function firstBlock(chain: Chain, info: BlockInfo, at: GridPos): ChainEdit {
  if (chain.blocks.length) throw new Error('The preset has blocks already');
  return { chain: { blocks: [blockOf(info)], edges: [] }, hints: new Map([[info.effectId, { ...at }]]), label: `Add ${info.name}` };
}

/** Delete one connection. */
export function removeEdge(chain: Chain, edge: Edge): ChainEdit {
  const name = (id: number) => chain.blocks.find((b) => b.id === id)?.name ?? `#${id}`;
  return { chain: { blocks: chain.blocks, edges: chain.edges.filter((e) => !sameEdge(e, edge)) }, hints: new Map(), label: `Disconnect ${name(edge.from)} → ${name(edge.to)}` };
}
