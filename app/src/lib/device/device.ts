// Where a grid comes from and where edits go: the live unit through ForgeFX, or an in-memory mock.
import type { BlockInfo, Grid, WriteOp } from '../model/types';
import { SHUNT_BASE } from '../model/types';
import { applyOps } from '../model/diff';
import catalogJson from '../data/fm9-blocks.json';

export interface PresetRef {
  number: number | null;
  name: string;
}

export interface Device {
  readonly kind: 'live' | 'mock';
  readonly label: string;
  catalog(): Promise<BlockInfo[]>;
  preset(): Promise<PresetRef>;
  readGrid(): Promise<Grid>;
  /** Send one write. The caller sequences them and re-reads the grid afterwards. */
  write(op: WriteOp): Promise<void>;
  /** Reload preset `number`, the one loaded now, as it is stored, dropping every unsaved change to it.
   *  The caller checks first that it is the loaded preset: this never loads another one. */
  revert(number: number | null): Promise<void>;
}

export const bundledCatalog = catalogJson as BlockInfo[];

export class MockDevice implements Device {
  readonly kind = 'mock';
  #grid: Grid;
  /** The preset as stored: what it was opened with. */
  readonly #stored: Grid;
  constructor(readonly label: string, grid: Grid, readonly writeDelayMs = 40) {
    this.#stored = structuredClone(grid);
    this.#grid = structuredClone(grid);
  }
  async catalog() {
    return bundledCatalog;
  }
  async preset() {
    return { number: null, name: this.#grid.name };
  }
  async readGrid() {
    return structuredClone(this.#grid);
  }
  async write(op: WriteOp) {
    await new Promise((r) => setTimeout(r, this.writeDelayMs));
    const nameOf = (id: number) => (id >= SHUNT_BASE ? 'Shunt' : (bundledCatalog.find((b) => b.effectId === id)?.name ?? `#${id}`));
    this.#grid = applyOps(this.#grid, [op], nameOf);
  }
  async revert() {
    await new Promise((r) => setTimeout(r, this.writeDelayMs * 4));
    this.#grid = structuredClone(this.#stored);
  }
}

export class DeviceError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

/** A device event from ForgeFX (only `type` is read here: 'changed' means the edit buffer changed). */
export interface DeviceEvent {
  type: string;
}

/** How ForgeFX's API is reached: over HTTP to a ForgeFX server, or in the page (Browser Direct). */
export interface ForgeFxLink {
  call(method: string, path: string, body?: string): Promise<{ status: number; text: string }>;
  /** Device events; returns an unsubscribe function. */
  events(onEvent: (e: DeviceEvent) => void): () => void;
  close?(): Promise<void>;
}

/** A ForgeFX server over HTTP (in development, the dev-server proxy: `/api` → localhost:5056). */
export function httpLink(base = '/api'): ForgeFxLink {
  return {
    async call(method, path, body) {
      const res = await fetch(base + path, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body });
      return { status: res.status, text: await res.text() };
    },
    events(onEvent) {
      let es: EventSource | null = null;
      try {
        es = new EventSource(`${base}/events`);
        es.onmessage = (m) => {
          try {
            onEvent(JSON.parse(m.data));
          } catch {
            /* heartbeat or non-JSON */
          }
        };
      } catch {
        /* no SSE: the editor's preset polling still keeps it honest */
      }
      return () => es?.close();
    }
  };
}

/** The unit through ForgeFX's API, however that is reached. */
export class ForgeFxDevice implements Device {
  readonly kind = 'live';
  label = 'ForgeFX';
  #catalog: BlockInfo[] | null = null;
  constructor(readonly link: ForgeFxLink = httpLink()) {}

  async #json<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.link.call(method, path, body ? JSON.stringify(body) : undefined);
    const text = res.text;
    let data: unknown = text;
    try {
      data = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    if (res.status < 200 || res.status >= 300) {
      const msg = (data as { message?: string; error?: string })?.message ?? (data as { error?: string })?.error ?? text;
      throw new DeviceError(`${method} ${path}: ${res.status} ${msg}`, res.status);
    }
    if (data && typeof data === 'object' && (data as { ok?: boolean }).ok === false) {
      throw new DeviceError(`${method} ${path}: ${(data as { error?: string }).error ?? 'device refused the write'}`);
    }
    return data as T;
  }

  async detect(): Promise<{ connected: boolean; name: string; rows?: number; cols?: number }> {
    const d = await this.#json<{ connected: boolean; name: string; capabilities?: { grid?: { rows: number; cols: number } } }>('GET', '/device/detect');
    this.label = d.connected ? d.name : 'No device';
    return { connected: d.connected, name: d.name, rows: d.capabilities?.grid?.rows, cols: d.capabilities?.grid?.cols };
  }
  async catalog() {
    if (!this.#catalog) {
      const raw = await this.#json<{ page: number; name: string; label: string; family: string; group: string; instance: number }[]>('GET', '/blocks');
      this.#catalog = raw.map((b) => ({ effectId: b.page, name: b.name, label: b.label, family: b.family, group: b.group, instance: b.instance }));
    }
    return this.#catalog;
  }
  async preset() {
    const p = await this.#json<{ number: number; name: string }>('GET', '/preset');
    return { number: p.number, name: p.name.replace(/\0.*$/, '').trim() };
  }
  async readGrid() {
    return this.#json<Grid>('GET', '/preset/grid');
  }
  async write(op: WriteOp) {
    // the write API is 1-indexed
    if (op.kind === 'clear') await this.#json('PUT', '/preset/grid/cell', { row: op.row + 1, col: op.col + 1, blockId: 0 });
    else if (op.kind === 'place') await this.#json('PUT', '/preset/grid/cell', { row: op.row + 1, col: op.col + 1, blockId: op.blockId });
    else await this.#json('POST', '/preset/grid/cable', { srcRow: op.srcRow + 1, srcCol: op.srcCol + 1, destRow: op.destRow + 1, connect: op.connect });
  }
  async revert(number: number | null) {
    // selecting the preset that is loaded already reloads it from flash (ForgeFX's own reloadPreset does this)
    if (number === null) throw new DeviceError('No preset number to revert to');
    await this.#json('POST', '/preset/select', { number });
  }
}
