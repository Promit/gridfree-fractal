import type { Chain, Edge } from '../model/types';
import type { MoveTarget } from '../model/move';
import { blockName } from '../model/chain';
import { listNames } from './bigMove';

/** What the user asked for in the chain view. Actions that add a block go through the picker first. */
export type ChainAction =
  | { kind: 'branch'; edge: Edge; dir: -1 | 1 }
  | { kind: 'parallel'; block: number; dir: -1 | 1 }
  | { kind: 'before'; block: number }
  | { kind: 'after'; block: number }
  | { kind: 'remove'; block: number }
  | { kind: 'replace'; block: number }
  | { kind: 'disconnect'; edge: Edge }
  | { kind: 'connect'; from: number; to: number }
  /** The first block of an empty preset. */
  | { kind: 'first' }
  | { kind: 'move'; block: number; target: MoveTarget };

export const needsPicker = (a: ChainAction) => a.kind === 'first' || a.kind === 'replace' || a.kind === 'branch' || a.kind === 'parallel' || a.kind === 'before' || a.kind === 'after';

/** Which way a lane step (-1 or +1) lies as drawn: above or below, or in the turned view, left or right. */
export const sideWord = (dir: number, vertical: boolean) => (vertical ? (dir < 0 ? 'left' : 'right') : dir < 0 ? 'above' : 'below');

/** The same, before a block's name: "above Amp 1", "to the left of Amp 1". */
export const besideWord = (dir: number, vertical: boolean) => (vertical ? `to the ${sideWord(dir, vertical)} of` : sideWord(dir, vertical));

/** What an add-a-block action does, in words: the title of the picker it opens, and its bar's tip. */
export function describeAdd(a: ChainAction, chain: Chain, vertical: boolean): string {
  const name = (id: number) => blockName(chain, id);
  // before and after take over every connection on that side: say which, when there are any
  const all = (verb: string, names: string[]) => (names.length ? `, ${verb} ${listNames(names)}` : '');
  switch (a.kind) {
    case 'branch':
      return `New branch ${besideWord(a.dir, vertical)} ${name(a.edge.from)} → ${name(a.edge.to)}`;
    case 'parallel':
      return `Add a block ${besideWord(a.dir, vertical)} ${name(a.block)}, in parallel with it`;
    case 'before':
      return `Insert before ${name(a.block)}` + all('fed by', chain.edges.filter((e) => e.to === a.block).map((e) => name(e.from)));
    case 'after':
      return `Insert after ${name(a.block)}` + all('feeding', chain.edges.filter((e) => e.from === a.block).map((e) => name(e.to)));
    case 'replace':
      return `Change ${name(a.block)} to…`;
    case 'first':
      return 'Add the first block';
    default:
      return 'Add block';
  }
}
