// Offline presets for the mock device: real decoded dumps, a snapshot, and synthetic rigs.
import type { Chain, Grid } from './model/types';
import { compileGrid } from './model/compile';
import { bundledCatalog } from './device/device';
import giftOfTone from './data/fixtures/fm9-gift-of-tone.json';
import killingD from './data/fixtures/axe3-killing-d.json';
import fm3Preset5 from './data/fixtures/fm3-preset-5.json';
import liveSnapshot from './data/fixtures/fm9-live-snapshot.json';

function synth(name: string, ids: number[], edges: [number, number][]): Grid {
  const chain: Chain = {
    blocks: ids.map((id) => {
      const b = bundledCatalog.find((x) => x.effectId === id)!;
      return { id, name: b.name, family: b.family };
    }),
    edges: edges.map(([from, to]) => ({ from, to }))
  };
  const res = compileGrid(chain, { rows: 6, cols: 14, model: 'fm9', name });
  if (!res.ok) throw new Error(`${name}: ${res.error}`);
  return res.grid;
}

/** Like synth, but every block goes in the cell given: [id, row, col], 0-indexed. */
function placed(name: string, cells: [number, number, number][], edges: [number, number][]): Grid {
  const chain: Chain = {
    blocks: cells.map(([id, row, col]) => {
      const b = bundledCatalog.find((x) => x.effectId === id)!;
      return { id, name: b.name, family: b.family, pos: { row, col } };
    }),
    edges: edges.map(([from, to]) => ({ from, to }))
  };
  const res = compileGrid(chain, { rows: 6, cols: 14, model: 'fm9', name });
  if (!res.ok) throw new Error(`${name}: ${res.error}`);
  return res.grid;
}

const IN = 37, OUT = 42, WAH = 94, COMP = 46, DRV = 118, AMP1 = 58, AMP2 = 59, CAB1 = 62, CAB2 = 63, CHO = 78, DLY = 70, REV = 66, PEQ = 54;

export interface MockPreset {
  id: string;
  label: string;
  grid: () => Grid;
}

// Each preset backed by a dump sits behind a build-time flag (vite.config.ts), so a build that leaves
// it out (VITE_PRESETS) does not bundle the dump at all.
const ALL_PRESETS: MockPreset[] = [
  ...(__WITH_GIFT__ ? [{ id: 'gift', label: 'FM9 · Gift of Tone (decoded dump)', grid: () => giftOfTone as Grid }] : []),
  ...(__WITH_KILLING__ ? [{ id: 'killing', label: 'Axe-Fx III · Killing (D): two lines, Input→Send and Return→Output (decoded dump)', grid: () => killingD as Grid }] : []),
  {
    id: 'twin',
    label: 'FM9 · Twin amps + wet/dry (synthetic)',
    grid: () =>
      synth('Twin Rig', [IN, WAH, COMP, DRV, AMP1, AMP2, CAB1, CAB2, CHO, DLY, REV, PEQ, OUT], [
        [IN, WAH], [WAH, COMP], [COMP, DRV], [DRV, AMP1], [DRV, AMP2], [AMP1, CAB1], [AMP2, CAB2], [CAB1, CHO], [CAB2, CHO],
        [CHO, DLY], [CHO, REV], [CHO, PEQ], [DLY, PEQ], [REV, PEQ], [PEQ, OUT]
      ])
  },
  {
    id: 'slots',
    label: 'FM9 · Shunts: wide and stacked (synthetic)',
    grid: () =>
      // a wide shunt (r3 c3–4, before Drive), and two on neighbouring rows (r2 and r3, c7–8, before
      // the Cabs) that the view stacks into one tile
      placed('Slots', [[IN, 2, 0], [COMP, 2, 1], [DRV, 2, 4], [AMP1, 1, 5], [AMP2, 2, 5], [CAB1, 1, 8], [CAB2, 2, 8], [PEQ, 2, 9], [OUT, 2, 10]], [
        [IN, COMP], [COMP, DRV], [DRV, AMP1], [DRV, AMP2], [AMP1, CAB1], [AMP2, CAB2], [CAB1, PEQ], [CAB2, PEQ], [PEQ, OUT]
      ])
  },
  ...(__WITH_SNAPSHOT__ ? [{ id: 'snapshot', label: 'FM9 · Probe snapshot (preset 402)', grid: () => liveSnapshot as Grid }] : []),
  ...(__WITH_FM3__ ? [{ id: 'fm3', label: 'FM3 · Preset 5 (decoded dump)', grid: () => fm3Preset5 as Grid }] : []),
  { id: 'empty', label: 'FM9 · Empty preset', grid: () => ({ model: 'fm9', name: 'Empty', rows: 6, cols: 14, cells: [] }) }
];

/** The offline presets this build offers, in menu order: those VITE_PRESETS names, or all of them. */
export const MOCK_PRESETS: MockPreset[] = __PRESETS__ ? __PRESETS__.flatMap((id) => ALL_PRESETS.filter((p) => p.id === id)) : ALL_PRESETS;
