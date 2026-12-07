// Editor state: the current device, its grid, the derived chain + layout, and edit application.
//
// Edits go into a write queue rather than holding up the app. Each one is compiled against the grid on
// screen, which already shows every edit queued before it, and appears there at once. The queue works
// through them one at a time, each behind the last one's read-back: check the preset, write, read the grid
// back and compare it with the plan. The app steps in only when that goes wrong (a write fails, the
// read-back differs, the preset changed, or editing was locked): the edits queued behind it were planned
// from a grid the unit doesn't have, so they are dropped unwritten, and the app shows what the unit holds.
// A large edit (a big move the user confirmed, clearing the grid, or the undo of either) holds up the app
// instead, from the moment it is queued until it has been written and checked.
import type { BlockInfo, Grid, WriteOp } from './model/types';
import { blockName, gridToChain } from './model/chain';
import { computeLayout } from './model/layout';
import { compileOn, type Strategy } from './model/compile';
import { diffGrids, gridSignature } from './model/diff';
import type { ChainEdit } from './model/ops';
import { ForgeFxDevice, type Device, type PresetRef } from './device/device';

export interface LogEntry {
  id: number;
  at: Date;
  label: string;
  ops: WriteOp[];
  done: number;
  /** `queued`: waiting behind other writes. `checking`: written, being read back. `dropped`: never
   *  written, because a write before it went wrong or editing was locked. */
  status: 'queued' | 'running' | 'checking' | 'ok' | 'mismatch' | 'error' | 'dropped' | 'noop';
  note?: string;
  strategy?: string;
  moved: string[];
}

let logSeq = 0;

/** Work under way: what it is and how far it has got. `total` 0 when there is nothing to count (a revert
 *  is one reload). */
export interface Progress {
  label: string;
  done: number;
  total: number;
  /** "Writing", "Checking", …: the step it is on. */
  step: string;
}

interface UndoEntry {
  label: string;
  grid: Grid;
  /** Undoing it holds up the app, as the edit did. */
  hold?: boolean;
}

/** An edit in the write queue. */
interface Job {
  /** Its line in the Writes panel. */
  id: number;
  label: string;
  target: Grid;
  /** The undo stack once this edit has landed. */
  undo: UndoEntry[];
  /** A large edit: the app takes no input until it has landed. */
  hold: boolean;
  settle: (landed: boolean) => void;
}

const LOCKED = 'Editing is locked. Unlock it for this preset first.';

export class Editor {
  device = $state<Device | null>(null);
  /** The grid on screen: what the unit will hold once every queued edit has landed. */
  grid = $state<Grid | null>(null);
  catalog = $state<BlockInfo[]>([]);
  preset = $state<PresetRef | null>(null);
  /** Work that holds up the app (loading, reading the grid, reverting), or null. Writes don't. */
  busy = $state<string | null>(null);
  /** A revert or a large edit in progress: the app shows a progress bar and takes no input until it is done. */
  progress = $state<Progress | null>(null);
  /** The edit being written in the background, or null when the write queue is idle. */
  writing = $state<Progress | null>(null);
  /** Edits in the write queue, the one being written included. */
  queued = $state(0);
  error = $state<string | null>(null);
  log = $state<LogEntry[]>([]);
  /** Live writes are allowed only for the preset number the user unlocked. */
  unlockedPreset = $state<number | null>(null);
  undoStack = $state<UndoEntry[]>([]);

  chain = $derived(this.grid ? gridToChain(this.grid, this.catalog) : null);
  /** Where each block and wire goes on screen. */
  layout = $derived(this.chain ? computeLayout(this.chain) : null);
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

  // The write queue. `#confirmed` is the grid as last read from the unit, and `#landedUndo` the undo stack
  // as of the last edit that landed: what the app goes back to when the queue stops.
  #jobs: Job[] = [];
  #current: Job | null = null;
  #draining: Promise<void> | null = null;
  #confirmed: Grid | null = null;
  #landedUndo: UndoEntry[] = [];

  #unsubEvents: (() => void) | null = null;
  #poll: ReturnType<typeof setInterval> | null = null;

