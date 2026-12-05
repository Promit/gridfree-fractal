// The selected block is tracked through edits on an offline preset: it follows the block when it
// moves, and clears when the block leaves the preset or another preset is opened.
import { describe, expect, it } from 'vitest';
import { Editor } from './editor.svelte';
import { MockDevice } from './device/device';
import { MOCK_PRESETS } from './presets';
import { insertOnEdge, removeBlock, replaceBlock } from './model/ops';
import { planMove } from './model/move';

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
    e.select(CAB);
    expect(await e.apply(insertOnEdge(e.chain!, { from: AMP, to: CAB }, info(e, 'Chorus 1')))).toBe(true);
    expect(e.selection?.pos).toEqual({ row: 1, col: 7 }); // pushed one column right, still selected
    const plan = planMove(e.chain!, e.grid!, CAB, { kind: 'cell', pos: { row: 0, col: 7 }, beside: { block: CAB, dir: -1 } });
    if (!plan.ok) throw new Error(plan.error);
    await e.applyGrid(plan.label, plan.grid, plan.moved);
    expect(e.selection?.pos).toEqual({ row: 0, col: 7 });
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
