// Grid → grid write plan. Device rules this relies on (checked on an FM9, fw 12.0):
//  - placing a block never cables it; cables are separate writes
//  - clearing a cell drops the cables into it and out of it
//  - a block can be on the grid once, so a move is clear-then-place (its settings survive)
import type { Grid, GridCell, WriteOp } from './types';
import { SHUNT_BASE, cellKey as key } from './types';

export function diffGrids(from: Grid, to: Grid): WriteOp[] {
  const before = new Map(from.cells.map((c) => [key(c.row, c.col), c]));
  const after = new Map(to.cells.map((c) => [key(c.row, c.col), c]));
  /** Cells that keep the same occupant, so their cables can be diffed rather than rebuilt. */
  const kept = new Set<string>();
  for (const [k, c] of after) if (before.get(k)?.effectId === c.effectId) kept.add(k);

  const clears: WriteOp[] = [];
  const places: WriteOp[] = [];
  const connects: WriteOp[] = [];
  const disconnects: WriteOp[] = [];

  for (const [k, c] of before) if (!kept.has(k)) clears.push({ kind: 'clear', row: c.row, col: c.col, was: c.name });
  for (const [k, c] of after) if (!kept.has(k)) places.push({ kind: 'place', row: c.row, col: c.col, blockId: c.effectId, name: c.name });

  for (const [k, c] of after) {
    const old = kept.has(k) ? before.get(k)! : undefined;
    for (const r of c.fromRows) {
      const srcKept = kept.has(key(r, c.col - 1));
      if (old && srcKept && old.fromRows.includes(r)) continue; // cable is already there
      connects.push({ kind: 'cable', srcRow: r, srcCol: c.col - 1, destRow: c.row, connect: true });
    }
  }
  for (const k of kept) {
    const old = before.get(k)!;
    const now = after.get(k)!;
    for (const r of old.fromRows) {
      if (now.fromRows.includes(r) || !kept.has(key(r, old.col - 1))) continue; // still wanted, or gone with a clear
      disconnects.push({ kind: 'cable', srcRow: r, srcCol: old.col - 1, destRow: old.row, connect: false });
    }
  }
  return [...disconnects, ...clears, ...places, ...connects];
}

/** Order-free fingerprint of a grid's occupants and cabling, for "did the device end up where we meant". */
export function gridSignature(grid: Grid): string {
  return grid.cells
    .map((c: GridCell) => `${c.row},${c.col}:${c.effectId}<${[...c.fromRows].sort((a, b) => a - b).join('.')}`)
    .sort()
    .join(' ');
}

/** Apply write ops to a grid the way the device does (used by the mock device and the tests). */
export function applyOps(grid: Grid, ops: WriteOp[], nameOf: (blockId: number) => string): Grid {
  let cells = grid.cells.map((c) => ({ ...c, fromRows: [...c.fromRows] }));
  const at = (r: number, c: number) => cells.find((x) => x.row === r && x.col === c);
  const clear = (row: number, col: number) => {
    cells = cells.filter((x) => !(x.row === row && x.col === col));
    for (const x of cells) if (x.col === col + 1) x.fromRows = x.fromRows.filter((r) => r !== row);
  };
  for (const op of ops) {
    if (op.kind === 'clear') clear(op.row, op.col);
    else if (op.kind === 'place') {
      if (op.blockId < SHUNT_BASE && cells.some((x) => x.effectId === op.blockId && !(x.row === op.row && x.col === op.col))) {
        throw new Error(`${nameOf(op.blockId)} is already placed — move it instead (409)`);
      }
      if (at(op.row, op.col)) clear(op.row, op.col);
      cells.push({ row: op.row, col: op.col, effectId: op.blockId, name: nameOf(op.blockId), isShunt: op.blockId >= SHUNT_BASE, fromRows: [] });
    } else {
      const src = at(op.srcRow, op.srcCol);
      const dest = at(op.destRow, op.srcCol + 1);
      if (!src || !dest) throw new Error(`Cable r${op.srcRow + 1}c${op.srcCol + 1} → r${op.destRow + 1}c${op.srcCol + 2} has an empty end`);
      if (op.connect && !dest.fromRows.includes(op.srcRow)) dest.fromRows.push(op.srcRow);
      if (!op.connect) dest.fromRows = dest.fromRows.filter((r) => r !== op.srcRow);
    }
  }
  return { ...grid, cells };
}
