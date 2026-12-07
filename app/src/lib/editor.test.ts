// The editor on offline presets: clear and revert, the write queue (edits show at once and are written
// in the background, each behind the last one's read-back, and the queue stops when one goes wrong), and
// the selected block, which follows the block when it moves and clears when it leaves the preset.
import { describe, expect, it } from 'vitest';
import { Editor } from './editor.svelte';
import { MockDevice, type Device } from './device/device';
import { MOCK_PRESETS } from './presets';
import { insertAfter, removeBlock, replaceBlock, insertOnEdge } from './model/ops';
import { planMove } from './model/move';
import { gridSignature } from './model/diff';
import type { Grid, WriteOp } from './model/types';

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

  it('reports what it is writing without holding up the app, and nothing once done', async () => {
    const e = await open();
    const seen: string[] = [];
    let held = false;
    const watch = setInterval(() => {
      if (e.writing) seen.push(`${e.writing.step} ${e.writing.done}/${e.writing.total}`);
      held ||= !!e.progress || !!e.busy;
    }, 1);
    const p = new MockDevice('slow', e.grid!, 5);
    await e.open(p);
    held = false;
    await e.apply(removeBlock(e.chain!, DRV));
    clearInterval(watch);
    expect(seen.some((s) => s.startsWith('Writing'))).toBe(true);
    expect(held).toBe(false);
    expect(e.writing).toBeNull();
    expect(e.queued).toBe(0);
  });
});

/** A unit in front of the mock: it can be told to fail a write, to drop cable writes without a word (as
 *  the FM9 did with badly encoded cable frames), or to load another preset. */
class Unit implements Device {
  readonly kind = 'live';
  readonly label = 'Test unit';
  number = 402;
  failAt: number | null = null;
  ignoreCables = false;
  writes = 0;
  constructor(readonly mock: MockDevice) {}
  catalog() {
    return this.mock.catalog();
  }
  async preset() {
    return { number: this.number, name: 'Scratch' };
  }
  readGrid() {
    return this.mock.readGrid();
  }
  async write(op: WriteOp) {
    if (this.writes++ === this.failAt) throw new Error('The unit refused the write');
    if (this.ignoreCables && op.kind === 'cable') return;
    await this.mock.write(op);
  }
  revert() {
    return this.mock.revert();
  }
}

async function openUnit(id = 'gift', delay = 2) {
  const p = MOCK_PRESETS.find((m) => m.id === id)!;
  const unit = new Unit(new MockDevice(p.label, p.grid(), delay));
  const editor = new Editor();
  await editor.open(unit);
  editor.unlock(true);
  return { editor, unit };
}

/** A block the preset doesn't have yet, other than Chorus 1. */
const spare = (e: Editor) =>
  e.catalog.find((b) => /^(Flanger|Phaser|Rotary|Tremolo|Pitch) 1$/.test(b.name) && !e.chain!.blocks.some((c) => c.id === b.effectId))!;

/** Queue three edits one after the other, as fast as they can be made: insert Chorus 1 after Amp 1,
 *  another new block after it, then remove Drive 1. Each is compiled against the grid on screen. */
function three(e: Editor) {
  const done = [
    e.apply(insertAfter(e.chain!, AMP, info(e, 'Chorus 1'))),
    e.apply(insertAfter(e.chain!, info(e, 'Chorus 1').effectId, spare(e))),
    e.apply(removeBlock(e.chain!, DRV))
  ];
  return Promise.all(done);
}

