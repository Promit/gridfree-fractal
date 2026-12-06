<script lang="ts">
  import { SHUNT_BASE, type BlockInfo, type Grid } from '../model/types';
  import { familyOf } from '../model/chain';
  import { familyColor } from './families';

  interface Props {
    grid: Grid;
    catalog: BlockInfo[];
    highlight?: number | null;
    /** The selected block, outlined. */
    selected?: number | null;
    /** Turned with the chain view: grid rows run left to right and columns top to bottom. */
    vertical?: boolean;
  }
  let { grid, catalog, highlight = $bindable(null), selected = null, vertical = false }: Props = $props();

  const W = 18;
  const H = 18;
  const GAP = 4;
  const L = 18; // room for row numbers
  const T = 14;
  // top-left of the cell at grid row r, column c
  const X = (r: number, c: number) => L + (vertical ? r : c) * (W + GAP);
  const Y = (r: number, c: number) => T + (vertical ? c : r) * (H + GAP);
  const width = $derived(L + (vertical ? grid.rows : grid.cols) * (W + GAP));
  const height = $derived(T + (vertical ? grid.cols : grid.rows) * (H + GAP));
  /** A cable from the cell at (r1, c1) into the one at (r2, c2): out of one side, into the opposite one. */
  const cable = (r1: number, c1: number, r2: number, c2: number) =>
    vertical
      ? { x1: X(r1, c1) + W / 2, y1: Y(r1, c1) + H, x2: X(r2, c2) + W / 2, y2: Y(r2, c2) }
      : { x1: X(r1, c1) + W, y1: Y(r1, c1) + H / 2, x2: X(r2, c2), y2: Y(r2, c2) + H / 2 };

  const abbrev = (name: string) => {
    const label = name.replace(/\s*\d+$/, '');
    const n = name.match(/\d+$/)?.[0] ?? '';
    return (label.replace(/[^A-Za-z]/g, '').slice(0, 2) + n).slice(0, 3);
  };
</script>

<svg {width} {height} class="mini">
  <!-- column numbers along the top (turned: down the left), row numbers down the left (turned: along the top) -->
  {#each Array.from({ length: grid.cols }, (_, c) => c) as c}
    <text x={vertical ? 8 : X(0, c) + W / 2} y={vertical ? Y(0, c) + H / 2 + 3 : 9} class="num">{c + 1}</text>
  {/each}
  {#each Array.from({ length: grid.rows }, (_, r) => r) as r}
    <text x={vertical ? X(r, 0) + W / 2 : 8} y={vertical ? 9 : Y(r, 0) + H / 2 + 3} class="num">{r + 1}</text>
    {#each Array.from({ length: grid.cols }, (_, c) => c) as c}
      <rect x={X(r, c)} y={Y(r, c)} width={W} height={H} rx="3" class="slot" />
    {/each}
  {/each}
  {#each grid.cells as cell}
    {#each cell.fromRows as fr}
      <line {...cable(fr, cell.col - 1, cell.row, cell.col)} class="cable" />
    {/each}
  {/each}
  {#each grid.cells as cell (`${cell.row},${cell.col}`)}
    {#if cell.isShunt}
      {@const x = X(cell.row, cell.col)}
      {@const y = Y(cell.row, cell.col)}
      <!-- the tip belongs to the shunt: a <title> straight under the svg would be the whole grid's -->
      <g>
        <line x1={vertical ? x + W / 2 : x} y1={vertical ? y : y + H / 2} x2={vertical ? x + W / 2 : x + W} y2={vertical ? y + H : y + H / 2} class="shunt" />
        <title>Shunt {cell.effectId - SHUNT_BASE} · r{cell.row + 1}c{cell.col + 1}</title>
      </g>
    {:else}
      {@const fam = familyOf(cell.effectId, cell.name, catalog)}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <g onmouseenter={() => (highlight = cell.effectId)} onmouseleave={() => (highlight = null)}>
        <rect x={X(cell.row, cell.col)} y={Y(cell.row, cell.col)} width={W} height={H} rx="3" fill={familyColor(fam)} class="cell" class:hot={highlight === cell.effectId} class:selected={selected === cell.effectId} />
        <text x={X(cell.row, cell.col) + W / 2} y={Y(cell.row, cell.col) + H / 2 + 3} class="lbl">{abbrev(cell.name)}</text>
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
