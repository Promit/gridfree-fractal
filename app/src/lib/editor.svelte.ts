// Editor state: the current device, its grid, the derived chain + layout, and edit application.
import type { BlockInfo, Grid, WriteOp } from './model/types';
import { gridToChain } from './model/chain';
import { computeLayout } from './model/layout';
import { compileGrid } from './model/compile';
import { diffGrids, gridSignature } from './model/diff';
import type { ChainEdit } from './model/ops';
import { withGaps } from './model/gaps';
import { ForgeFxDevice, type Device, type PresetRef } from './device/device';

export interface LogEntry {
  id: number;
  at: Date;
  label: string;
  ops: WriteOp[];
  done: number;
  status: 'running' | 'ok' | 'mismatch' | 'error' | 'noop';
  note?: string;
  strategy?: string;
  moved: string[];
}

let logSeq = 0;

export class Editor {
  device = $state<Device | null>(null);
  grid = $state<Grid | null>(null);
  catalog = $state<BlockInfo[]>([]);
  preset = $state<PresetRef | null>(null);
  busy = $state<string | null>(null);
  error = $state<string | null>(null);
  log = $state<LogEntry[]>([]);
  /** Live writes are allowed only for the preset number the user unlocked. */
  unlockedPreset = $state<number | null>(null);

  chain = $derived(this.grid ? gridToChain(this.grid, this.catalog) : null);
  /** The chain plus its empty slots (spare grid columns inside it), which the view draws too. */
  gapped = $derived(this.chain ? withGaps(this.chain) : null);
  layout = $derived(this.gapped ? computeLayout(this.gapped.chain) : null);
  canEdit = $derived(this.device?.kind === 'mock' || (this.unlockedPreset !== null && this.preset?.number === this.unlockedPreset));

  /** The block the user selected, by effect id. Nothing acts on it yet (there is no block editing),
   *  but it is kept right: it follows the block wherever it moves, and clears when the block leaves
   *  the preset, the preset changes, or another device is opened. Selecting needs no unlock. */
  selected = $state<number | null>(null);
  selection = $derived(this.selected === null ? null : (this.chain?.blocks.find((b) => b.id === this.selected) ?? null));

  select(id: number | null) {
    this.selected = id !== null && this.chain?.blocks.some((b) => b.id === id) ? id : null;
  }