describe('write queue', () => {
  it('shows each edit at once and writes them in order, each read back before the next', async () => {
    const { editor: e, unit } = await openUnit();
    const done = three(e);
    // all three are on screen and in the undo stack before anything is written
    const planned = structuredClone(e.grid!);
    expect(e.chain!.blocks.some((b) => b.id === DRV)).toBe(false);
    expect(e.undoStack.map((u) => u.label)).toHaveLength(3);
    expect(e.queued).toBe(3);
    expect(e.log.slice(0, 3).map((l) => l.status)).toEqual(['queued', 'queued', expect.stringMatching(/queued|running/)]);
    expect(await done).toEqual([true, true, true]);
    expect(e.log.slice(0, 3).map((l) => l.status)).toEqual(['ok', 'ok', 'ok']);
    expect(gridSignature(await unit.readGrid())).toBe(gridSignature(planned));
    expect(gridSignature(e.grid!)).toBe(gridSignature(planned));
    expect(e.queued).toBe(0);
    expect(e.error).toBeNull();
  });

  it('undoes queued edits, last first, behind them in the queue', async () => {
    const { editor: e, unit } = await openUnit();
    const before = gridSignature(e.grid!);
    const done = three(e);
    void e.undo();
    void e.undo();
    void e.undo();
    expect(gridSignature(e.grid!)).toBe(before);
    expect(e.undoStack).toEqual([]);
    await done;
    await e.settled();
    expect(e.log.slice(0, 6).every((l) => l.status === 'ok')).toBe(true);
    expect(gridSignature(await unit.readGrid())).toBe(before);
  });

  it('stops at a read-back that differs from the plan: the edits after it are dropped, and the unit is shown', async () => {
    const { editor: e, unit } = await openUnit();
    unit.ignoreCables = true;
    const results = await three(e);
    expect(results).toEqual([false, false, false]);
    const [third, second, first] = e.log;
    expect(first.status).toBe('mismatch');
    expect([second.status, third.status]).toEqual(['dropped', 'dropped']);
    expect(second.done).toBe(0);
    expect(e.error).toMatch(/2 edits queued after it were dropped/);
    // what the unit holds, not the plan; and nothing to undo, since nothing landed as planned
    expect(gridSignature(e.grid!)).toBe(gridSignature(await unit.readGrid()));
    expect(e.undoStack).toEqual([]);
    expect(e.queued).toBe(0);
  });

  it('stops at a failed write, keeps the edits that landed, and can undo them', async () => {
    const { editor: e, unit } = await openUnit();
    const start = gridSignature(e.grid!);
    const first = e.apply(insertAfter(e.chain!, AMP, info(e, 'Chorus 1')));
    const afterFirst = gridSignature(e.grid!);
    await first;
    // the next edit fails on its first write
    unit.failAt = unit.writes;
    const rest = Promise.all([e.apply(removeBlock(e.chain!, DRV)), e.apply(removeBlock(e.chain!, CAB))]);
    expect(await rest).toEqual([false, false]);
    expect(e.log[1]).toMatchObject({ status: 'error', note: 'The unit refused the write' });
    expect(e.log[0].status).toBe('dropped');
    expect(gridSignature(e.grid!)).toBe(afterFirst);
    expect(e.undoStack.map((u) => u.label)).toEqual([e.log[2].label]);
    await e.undo();
    expect(gridSignature(e.grid!)).toBe(start);
  });

  it('drops the edits still waiting when editing is locked, and lets the one being written finish', async () => {
    const { editor: e, unit } = await openUnit('gift', 20);
    const done = three(e);
    await new Promise((r) => setTimeout(r, 30)); // the first is being written
    e.unlock(false);
    expect(await done).toEqual([true, false, false]);
    expect(e.log.slice(0, 2).map((l) => l.status)).toEqual(['dropped', 'dropped']);
    expect(e.undoStack).toHaveLength(1);
    expect(gridSignature(e.grid!)).toBe(gridSignature(await unit.readGrid()));
    expect(e.chain!.blocks.some((b) => b.id === info(e, 'Chorus 1').effectId)).toBe(true);
  });

  it('writes nothing more once the unit has loaded another preset, and locks', async () => {
    const { editor: e, unit } = await openUnit('gift', 20);
    unit.number = 403; // the user picks another preset on the unit before the first write goes out
    const done = three(e);
    expect(await done).toEqual([false, false, false]);
    expect(unit.writes).toBe(0);
    expect(e.unlockedPreset).toBeNull();
    expect(e.preset?.number).toBe(403);
    expect(e.error).toMatch(/Preset changed to 403/);
  });

  it('holds up the app for a large edit, from when it is queued until it has landed, and for its undo', async () => {
    const { editor: e } = await openUnit('gift', 5);
    const small = e.apply(removeBlock(e.chain!, DRV));
    expect(e.progress).toBeNull(); // a small edit doesn't
    const steps: string[] = [];
    const watch = setInterval(() => e.progress && steps.push(e.progress.step), 1);
    const clear = e.clear();
    // queued behind the small edit, it holds the app already
    expect(e.progress).toMatchObject({ label: expect.stringMatching(/^Clear the grid/), step: 'Waiting for the edits before it' });
    await small;
    expect(e.progress).not.toBeNull();
    await clear;
    expect(e.progress).toBeNull();
    expect(steps).toContain('Writing');
    const undo = e.undo();
    expect(e.progress?.label).toMatch(/^Undo: Clear the grid/);
    await undo;
    clearInterval(watch);
    expect(e.progress).toBeNull();
    expect(e.log[0].status).toBe('ok');
  });

  it('lets go of the app when a large edit is dropped behind one that went wrong', async () => {
    const { editor: e, unit } = await openUnit('gift', 5);
    unit.ignoreCables = true;
    const first = e.apply(insertAfter(e.chain!, AMP, info(e, 'Chorus 1')));
    const clear = e.clear();
    expect(e.progress).not.toBeNull();
    expect(await Promise.all([first, clear])).toEqual([false, false]);
    expect(e.progress).toBeNull();
    expect(e.log[0].status).toBe('dropped');
  });

  it('drops queued edits when another preset is opened, after the one being written', async () => {
    const { editor: e, unit } = await openUnit('gift', 20);
    const done = three(e);
    await new Promise((r) => setTimeout(r, 30));
    const p = MOCK_PRESETS.find((m) => m.id === 'twin')!;
    await e.open(new MockDevice(p.label, p.grid(), 0));
    expect(await done).toEqual([true, false, false]);
    const g: Grid = await unit.readGrid();
    expect(g.cells.some((c) => c.effectId === info(e, 'Chorus 1').effectId)).toBe(true);
    expect(e.undoStack).toEqual([]);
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
