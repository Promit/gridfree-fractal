<script lang="ts">
  import type { BlockInfo, Grid } from '../model/types';
  import { familyOf } from '../model/chain';
  import { familyColor } from './families';

  interface Props {
    grid: Grid;
    catalog: BlockInfo[];
    highlight?: number | null;
    /** The selected block, outlined. */
    selected?: number | null;
  }
  let { grid, catalog, highlight = $bindable(null), selected = null }: Props = $props();

  const W = 18;
  const H = 18;
  const GAP = 4;
  const L = 18; // room for row numbers
  const T = 14;
  const cx = (c: number) => L + c * (W + GAP);
  const cy = (r: number) => T + r * (H + GAP);
  const width = $derived(L + grid.cols * (W + GAP));
  const height = $derived(T + grid.rows * (H + GAP));

  const abbrev = (name: string) => {
    const label = name.replace(/\s*\d+$/, '');
    const n = name.match(/\d+$/)?.[0] ?? '';
    return (label.replace(/[^A-Za-z]/g, '').slice(0, 2) + n).slice(0, 3);
  };
</script>

<svg {width} {height} class="mini">
  {#each Array.from({ length: grid.cols }, (_, c) => c) as c}
    <text x={cx(c) + W / 2} y={9} class="num">{c + 1}</text>
  {/each}
  {#each Array.from({ length: grid.rows }, (_, r) => r) as r}
    <text x={8} y={cy(r) + H / 2 + 3} class="num">{r + 1}</text>
    {#each Array.from({ length: grid.cols }, (_, c) => c) as c}
      <rect x={cx(c)} y={cy(r)} width={W} height={H} rx="3" class="slot" />
    {/each}
  {/each}
  {#each grid.cells as cell}
    {#each cell.fromRows as fr}
      <line x1={cx(cell.col - 1) + W} y1={cy(fr) + H / 2} x2={cx(cell.col)} y2={cy(cell.row) + H / 2} class="cable" />
    {/each}
  {/each}
  {#each grid.cells as cell (`${cell.row},${cell.col}`)}
    {#if cell.isShunt}
      <line x1={cx(cell.col)} y1={cy(cell.row) + H / 2} x2={cx(cell.col) + W} y2={cy(cell.row) + H / 2} class="shunt" />
      <title>Shunt {cell.effectId - 1024} · r{cell.row + 1}c{cell.col + 1}</title>
    {:else}
      {@const fam = familyOf(cell.effectId, cell.name, catalog)}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <g onmouseenter={() => (highlight = cell.effectId)} onmouseleave={() => (highlight = null)}>
        <rect x={cx(cell.col)} y={cy(cell.row)} width={W} height={H} rx="3" fill={familyColor(fam)} class="cell" class:hot={highlight === cell.effectId} class:selected={selected === cell.effectId} />
        <text x={cx(cell.col) + W / 2} y={cy(cell.row) + H / 2 + 3} class="lbl">{abbrev(cell.name)}</text>
        <title>{cell.name} · r{cell.row + 1}c{cell.col + 1}</title>
      </g>
    {/if}
  {/each}
</svg>

<style>
  .mini {
    display: block;
  }
  .num {
    font-size: 8px;
    fill: var(--muted);
    text-anchor: middle;
  }
  .slot {
    fill: none;
    stroke: var(--tile-border);
    stroke-dasharray: 2 2;
  }
  .cable {
    stroke: var(--wire-lit);
    stroke-width: 1.4;
  }
  .shunt {
    stroke: var(--wire-lit);
    stroke-width: 1.4;
  }
  .cell {
    opacity: 0.85;
  }
  .cell.hot {
    opacity: 1;
    stroke: #fff;
    stroke-width: 1.5;
  }
  .cell.selected {
    opacity: 1;
    stroke: var(--accent);
    stroke-width: 2.5;
  }
  .lbl {
    font-size: 7.5px;
    font-weight: 700;
    fill: #111;
    text-anchor: middle;
    pointer-events: none;
  }
</style>