  /** Take on a new grid, dropping the selection if its block is gone. */
  #setGrid(grid: Grid | null) {
    this.grid = grid;
    if (this.selected !== null && !this.chain?.blocks.some((b) => b.id === this.selected)) this.selected = null;
  }

  #unsubEvents: (() => void) | null = null;
  #poll: ReturnType<typeof setInterval> | null = null;

  async open(device: Device) {
    this.#stopLive();
    // a Browser Direct link holds the unit's MIDI port: let it go, so ForgeFX or the official editor can have it
    const prev = this.device;
    if (prev instanceof ForgeFxDevice && prev !== device) void prev.link.close?.().catch(() => {});
    this.device = device;
    this.#setGrid(null);
    this.preset = null;
    this.error = null;
    this.unlockedPreset = null;
    this.undoStack = [];
    await this.#run('Loading…', async () => {
      if (device instanceof ForgeFxDevice) {
        const d = await device.detect();
        if (!d.connected) throw new Error('ForgeFX found no device. Check the unit is on and connected over USB.');
      }
      this.catalog = await device.catalog();
      await this.refresh(true);
    });
    if (device.kind === 'live') this.#startLive();
  }

  async refresh(inner = false) {
    const dev = this.device;
    if (!dev) return;
    const work = async () => {
      const [preset, grid] = [await dev.preset(), await dev.readGrid()];
      if (this.device !== dev) return;
      if (this.preset && preset.number !== this.preset.number) this.selected = null;
      this.preset = preset;
      this.#setGrid(grid);
    };
    if (inner) await work();
    else await this.#run('Reading grid…', work);
  }

  unlock(on: boolean) {
    this.unlockedPreset = on ? (this.preset?.number ?? null) : null;
  }

  /** Compile an edited chain to the grid, write the difference, then read back and verify. True when it all landed. */
  async apply(edit: ChainEdit): Promise<boolean> {
    const before = this.grid;
    if (!before) return false;
    const compiled = compileGrid(edit.chain, { rows: before.rows, cols: before.cols, model: before.model, name: before.name, prev: before, hints: edit.hints });
    if (!compiled.ok) {
      this.error = `${edit.label}: ${compiled.error}`;
      return false;
    }
    const nameOf = (id: number) => this.chain?.blocks.find((b) => b.id === id)?.name ?? `#${id}`;
    if (!(await this.#write(edit.label, compiled.grid, { strategy: compiled.strategy, moved: compiled.moved.map(nameOf) }))) return false;
    this.undoStack = [...this.undoStack, { label: edit.label, grid: before }].slice(-30);
    return true;
  }

  /** Write a grid worked out elsewhere (closing a slot), with undo like any edit. */
  async applyGrid(label: string, target: Grid, moved: number[]) {
    const before = this.grid;
    if (!before) return;
    const nameOf = (id: number) => this.chain?.blocks.find((b) => b.id === id)?.name ?? `#${id}`;
    if (await this.#write(label, target, { moved: moved.map(nameOf) })) {
      this.undoStack = [...this.undoStack, { label, grid: before }].slice(-30);
    }
  }

  undoStack = $state<{ label: string; grid: Grid }[]>([]);

  /** Write the grid back to how it was before the last edit. */
  async undo() {
    const last = this.undoStack.at(-1);
    if (!last || this.busy) return;
    if (await this.#write(`Undo: ${last.label}`, last.grid, { moved: [] })) this.undoStack = this.undoStack.slice(0, -1);
  }

  /** Bring the device grid to `target`: diff, write, read back, verify. True when it all landed. */
  async #write(label: string, target: Grid, meta: { strategy?: string; moved: string[] }): Promise<boolean> {
    const dev = this.device;
    const before = this.grid;
    if (!dev || !before) return false;
    if (!this.canEdit) {
      this.error = 'Editing is locked. Unlock it for this preset first.';
      return false;
    }
    const ops = diffGrids(before, target);
    const entry: LogEntry = { id: ++logSeq, at: new Date(), label, ops, done: 0, status: ops.length ? 'running' : 'noop', ...meta };
    this.log = [entry, ...this.log].slice(0, 50);
    const live = () => this.log.find((l) => l.id === entry.id)!;
    if (!ops.length) return false;

    await this.#run(`${label}…`, async () => {
      if (dev.kind === 'live') {
        const p = await dev.preset();
        if (p.number !== this.unlockedPreset) {
          this.unlockedPreset = null;
          live().status = 'error';
          live().note = 'Nothing written: the preset changed.';
          await this.refresh(true);
          throw new Error(`Preset changed to ${p.number} (${p.name}); edits were locked and nothing was written.`);
        }
      }
      // show the result right away; the read-back below replaces it with what the device really holds
      this.#setGrid(target);
      try {
        for (const op of ops) {
          await dev.write(op);
          live().done++;
        }
      } catch (e) {
        live().status = 'error';
        live().note = (e as Error).message;
        throw e;
      } finally {
        await this.refresh(true);
      }
      const match = this.grid && gridSignature(this.grid) === gridSignature(target);
      live().status = match ? 'ok' : 'mismatch';
      if (!match) live().note = 'The device grid differs from the planned grid after the writes.';
    });
    return live().status === 'ok';
  }

  #startLive() {
    const dev = this.device;
    if (!(dev instanceof ForgeFxDevice)) return;
    this.#unsubEvents = dev.link.events((e) => {
      if (e.type === 'changed' && !this.busy && this.device === dev) void this.refresh(true);
    });
    // the unit does not push front-panel preset changes, so poll the preset number
    this.#poll = setInterval(async () => {
      if (this.busy || this.device !== dev) return;
      try {
        const p = await dev.preset();
        if (p.number !== this.preset?.number || p.name !== this.preset?.name) {
          if (this.unlockedPreset !== null && p.number !== this.unlockedPreset) this.unlockedPreset = null;
          await this.refresh(true);
        }
      } catch {
        /* transient */
      }
    }, 4000);
  }

  #stopLive() {
    this.#unsubEvents?.();
    this.#unsubEvents = null;
    if (this.#poll) clearInterval(this.#poll);
    this.#poll = null;
  }

  async #run(label: string, fn: () => Promise<void>) {
    this.busy = label;
    this.error = null;
    try {
      await fn();
    } catch (e) {
      this.error = (e as Error).message;
    } finally {
      this.busy = null;
    }
  }
}
