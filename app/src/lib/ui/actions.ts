import type { Edge } from '../model/types';
import type { MoveTarget } from '../model/move';

/** What the user asked for in the chain view. Actions that add a block go through the picker first. */
export type ChainAction =
  | { kind: 'insert'; edge: Edge }
  | { kind: 'branch'; edge: Edge; dir: -1 | 1 }
  | { kind: 'parallel'; block: number; dir: -1 | 1 }
  | { kind: 'before'; block: number }
  | { kind: 'after'; block: number }
  | { kind: 'remove'; block: number }
  | { kind: 'disconnect'; edge: Edge }
  | { kind: 'connect'; from: number; to: number }
  | { kind: 'seed' }
  | { kind: 'closeGap'; gaps: number[] }
  | { kind: 'move'; block: number; target: MoveTarget };

export const needsPicker = (a: ChainAction) => a.kind === 'insert' || a.kind === 'branch' || a.kind === 'parallel' || a.kind === 'before' || a.kind === 'after';
