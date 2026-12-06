import type { Edge, GridPos } from '../model/types';
import type { MoveTarget } from '../model/move';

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
