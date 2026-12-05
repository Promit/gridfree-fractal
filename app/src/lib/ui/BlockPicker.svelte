<script lang="ts">
  import type { BlockInfo } from '../model/types';
  import { familyColor, FAMILY_ORDER } from './families';

  interface Props {
    catalog: BlockInfo[];
    used: Set<number>;
    at: { x: number; y: number };
    /** Screen box the picker must not cover (the placeholder for the block being added). */
    avoid?: { left: number; top: number; right: number; bottom: number } | null;
    title: string;
    onpick: (b: BlockInfo) => void;
    onclose: () => void;
  }
  let { catalog, used, at, avoid = null, title, onpick, onclose }: Props = $props();

  let query = $state('');
  let input: HTMLInputElement;
  $effect(() => input?.focus());

  /** One entry per family: its first free instance (the device needs a unique instance per block). */
  const families = $derived.by(() => {
    const q = query.trim().toLowerCase();
    const byFam = new Map<string, { label: string; family: string; free: BlockInfo[]; total: number }>();
    for (const b of catalog) {
      const f = byFam.get(b.family) ?? { label: b.label, family: b.family, free: [], total: 0 };
      f.total++;
      if (!used.has(b.effectId)) f.free.push(b);
      byFam.set(b.family, f);
    }
    return [...byFam.values()]
      .filter((f) => !q || f.label.toLowerCase().includes(q) || f.family.includes(q))
      .sort((a, b) => {
        const ia = FAMILY_ORDER.indexOf(a.family);
        const ib = FAMILY_ORDER.indexOf(b.family);
        return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.label.localeCompare(b.label);
      });
  });

  // Beside the placeholder when there is one (right, else left, else below, else above), so the
  // spot the block goes stays in view; otherwise under the pointer. Always inside the window.
  const W = 300;
  const H = 420;
  const M = 8;
  const G = 16;
  const pos = $derived.by(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cx = (x: number) => Math.max(M, Math.min(x, vw - W - M));
    const cy = (y: number) => Math.max(M, Math.min(y, vh - H - M));
    if (avoid) {
      const y = cy((avoid.top + avoid.bottom) / 2 - 120);
      if (avoid.right + G + W + M <= vw) return { left: avoid.right + G, top: y };
      if (avoid.left - G - W >= M) return { left: avoid.left - G - W, top: y };
      const x = cx((avoid.left + avoid.right) / 2 - W / 2);
      if (avoid.bottom + G + H + M <= vh) return { left: x, top: avoid.bottom + G };
      if (avoid.top - G - H >= M) return { left: x, top: avoid.top - G - H };
    }
    return { left: cx(at.x - 150), top: cy(at.y + 14) };
  });

  function key(ev: KeyboardEvent) {
    if (ev.key === 'Escape') {
      ev.preventDefault(); // handled: nothing else should act on this Esc
      onclose();
    }
    if (ev.key === 'Enter') {
      const first = families.find((f) => f.free.length);
      if (first) onpick(first.free[0]);
    }
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="scrim" onclick={onclose}></div>
<div class="picker" style:left="{pos.left}px" style:top="{pos.top}px">
  <div class="head">{title}</div>
  <input bind:this={input} bind:value={query} onkeydown={key} placeholder="Search blocks…" />
  <div class="list">
    {#each families as f (f.family)}
      <button
        class="fam"
        disabled={!f.free.length}
        style:--fam={familyColor(f.family)}
        title={f.free.length ? `Adds ${f.free[0].name} (${f.free.length} of ${f.total} free)` : `All ${f.total} in use`}
        onclick={() => onpick(f.free[0])}
      >
        <span class="dot"></span>
        <span class="name">{f.label}</span>
        <span class="count">{f.free.length ? (f.total > 1 ? `#${f.free[0].instance}` : '') : `all ${f.total} used`}</span>
      </button>
    {/each}
    {#if !families.length}<div class="none">No block matches “{query}”.</div>{/if}
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 10;
  }
  .picker {
    position: fixed;
    z-index: 11;
    width: 300px;
    max-height: 420px;
    display: flex;
    flex-direction: column;
    background: var(--panel);
    border: 1px solid var(--tile-border);
    border-radius: 10px;
    box-shadow: 0 14px 40px rgba(0, 0, 0, 0.55);
    overflow: hidden;
  }
  .head {
    padding: 10px 12px 4px;
    font-size: 12px;
    color: var(--muted);
  }
  input {
    margin: 6px 10px 8px;
    padding: 7px 9px;
    border-radius: 6px;
    border: 1px solid var(--tile-border);
    background: var(--bg);
    color: var(--text);
    font: inherit;
  }
  .list {
    overflow-y: auto;
    padding: 0 6px 8px;
  }
  .fam {
    display: flex;
    align-items: center;
    gap: 9px;
    width: 100%;
    padding: 6px 8px;
    border: 0;
    border-radius: 6px;
    background: none;
    color: var(--text);
    font: inherit;
    font-size: 13px;
    text-align: left;
    cursor: pointer;
  }
  .fam:hover:not(:disabled) {
    background: var(--tile);
  }
  .fam:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .dot {
    width: 10px;
    height: 10px;
    border-radius: 3px;
    background: var(--fam);
    flex: none;
  }
  .name {
    flex: 1;
  }
  .count {
    font-size: 11px;
    color: var(--muted);
  }
  .none {
    padding: 10px;
    color: var(--muted);
    font-size: 13px;
  }
</style>
