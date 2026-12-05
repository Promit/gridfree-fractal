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
export function insertOnEdge(chain: Chain, edge: Edge, info: BlockInfo): ChainEdit {
  assertNew(chain, info);
  const a = posOf(chain, edge.from);
  const b = posOf(chain, edge.to);
  const edges = chain.edges.filter((e) => !sameEdge(e, edge));
  edges.push({ from: edge.from, to: info.effectId }, { from: info.effectId, to: edge.to });
  const hints = new Map<number, Hint>();
  if (a || b) hints.set(info.effectId, { row: (a ?? b)!.row, col: a ? a.col + 1 : b!.col });
  return { chain: { blocks: [...chain.blocks, blockOf(info)], edges }, hints, label: `Insert ${info.name}` };
}

/** A new parallel path a → X → b next to the existing a → b connection. */
export function branchFromEdge(chain: Chain, edge: Edge, info: BlockInfo, dir: -1 | 1): ChainEdit {
  assertNew(chain, info);
  const a = posOf(chain, edge.from);
  const b = posOf(chain, edge.to);
  const edges = [...chain.edges, { from: edge.from, to: info.effectId }, { from: info.effectId, to: edge.to }];
  const hints = new Map<number, Hint>();
  if (a || b) hints.set(info.effectId, { row: (a ?? b)!.row + dir, col: a ? a.col + 1 : b!.col, dir });
  return { chain: { blocks: [...chain.blocks, blockOf(info)], edges: dedupe(edges) }, hints, label: `Branch ${dir < 0 ? 'up' : 'down'}: ${info.name}` };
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

/** New connection from → to (refused if it would loop back). */
export function connect(chain: Chain, from: number, to: number): ChainEdit {
  const name = (id: number) => chain.blocks.find((b) => b.id === id)?.name ?? `#${id}`;
  if (from === to || reaches(chain, to, from)) throw new Error(`${name(from)} → ${name(to)} would feed the signal back into itself`);
  return { chain: { blocks: chain.blocks, edges: dedupe([...chain.edges, { from, to }]) }, hints: new Map(), label: `Connect ${name(from)} → ${name(to)}` };
}

/** Delete one connection. */
export function removeEdge(chain: Chain, edge: Edge): ChainEdit {
  const name = (id: number) => chain.blocks.find((b) => b.id === id)?.name ?? `#${id}`;
  return { chain: { blocks: chain.blocks, edges: chain.edges.filter((e) => !sameEdge(e, edge)) }, hints: new Map(), label: `Disconnect ${name(edge.from)} → ${name(edge.to)}` };
}