  async open(device: Device) {
    this.#stopLive();
    // writes queued for the device open now are dropped, and the one being written is let finish, so the
    // unit is never left half way through an edit
    this.#drop('Not written: another preset or unit was opened.');
    await this.settled();
    // a Browser Direct link holds the unit's USB port: let it go, so ForgeFX or the official editor can have it
    const prev = this.device;
    if (prev instanceof ForgeFxDevice && prev !== device) void prev.link.close?.().catch(() => {});
    this.device = device;
    this.#setGrid(null);
    this.preset = null;
    this.error = null;
    this.unlockedPreset = null;
    this.#confirmed = null;
    this.undoStack = this.#landedUndo = [];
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

  /** Read the preset and its grid from the device. Not while edits are queued: the grid on screen is
   *  ahead of the unit's then, and the queue reads the grid back itself. */
  async refresh(inner = false) {
    const dev = this.device;
    if (!dev || (!inner && this.queued)) return;
    const work = async () => {
      const [preset, grid] = [await dev.preset(), await dev.readGrid()];
      if (this.device !== dev) return;
      if (this.preset && preset.number !== this.preset.number) this.selected = null;
      this.preset = preset;
      this.#confirmed = grid;
      this.#setGrid(grid);
    };
    if (inner) await work();
    else await this.#run('Reading grid…', work);
  }

  /** Allow or stop edits to the preset loaded now. Locking drops the edits still waiting to be written;
   *  the one being written finishes, so the unit is never left half way through an edit. */
  unlock(on: boolean) {
    this.unlockedPreset = on ? (this.preset?.number ?? null) : null;
    if (!on) this.#drop('Not written: editing was locked.');
  }

  /** Compile an edit onto the grid and queue its writes, with undo. Resolves true once it has landed
   *  on the unit and read back as planned; it shows on screen at once. */
  async apply(edit: ChainEdit): Promise<boolean> {
    const before = this.grid;
    if (!before) return false;
    const compiled = compileOn(before, edit.chain, { hints: edit.hints });
    if (!compiled.ok) {
      this.error = `${edit.label}: ${compiled.error}`;
      return false;
    }
    return this.applyGrid(edit.label, compiled.grid, compiled.moved, compiled.strategy);
  }

  /** Queue a grid worked out already (an edit compiled to see what it moves, a drop, clearing the grid),
   *  with undo like any edit. It shows on screen at once (before this returns its promise), and the
   *  promise resolves true once it has landed. With `hold` (a large edit) the app takes no input until
   *  then, and the same goes for its undo. */
  applyGrid(label: string, target: Grid, moved: number[], strategy?: Strategy, hold = false): Promise<boolean> {
    const before = this.grid;
    if (!before) return Promise.resolve(false);
    const chain = this.chain;
    const name = (id: number) => (chain ? blockName(chain, id) : `#${id}`);
    const undo = [...this.undoStack, { label, grid: before, hold }].slice(-30);
    return this.#enqueue(label, target, { strategy, moved: moved.map(name) }, undo, hold);
  }

  /** Take every block, shunt and cable off the grid. Undo puts them back, block settings and all. */
  async clear(): Promise<boolean> {
    const grid = this.grid;
    if (!grid?.cells.length) return false;
    const n = grid.cells.filter((c) => !c.isShunt).length;
    return this.applyGrid(`Clear the grid (${n} block${n === 1 ? '' : 's'})`, { ...grid, cells: [] }, [], undefined, true);
  }

  /** Write the grid back to how it was before the last edit, queued like any edit. */
  async undo() {
    const last = this.undoStack.at(-1);
    if (!last || this.busy) return;
    await this.#enqueue(`Undo: ${last.label}`, last.grid, { moved: [] }, this.undoStack.slice(0, -1), last.hold);
  }

  /**
   * Reload the preset as it is stored on the unit, dropping every unsaved change to it: grid and block
   * settings, whether made here, on the unit or in another editor. The undo history goes with them.
   * Only for the preset loaded and unlocked now; it is never used to load another. Edits still waiting
   * to be written are dropped; one being written finishes first.
   */
  async revert(): Promise<boolean> {
    const dev = this.device;
    if (!dev || !this.grid || this.busy) return false;
    if (!this.canEdit) {
      this.error = LOCKED;
      return false;
    }
    this.#drop('Not written: the preset was reverted.');
    const entry: LogEntry = { id: ++logSeq, at: new Date(), label: 'Revert to the stored preset', ops: [], done: 0, status: 'running', moved: [] };
    this.log = [entry, ...this.log].slice(0, 50);
    const live = () => this.#entry(entry.id);
    await this.#run('Reverting…', async () => {
      this.progress = { label: 'Reverting to the stored preset', done: 0, total: 0, step: 'Finishing the write under way' };
      await this.settled();
      this.progress = { ...this.progress, step: 'Reloading the preset' };
      try {
        const number = await this.#samePreset(dev, live);
        await dev.revert(number);
        this.progress = { ...this.progress, step: 'Reading the grid back' };
      } catch (e) {
        if (live().status === 'running') live().status = 'error';
        live().note ??= (e as Error).message;
        throw e;
      } finally {
        await this.refresh(true);
      }
      this.undoStack = this.#landedUndo = [];
      live().status = 'ok';
      live().note = 'Reloaded as stored on the unit. Undo history cleared.';
    });
    return live().status === 'ok';
  }

  /** Resolves once the write queue is idle: every queued edit landed, failed or was dropped. */
  async settled(): Promise<void> {
    while (this.#draining) await this.#draining;
  }

  /** The Writes panel's line `id`, through the state proxy, so changes to it show. */
  #entry(id: number): LogEntry {
    return this.log.find((l) => l.id === id)!;
  }

  /** Live: the preset loaded now is still the one unlocked (else lock, and refuse). Its number. */
  async #samePreset(dev: Device, live: () => LogEntry): Promise<number | null> {
    if (dev.kind !== 'live') return this.preset?.number ?? null;
    const p = await dev.preset();
    if (p.number !== this.unlockedPreset) {
      this.unlockedPreset = null;
      live().status = 'error';
      live().note = 'Nothing written: the preset changed.';
      throw new Error(`Preset changed to ${p.number} (${p.name}); edits were locked and nothing was written.`);
    }
    return p.number;
  }

  /** Show `target` now, and queue the writes that take the unit there. `undo` is the undo stack once
   *  they have landed. `hold`: the app takes no input until they have, edits queued before included. */
  #enqueue(label: string, target: Grid, meta: { strategy?: string; moved: string[] }, undo: UndoEntry[], hold = false): Promise<boolean> {
    const before = this.grid;
    if (!this.device || !before) return Promise.resolve(false);
    if (!this.canEdit) {
      this.error = LOCKED;
      return Promise.resolve(false);
    }
    // what it will write, if everything before it lands as planned; worked out again when its turn comes
    const ops = diffGrids(before, target);
    const entry: LogEntry = { id: ++logSeq, at: new Date(), label, ops, done: 0, status: ops.length ? 'queued' : 'noop', ...meta };
    this.log = [entry, ...this.log].slice(0, 50);
    if (!ops.length) return Promise.resolve(false);
    this.#setGrid(target);
    this.undoStack = undo;
    if (hold) this.progress = { label, done: 0, total: ops.length, step: this.queued ? 'Waiting for the edits before it' : 'Checking the preset' };
    const done = new Promise<boolean>((resolve) =>
      this.#jobs.push({
        id: entry.id,
        label,
        target,
        undo,
        hold,
        settle: (landed) => {
          if (hold) this.progress = null;
          resolve(landed);
        }
      })
    );
    this.#count();
    this.#draining ??= this.#drain();
    return done;
  }

  #count() {
    this.queued = this.#jobs.length + (this.#current ? 1 : 0);
  }

  async #drain() {
    try {
      for (let job = this.#jobs.shift(); job; job = this.#jobs.shift()) {
        this.#current = job;
        this.#count();
        job.settle(await this.#write(job));
        this.#current = null;
        this.#count();
      }
    } finally {
      this.#current = null;
      this.#count();
      this.writing = null;
      this.#draining = null;
    }
  }

  /** Bring the unit's grid to one queued edit's target: check the preset, diff, write, read back,
   *  verify. True when it all landed; otherwise the queue stops (see #stop). */
  async #write(job: Job): Promise<boolean> {
    const dev = this.device;
    const live = () => this.#entry(job.id);
    if (!dev || !this.#confirmed) return false;
    if (!this.canEdit) {
      live().status = 'dropped';
      live().note = 'Not written: editing was locked.';
      this.#stop(null);
      return false;
    }
    const { label } = job;
    // the header shows it, and a large edit's progress bar too
    const show = (p: Progress) => {
      this.writing = p;
      if (job.hold) this.progress = p;
    };
    show({ label, done: 0, total: live().ops.length, step: 'Checking the preset' });
    let wrote = false;
    try {
      await this.#samePreset(dev, live);
      const ops = diffGrids(this.#confirmed, job.target);
      Object.assign(live(), { ops, status: 'running' });
      for (const op of ops) {
        show({ label, done: live().done, total: ops.length, step: 'Writing' });
        wrote = true;
        await dev.write(op);
        live().done++;
      }
      live().status = 'checking';
      show({ label, done: ops.length, total: ops.length, step: 'Reading the grid back' });
      const back = await dev.readGrid();
      if (this.device !== dev) return false;
      this.#confirmed = back;
      if (gridSignature(back) !== gridSignature(job.target)) {
        live().status = 'mismatch';
        live().note = 'The device grid differs from the planned grid after the writes.';
        this.#stop(`${label}: the unit's grid isn't what was planned after the writes. It now shows what the unit holds.`);
        return false;
      }
      live().status = 'ok';
      this.#landedUndo = job.undo;
      // the last in the queue: the screen takes on the grid read back, and an undo stack without any
      // edits dropped on the way (locking drops them, and lets this one finish)
      if (!this.#jobs.length) {
        this.undoStack = this.#landedUndo;
        this.#setGrid(back);
      }
      return true;
    } catch (e) {
      if (live().status !== 'error') {
        live().status = 'error';
        live().note = (e as Error).message;
      }
      // a failed write may have changed the grid; a refused check has written nothing
      if (wrote && this.device === dev) {
        try {
          this.#confirmed = await dev.readGrid();
        } catch {
          /* keep the last grid read; the error below says what went wrong */
        }
      }
      if (this.device === dev) {
        // a preset changed under the editor: show that preset as the unit holds it
        if (!this.canEdit && dev.kind === 'live') await this.refresh(true).catch(() => {});
        this.#stop(`${label}: ${(e as Error).message}`);
      }
      return false;
    }
  }

  /** Stop the queue after a failure: drop the edits waiting in it (planned from a grid the unit doesn't
   *  have), and show the grid and undo stack as the unit has them. `message` null: no error to show. */
  #stop(message: string | null) {
    const n = this.#drop('Not written: an edit before it went wrong.');
    this.undoStack = this.#landedUndo;
    this.#setGrid(this.#confirmed);
    if (message) this.error = n ? `${message} ${n} edit${n === 1 ? '' : 's'} queued after it ${n === 1 ? 'was' : 'were'} dropped and not written.` : message;
  }

  /** Drop the edits waiting in the queue, unwritten, with `note` in the Writes panel. How many there were. */
  #drop(note: string): number {
    const dropped = this.#jobs.splice(0);
    for (const job of dropped) {
      Object.assign(this.#entry(job.id), { status: 'dropped', note });
      job.settle(false);
    }
    this.#count();
    // nothing being written either: the screen goes back to the unit's grid straight away
    if (dropped.length && !this.#current) {
      this.undoStack = this.#landedUndo;
      this.#setGrid(this.#confirmed);
    }
    return dropped.length;
  }

  #startLive() {
    const dev = this.device;
    if (!(dev instanceof ForgeFxDevice)) return;
    const idle = () => !this.busy && !this.queued && this.device === dev;
    this.#unsubEvents = dev.link.events((e) => {
      if (e.type === 'changed' && idle()) void this.refresh(true);
    });
    // the unit does not push front-panel preset changes, so poll the preset number
    this.#poll = setInterval(async () => {
      if (!idle()) return;
      try {
        const p = await dev.preset();
        if (!idle()) return; // an edit was queued while asking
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
      this.progress = null;
    }
  }
}
