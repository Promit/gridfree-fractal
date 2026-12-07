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
    /** A checkbox after the title ("in parallel with it"). `disabled`: why it can't be changed, or null. */
    option?: { label: string; checked: boolean; disabled: string | null; onchange: (on: boolean) => void } | null;
    /** The last input was a finger: no search field focus (it would raise the on-screen keyboard over the list). */
    touch?: boolean;
    onpick: (b: BlockInfo) => void;
    onclose: () => void;
  }
  let { catalog, used, at, avoid = null, title, option = null, touch = false, onpick, onclose }: Props = $props();

  let query = $state('');
  let input: HTMLInputElement;
  $effect(() => {
    if (!touch) input?.focus();
  });

  // One row per block type. A type the device has several of (Amp 1, Amp 2, …) opens a submenu of
  // them, as in the official editor: which one is used matters (each instance is its own block on
  // the device, with its own settings), so it is picked explicitly. A type there is only one of is
  // picked from its row.
  type Family = { label: string; family: string; blocks: BlockInfo[]; free: number };
  const families = $derived.by(() => {
    const q = query.trim().toLowerCase();
    const byFam = new Map<string, Family>();
    for (const b of catalog) {
      const f = byFam.get(b.family) ?? { label: b.label, family: b.family, blocks: [], free: 0 };
      f.blocks.push(b);
      if (!used.has(b.effectId)) f.free++;
      byFam.set(b.family, f);
    }
    for (const f of byFam.values()) f.blocks.sort((a, b) => a.instance - b.instance);
    return [...byFam.values()]
      .filter((f) => !q || f.label.toLowerCase().includes(q) || f.family.includes(q) || f.blocks.some((b) => b.name.toLowerCase().includes(q)))
      .sort((a, b) => {
        const ia = FAMILY_ORDER.indexOf(a.family);
        const ib = FAMILY_ORDER.indexOf(b.family);
        return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.label.localeCompare(b.label);
      });
  });

  // Beside the placeholder when there is one (right, else left, else below, else above), so the
  // spot the block goes stays in view; otherwise under the pointer. Always inside the window. A side
  // with room for the submenu too, further out, comes first, so the submenu doesn't cover the spot.
  // no wider or taller than a small screen allows
  const W = Math.min(300, window.innerWidth - 16);
  const H = Math.min(420, window.innerHeight - 16);
  /** Submenu row height: taller for fingers (see the styles). */
  const ROW = window.matchMedia('(pointer: coarse)').matches ? 45 : 31;
  const M = 8;
  const G = 16;
  const SW = 190; // submenu width
  const SG = 4; // between the picker and its submenu
  const pos = $derived.by(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cx = (x: number) => Math.max(M, Math.min(x, vw - W - M));
    const cy = (y: number) => Math.max(M, Math.min(y, vh - H - M));
    if (avoid) {
      const y = cy((avoid.top + avoid.bottom) / 2 - 120);
      if (avoid.right + G + W + SG + SW + M <= vw) return { left: avoid.right + G, top: y };
      if (avoid.left - G - W - SG - SW >= M) return { left: avoid.left - G - W, top: y };
      if (avoid.right + G + W + M <= vw) return { left: avoid.right + G, top: y };
      if (avoid.left - G - W >= M) return { left: avoid.left - G - W, top: y };
      const x = cx((avoid.left + avoid.right) / 2 - W / 2);
      if (avoid.bottom + G + H + M <= vh) return { left: x, top: avoid.bottom + G };
      if (avoid.top - G - H >= M) return { left: x, top: avoid.top - G - H };
    }
    return { left: cx(at.x - 150), top: cy(at.y + 14) };
  });

  // Keyboard: ↑ ↓ move along the list, → or Enter opens a type's submenu (or picks a type there is
  // one of), ↑ ↓ then Enter pick an instance, ← or Esc go back. The mouse opens a submenu on hover.
  let active = $state(0); // the highlighted row
  let open = $state<{ family: string; top: number } | null>(null);
  let sub = $state(0); // the highlighted instance in the open submenu
  const rows: HTMLButtonElement[] = $state([]);
  $effect(() => {
    void query;
    active = 0;
    open = null;
  });
  const openFamily = $derived(open ? families.find((f) => f.family === open!.family) ?? null : null);

  function show(i: number, focusFirst = false) {
    const f = families[i];
    active = i;
    if (!f || f.blocks.length < 2 || !f.free) {
      open = null;
      return;
    }
    const r = rows[i]?.getBoundingClientRect();
    open = { family: f.family, top: r?.top ?? pos.top };
    if (focusFirst) sub = Math.max(0, f.blocks.findIndex((b) => !used.has(b.effectId)));
    else sub = -1;
  }
  function choose(i: number) {
    const f = families[i];
    if (!f || !f.free) return;
    if (f.blocks.length === 1) onpick(f.blocks[0]);
    else show(i, true);
  }
  function stepSub(d: number) {
    const bs = openFamily?.blocks ?? [];
    const n = bs.length;
    const from = sub >= 0 ? sub : d > 0 ? -1 : n;
    for (let k = 1; k <= n; k++) {
      const j = (((from + d * k) % n) + n) % n;
      if (!used.has(bs[j].effectId)) {
        sub = j;
        return;
      }
    }
  }
  function key(ev: KeyboardEvent) {
    if (ev.key === 'Escape') {
      ev.preventDefault(); // handled: nothing else should act on this Esc
      if (open && sub >= 0) open = null;
      else onclose();
      return;
    }
    const inSub = open !== null && sub >= 0;
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      const d = ev.key === 'ArrowDown' ? 1 : -1;
      if (inSub) stepSub(d);
      else {
        active = Math.max(0, Math.min(families.length - 1, active + d));
        open = null;
        rows[active]?.scrollIntoView({ block: 'nearest' });
      }
    } else if (ev.key === 'ArrowRight' && !inSub) {
      ev.preventDefault();
      if (families[active]?.blocks.length > 1) show(active, true);
    } else if (ev.key === 'ArrowLeft' && inSub) {
      ev.preventDefault();
      open = null;
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      // a full name typed ("amp 2") picks that one straight away
      const exact = catalog.find((b) => b.name.toLowerCase() === query.trim().toLowerCase() && !used.has(b.effectId));
      if (exact) onpick(exact);
      else if (inSub && openFamily) onpick(openFamily.blocks[sub]);
      else choose(active);
    }
  }

  // The submenu sits beside the picker, on the side away from the placeholder if it fits there, level with its row.
  const subPos = $derived.by(() => {
    if (!open || !openFamily) return null;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const right = pos.left + W + SG;
    const left = pos.left - SW - SG;
    const fitsRight = right + SW + M <= vw;
    const fitsLeft = left >= M;
    const awayLeft = avoid !== null && avoid.left >= pos.left + W; // the picker is left of the placeholder
    const x = awayLeft ? (fitsLeft ? left : right) : fitsRight || !fitsLeft ? right : left;
    const h = 34 + openFamily.blocks.length * ROW;
    // on a screen too narrow for it beside the picker, it lies over the picker's edge instead
    return { left: Math.max(M, Math.min(x, vw - SW - M)), top: Math.max(M, Math.min(open.top - 6, vh - h - M)) };
  });
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="scrim" onclick={onclose}></div>
<div class="picker" style:left="{pos.left}px" style:top="{pos.top}px" style:width="{W}px" style:max-height="{H}px">
  <div class="head">
    {title}{#if option},
      <label class="opt" class:off={!!option.disabled} title={option.disabled ?? undefined}>
        <input
          type="checkbox"
          checked={option.checked}
          disabled={!!option.disabled}
          onchange={(ev) => {
            option.onchange(ev.currentTarget.checked);
            if (!touch) input?.focus();
          }}
        />{option.label}
      </label>
    {/if}
  </div>
  <input bind:this={input} bind:value={query} onkeydown={key} placeholder="Search blocks…" />
  <div class="list" role="menu">
    {#each families as f, i (f.family)}
      {@const many = f.blocks.length > 1}
      <button
        bind:this={rows[i]}
        class="fam"
        class:active={active === i}
        class:open={open?.family === f.family}
        role="menuitem"
        aria-label={f.label}
        aria-haspopup={many ? 'menu' : undefined}
        aria-expanded={many ? open?.family === f.family : undefined}
        disabled={!f.free}
        style:--fam={familyColor(f.family)}
        title={!f.free ? `All ${f.blocks.length} in use` : many ? `${f.free} of ${f.blocks.length} free: pick one` : `Adds ${f.blocks[0].name}`}
        onmouseenter={() => show(i)}
        onclick={() => choose(i)}
      >
        <span class="dot"></span>
        <span class="name">{f.label}</span>
        <span class="count">{!f.free ? `all ${f.blocks.length} used` : many ? `${f.free}/${f.blocks.length} free` : ''}</span>
        {#if many}<span class="chev" aria-hidden="true">›</span>{/if}
      </button>
    {/each}
    {#if !families.length}<div class="none">No block matches “{query}”.</div>{/if}
  </div>
</div>

{#if openFamily && subPos}
  <div class="submenu" role="menu" aria-label={openFamily.label} style:left="{subPos.left}px" style:top="{subPos.top}px" style:width="{SW}px" style:--fam={familyColor(openFamily.family)}>
    <div class="subhead">{openFamily.label}</div>
    {#each openFamily.blocks as b, j (b.effectId)}
      {@const inUse = used.has(b.effectId)}
      <button class="inst" class:active={sub === j} role="menuitem" aria-label={b.name} disabled={inUse} title={inUse ? `${b.name} is already in the preset` : `Adds ${b.name}`} onmouseenter={() => (sub = j)} onclick={() => onpick(b)}>
        <span class="dot"></span>
        <span class="name">{b.name}</span>
        {#if inUse}<span class="count">in use</span>{/if}
      </button>
    {/each}
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 10;
  }
  .picker,
  .submenu {
    position: fixed;
    z-index: 11;
    background: var(--panel);
    border: 1px solid var(--tile-border);
    border-radius: 10px;
    box-shadow: 0 14px 40px rgba(0, 0, 0, 0.55);
    overflow: hidden;
  }
  .picker {
    display: flex;
    flex-direction: column;
  }
  .submenu {
    z-index: 12;
    padding: 4px 6px 6px;
  }
  .head {
    padding: 10px 12px 4px;
    font-size: 12px;
    color: var(--muted);
  }
  .opt {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--text);
    cursor: pointer;
    white-space: nowrap;
  }
  .opt input {
    margin: 0;
    accent-color: var(--accent);
  }
  .opt.off {
    color: var(--muted);
    cursor: default;
  }
  .subhead {
    padding: 6px 8px 4px;
    font-size: 11px;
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
  .fam,
  .inst {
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
  .fam.active:not(:disabled),
  .fam.open,
  .inst.active:not(:disabled) {
    background: var(--tile);
  }
  .fam:disabled,
  .inst:disabled {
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
  .chev {
    color: var(--muted);
    font-size: 15px;
    line-height: 1;
  }
  @media (pointer: coarse) {
    .fam,
    .inst {
      padding: 11px 10px;
      font-size: 15px;
    }
    input {
      font-size: 16px; /* no zoom-in on focus (iOS) */
      padding: 9px 10px;
    }
  }
  .none {
    padding: 10px;
    color: var(--muted);
    font-size: 13px;
  }
</style>
