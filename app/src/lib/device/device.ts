// Where a grid comes from and where edits go: the live unit through ForgeFX, or an in-memory mock.
import type { BlockInfo, Grid, WriteOp } from '../model/types';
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
}

export const bundledCatalog = catalogJson as BlockInfo[];

export class MockDevice implements Device {
  readonly kind = 'mock';
  #grid: Grid;
  constructor(readonly label: string, grid: Grid, readonly writeDelayMs = 40) {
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
    const nameOf = (id: number) => (id >= 1024 ? 'Shunt' : (bundledCatalog.find((b) => b.effectId === id)?.name ?? `#${id}`));
    this.#grid = applyOps(this.#grid, [op], nameOf);
  }
}

export class DeviceError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

/** ForgeFX over the dev-server proxy (`/api` → localhost:5056). */
export class ForgeFxDevice implements Device {
  readonly kind = 'live';
  label = 'ForgeFX';
  #catalog: BlockInfo[] | null = null;
  constructor(readonly base = '/api') {}

  async #json<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(this.base + path, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
    const text = await res.text();
    let data: unknown = text;
    try {
      data = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    if (!res.ok) {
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
}
