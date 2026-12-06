// The selected block is tracked through edits on an offline preset: it follows the block when it
// moves, and clears when the block leaves the preset or another preset is opened.
import { describe, expect, it } from 'vitest';
import { Editor } from './editor.svelte';
import { MockDevice } from './device/device';
import { MOCK_PRESETS } from './presets';
import { insertOnEdge, removeBlock, replaceBlock } from './model/ops';
import { planMove } from './model/move';
import { gridSignature } from './model/diff';

const AMP = 58;
const CAB = 62;
const DRV = 118;

async function open(id = 'gift') {
  const p = MOCK_PRESETS.find((m) => m.id === id)!;
  const editor = new Editor();
  await editor.open(new MockDevice(p.label, p.grid(), 0));
  return editor;
}
const info = (e: Editor, name: string) => e.catalog.find((b) => b.name === name)!;

describe('clear and revert', () => {
  it('clears the whole grid, and undo puts it back', async () => {
    const e = await open();
    const before = structuredClone(e.grid!);
    await e.clear();
    expect(e.grid!.cells).toEqual([]);
    expect(e.log[0].status).toBe('ok');
    expect(e.log[0].ops.every((op) => op.kind === 'clear')).toBe(true);
    await e.undo();
    expect(gridSignature(e.grid!)).toBe(gridSignature(before));
    expect(e.log[0]).toMatchObject({ label: expect.stringMatching(/^Undo: Clear the grid/), status: 'ok' });
  });

  it('reverts to the preset as stored, dropping edits and the undo history', async () => {
    const e = await open();
    const stored = structuredClone(e.grid!);
    await e.apply(removeBlock(e.chain!, DRV));
    await e.clear();
    expect(e.undoStack.length).toBe(2);
    expect(await e.revert()).toBe(true);
    expect(e.grid).toEqual(stored);
    expect(e.undoStack).toEqual([]);
    expect(e.log[0]).toMatchObject({ label: 'Revert to the stored preset', status: 'ok' });
  });

  it('reports progress while it writes, and none once done', async () => {
    const e = await open();
    const seen: string[] = [];
    const watch = setInterval(() => e.progress && seen.push(`${e.progress.step} ${e.progress.done}/${e.progress.total}`), 1);
    const p = new MockDevice('slow', e.grid!, 5);
    await e.open(p);
    await e.clear();
    clearInterval(watch);
    expect(seen.some((s) => s.startsWith('Writing'))).toBe(true);
    expect(e.progress).toBeNull();
    expect(e.busy).toBeNull();
  });
});

describe('block selection', () => {
  it('selects a block in the preset, and nothing else', async () => {
    const e = await open();
    e.select(AMP);
    expect(e.selected).toBe(AMP);
    expect(e.selection?.name).toBe('Amp 1');
    e.select(9999);
    expect(e.selected).toBeNull();
    e.select(AMP);
    e.select(null);
    expect(e.selection).toBeNull();
  });

  it('keeps the selection through edits that leave the block in place, and moves with it', async () => {
    const e = await open();
    e.select(AMP);
    const was = e.selection!.pos!;
    expect(await e.apply(insertOnEdge(e.chain!, { from: AMP, to: CAB }, info(e, 'Chorus 1')))).toBe(true);
    // the Amp moves left into the spare column before it, rather than the Cab and all after it right
    expect(e.selection?.pos?.row).toBe(was.row);
    expect(e.selection!.pos!.col).toBeLessThan(was.col);
    e.select(CAB);
    const cab = e.selection!.pos!;
    const plan = planMove(e.chain!, e.grid!, CAB, { kind: 'cell', pos: { row: 0, col: cab.col }, beside: { block: CAB, dir: -1 } });
    if (!plan.ok) throw new Error(plan.error);
    await e.applyGrid(plan.label, plan.grid, plan.moved);
    expect(e.selection?.pos).toEqual({ row: 0, col: cab.col });
  });

  it('clears when the block is removed or changed, and comes back with undo only if reselected', async () => {
    const e = await open();
    e.select(DRV);
    await e.apply(removeBlock(e.chain!, DRV));
    expect(e.selected).toBeNull();
    await e.undo();
    expect(e.chain!.blocks.some((b) => b.id === DRV)).toBe(true);
    expect(e.selected).toBeNull();
    e.select(DRV);
    await e.apply(replaceBlock(e.chain!, DRV, info(e, 'Compressor 1')));
    expect(e.selected).toBeNull(); // the app reselects the replacement itself
  });

  it('clears when another preset is opened', async () => {
    const e = await open();
    e.select(AMP);
    const p = MOCK_PRESETS.find((m) => m.id === 'twin')!;
    await e.open(new MockDevice(p.label, p.grid(), 0));
    expect(e.chain!.blocks.some((b) => b.id === AMP)).toBe(true); // Amp 1 is in that preset too
    expect(e.selected).toBeNull();
  });
});
