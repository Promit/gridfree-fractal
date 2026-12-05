// Builds src/lib/data fixtures:
//  - decodes real preset dumps (ForgeFX's test dumps, and our own in scripts/dumps) into /preset/grid-shaped JSON
//  - snapshots the block catalog (and the live edit-buffer grid) from a running ForgeFX, when one answers
// Read-only: it never writes to a device.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const vendor = join(here, '..', '..', 'vendor');
const out = join(here, '..', 'src', 'lib', 'data');
const g3 = await import(pathToFileURL(join(vendor, 'forgefx-midi', 'dist', 'devices', 'gen3', 'index.js')).href);

const DUMPS = [
  { file: 'fm9-devs-gift-of-tone.syx', model: 0x12, id: 'fm9-gift-of-tone', rows: 6, cols: 14, modelName: 'fm9' },
  { file: 'fm3-preset-5.syx', model: 0x11, id: 'fm3-preset-5', rows: 4, cols: 12, modelName: 'fm3' },
  // two separate lines (Input 1 … Send 1, Return 1 … Output 1), as for the four-cable method
  { file: 'axe3-killing-d.syx', dir: join(here, 'dumps'), model: 0x10, id: 'axe3-killing-d', rows: 6, cols: 14, modelName: 'axe3' }
];
for (const d of DUMPS) {
  const bytes = new Uint8Array(readFileSync(join(d.dir ?? join(vendor, 'ForgeFX', 'server', 'test', 'fixtures', 'preset-convert'), d.file)));
  const parsed = g3.parsePresetDump(bytes, 0, d.model);
  const raw = g3.decodeRawPatch(parsed.chunkPayloads);
  const body = g3.decodeGen3Body(raw.body, d.model);
  let name = '';
  for (let i = 0x08; i < 0x28 && raw.rawPatch[i]; i++) name += String.fromCharCode(raw.rawPatch[i]);
  const grid = {
    model: d.modelName, name: name.trim(), rows: d.rows, cols: d.cols,
    cells: body.grid.map((c) => ({ row: c.row, col: c.col, effectId: c.effect_id, name: c.name, isShunt: !!c.is_shunt, routeFlag: c.route_flag, fromRows: c.from_rows ?? [] }))
  };
  writeFileSync(join(out, 'fixtures', `${d.id}.json`), JSON.stringify(grid, null, 1));
  console.log('wrote', d.id, grid.cells.length, 'cells');
}

const API = process.env.FORGEFX ?? 'http://127.0.0.1:5056';
try {
  const blocks = await (await fetch(`${API}/blocks`)).json();
  const catalog = blocks
    .map((b) => ({ effectId: b.page, name: b.name, label: b.label, family: b.family, group: b.group, instance: b.instance }));
  writeFileSync(join(out, 'fm9-blocks.json'), JSON.stringify(catalog, null, 1));
  console.log('wrote catalog', catalog.length, 'blocks');
  const grid = await (await fetch(`${API}/preset/grid`)).json();
  if (grid.cells) {
    writeFileSync(join(out, 'fixtures', 'fm9-live-snapshot.json'), JSON.stringify({ ...grid, name: `${grid.name} (snapshot)` }, null, 1));
    console.log('wrote live snapshot', grid.cells.length, 'cells');
  }
} catch (e) {
  console.log('ForgeFX not reachable, skipped catalog/live snapshot:', e.message);
}
