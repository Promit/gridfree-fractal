// Shared model types. Grid coordinates are 0-indexed everywhere in the app; only the ForgeFX
// client converts to the 1-indexed write API.

/** One occupied cell of the device routing grid, as `GET /preset/grid` returns it. */
export interface GridCell {
  row: number;
  col: number;
  effectId: number;
  name: string;
  isShunt: boolean;
  /** Rows of the previous column that feed this cell (the cabling). */
  fromRows: number[];
  routeFlag?: number;
}

export interface Grid {
  model: string;
  name: string;
  rows: number;
  cols: number;
  cells: GridCell[];
}

/** Gen-3 shunt (routing cell) effect ids start here; every shunt needs its own id. */
export const SHUNT_BASE = 1024;

/** A grid cell as a map key. */
export const cellKey = (row: number, col: number) => `${row},${col}`;

/** One placeable block from the device catalog (`GET /blocks`). */
export interface BlockInfo {
  effectId: number;
  name: string;
  label: string;
  family: string;
  group: string;
  instance: number;
}

export interface GridPos {
  row: number;
  col: number;
}

export interface ChainBlock {
  id: number; // effect id
  name: string;
  family: string;
  /** Where the block sits on the device grid right now (absent for a block not placed yet). */
  pos?: GridPos;
}

export interface Edge {
  from: number;
  to: number;
}

/** The signal chain: blocks and block→block connections, with shunts collapsed away. */
export interface Chain {
  blocks: ChainBlock[];
  edges: Edge[];
}

/** A single device write, 0-indexed. */
export type WriteOp =
  | { kind: 'clear'; row: number; col: number; was: string }
  | { kind: 'place'; row: number; col: number; blockId: number; name: string }
  | { kind: 'cable'; srcRow: number; srcCol: number; destRow: number; connect: boolean };
