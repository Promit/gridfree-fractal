import type { Edge, GridPos } from '../model/types';
import type { MoveTarget } from '../model/move';

/** What the user asked for in the chain view. Actions that add a block go through the picker first. */
export type ChainAction =
  /** `at`: the cell the add stands for, when not the one right after the connection's input (see insertOnEdge). */
  | { kind: 'insert'; edge: Edge; at?: GridPos }
  | { kind: 'branch'; edge: Edge; dir: -1 | 1; at?: GridPos }
  /** A block in a shunt's cell (dir 0) or the cell right above or below it, taking everything that
   *  runs through the shunt (`froms`) on to `to`. */
  | { kind: 'shunt'; froms: number[]; to: number; dir: 0 | -1 | 1; at: GridPos }
  | { kind: 'parallel'; block: number; dir: -1 | 1 }
  | { kind: 'before'; block: number }
  | { kind: 'after'; block: number }
  | { kind: 'remove'; block: number }
  | { kind: 'replace'; block: number }
  | { kind: 'disconnect'; edge: Edge }
  | { kind: 'connect'; from: number; to: number }
  | { kind: 'seed' }
  | { kind: 'closeGap'; gaps: number[] }
  | { kind: 'move'; block: number; target: MoveTarget };

export const needsPicker = (a: ChainAction) => a.kind === 'replace' || a.kind === 'shunt' || a.kind === 'insert' || a.kind === 'branch' || a.kind === 'parallel' || a.kind === 'before' || a.kind === 'after';
