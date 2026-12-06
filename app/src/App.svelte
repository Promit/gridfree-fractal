<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { Editor } from './lib/editor.svelte';
  import { ForgeFxDevice, MockDevice } from './lib/device/device';
  import { connectDirect, directSupported } from './lib/device/direct';
  import { MOCK_PRESETS } from './lib/presets';
  import type { BlockInfo, Chain } from './lib/model/types';
  import { gridToChain } from './lib/model/chain';
  import { computeLayout } from './lib/model/layout';
  import { compileGrid } from './lib/model/compile';
  import { diffGrids } from './lib/model/diff';
  import { branchAtShunt, branchFromEdge, connectAll, insertAfter, insertAtShunt, insertBefore, insertOnEdge, parallelTo, removeBlock, removeEdge, replaceBlock, seedChain } from './lib/model/ops';
  import { needsPicker, type ChainAction } from './lib/ui/actions';
  import { bigDrop, bigMove, listNames, type BigMove } from './lib/ui/bigMove';
  import type { ChainEdit } from './lib/model/ops';
  import { closeGaps, withGaps } from './lib/model/gaps';
  import { moveOptions, planMove, type MoveTarget } from './lib/model/move';
  import ChainView from './lib/ui/ChainView.svelte';
  import BlockPicker from './lib/ui/BlockPicker.svelte';
  import GridMini from './lib/ui/GridMini.svelte';
  import OpLog from './lib/ui/OpLog.svelte';
  import MenuBar, { type Menu } from './lib/ui/MenuBar.svelte';

  /** The hosted demo: offline presets only, opening on the first. */
  const OFFLINE = import.meta.env.VITE_OFFLINE === '1';
  /** The source id for Browser Direct (the unit over Web MIDI, ForgeFX running in the page). */
  const USB = 'usb';
  const editor = new Editor();
  let source = $state(OFFLINE ? MOCK_PRESETS[0].id : 'live');
  let highlight = $state<number | null>(null);
  let stageW = $state(0);
  let stageH = $state(0);
  let stage = $state<HTMLElement>();
  /** The zoom levels, relative to the fitted view: the first is all the way out. */
  const ZOOM_LEVELS = [1, 1.5, 2];
  let level = $state(0);
  const zoom = $derived(ZOOM_LEVELS[level]);
  /** The fitted view's own scale, so the level can be shown in real terms. */
  let fitScale = $state(1);

  /** The chain view turned, running top to bottom (the grid's long side upright). Remembered; until it has
   *  been set, a portrait screen starts turned. */
  const savedTurn = localStorage.getItem('chain.vertical');
  let vertical = $state(savedTurn === null ? window.innerHeight > window.innerWidth : savedTurn === '1');
  function turn() {
    vertical = !vertical;
    localStorage.setItem('chain.vertical', vertical ? '1' : '0');
    level = 0;
  }
  /** The last pointer was a finger (or a pen): the chain view shows its tools for touch. */
  let touch = $state(window.matchMedia('(pointer: coarse)').matches);
  /** Narrow screens keep the device grid and writes in a panel that opens over the chain. */
  let panelOpen = $state(false);

  // Two fingers pinching on the chain step the zoom levels, about the middle of the pinch: a level for
  // each quarter or so the fingers spread or close. The browser's own pinch (the whole page) is held off.
  $effect(() => {
    const el = stage;
    if (!el) return;
    let base = 0;
    const spread = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const start = (ev: TouchEvent) => {
      if (ev.touches.length === 2) base = spread(ev.touches);
    };
    const pinch = (ev: TouchEvent) => {
      if (ev.touches.length !== 2 || !base) return;
      ev.preventDefault();
      const r = spread(ev.touches) / base;
      if (r > 0.8 && r < 1.25) return;
      const mid = { x: (ev.touches[0].clientX + ev.touches[1].clientX) / 2, y: (ev.touches[0].clientY + ev.touches[1].clientY) / 2 };
      void zoomTo(level + (r > 1 ? 1 : -1), mid);
      base = spread(ev.touches);
    };
    const end = (ev: TouchEvent) => {
      if (ev.touches.length < 2) base = 0;
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', pinch, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', pinch);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  });

  /**
   * Go to zoom level `to`, keeping the point at `anchor` (client coordinates; the middle of the view
   * if not given) where it is on screen: the view scrolls to make up for the canvas growing or shrinking.
   */
  async function zoomTo(to: number, anchor?: { x: number; y: number }) {
    const next = Math.min(ZOOM_LEVELS.length - 1, Math.max(0, to));
    const canvas = stage?.querySelector<HTMLElement>('.canvas');
    if (next === level) return;
    if (!stage || !canvas) {
      level = next;
      return;
    }
    const view = stage.getBoundingClientRect();
    const at = anchor ?? { x: view.left + view.width / 2, y: view.top + view.height / 2 };
    const before = canvas.getBoundingClientRect();
    const u = (at.x - before.left) / before.width;
    const v = (at.y - before.top) / before.height;
    level = next;
    await tick();
    const after = canvas.getBoundingClientRect();
    stage.scrollLeft += after.left + u * after.width - at.x;
    stage.scrollTop += after.top + v * after.height - at.y;
  }

  // Ctrl+wheel (and a trackpad pinch, which arrives as one) steps a level about the pointer: one
  // mouse-wheel notch, or a pinch's worth of small deltas added up. The listener has to be
  // non-passive to keep the browser from zooming the whole page instead.
  $effect(() => {
    const el = stage;
    if (!el) return;
    let sum = 0;
    let last = 0;
    const wheel = (ev: WheelEvent) => {
      if (!ev.ctrlKey && !ev.metaKey) return;
      ev.preventDefault();
      if (ev.timeStamp - last > 250) sum = 0; // a new gesture
      last = ev.timeStamp;
      sum += ev.deltaMode === 1 ? ev.deltaY * 40 : ev.deltaY;
      if (Math.abs(sum) < 50) return;
      void zoomTo(level - Math.sign(sum), { x: ev.clientX, y: ev.clientY });
      sum = 0;
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  });
  let picker = $state<{ action: ChainAction; at: { x: number; y: number } } | null>(null);
  /** A pending confirmation: what will happen, and what to do on yes. */
  let confirmBox = $state<{ title: string; detail: string; yes: string; run: () => void } | null>(null);

  let connecting = $state(false);
  async function choose(id: string) {
    const was = source;
    source = id;
    picker = null;
    level = 0;
    if (id === USB) {
      // Browser Direct: the browser asks for MIDI access first, then ForgeFX opens in the page
      connecting = true;
      editor.error = null;
      try {
        await editor.open(await connectDirect());
      } catch (e) {
        editor.error = (e as Error).message;
        source = was; // still showing what was open before
      } finally {
        connecting = false;
      }
    } else if (!OFFLINE && id === 'live') await editor.open(new ForgeFxDevice());
    else {
      const p = MOCK_PRESETS.find((m) => m.id === id)!;
      await editor.open(new MockDevice(p.label, p.grid()));
    }
  }
  onMount(() => {
    void choose(source);
  });

  const nameOf = (id: number) => editor.chain?.blocks.find((b) => b.id === id)?.name ?? `#${id}`;

  function onaction(action: ChainAction, at: { x: number; y: number }) {
    const chain = editor.chain;
    if (!chain || editor.busy) return;
    try {
      if (needsPicker(action)) picker = { action, at };
      else if (action.kind === 'remove') void editor.apply(removeBlock(chain, action.block));
      else if (action.kind === 'disconnect') void editor.apply(removeEdge(chain, action.edge));
      else if (action.kind === 'connect') {
        // a shunt stands for what runs through it: out of one, every input it carries; into one, on to its block
        const gaps = editor.gapped?.gaps;
        const sources = gaps?.get(action.from)?.froms ?? [action.from];
        const target = gaps?.get(action.to)?.to ?? action.to;
        // a drop onto a block it already feeds does nothing, without a word
        const fresh = sources.filter((from) => !chain.edges.some((e) => e.from === from && e.to === target));
        if (fresh.length) void editor.apply(connectAll(chain, fresh.map((from) => ({ from, to: target }))));
      }
      else if (action.kind === 'closeGap') closeSlots(action.gaps);
      else if (action.kind === 'move') moveBlock(action.block, action.target);
      else if (action.kind === 'seed') {
        const find = (n: string) => editor.catalog.find((b) => b.name === n)!;
        void editor.apply(seedChain(find('Input 1'), find('Output 1'), editor.grid?.rows ?? 6));
      }
    } catch (e) {
      editor.error = (e as Error).message;
    }
  }

  /** The edit an add-a-block action makes, once the block is chosen. */
  function editFor(a: ChainAction, chain: Chain, b: BlockInfo): ChainEdit | null {
    if (a.kind === 'insert') return insertOnEdge(chain, a.edge, b, a.at);
    if (a.kind === 'branch') return branchFromEdge(chain, a.edge, b, a.dir, a.at);
    if (a.kind === 'shunt') return a.dir === 0 ? insertAtShunt(chain, a.froms, a.to, b, a.at) : branchAtShunt(chain, a.froms, a.to, b, a.at, a.dir);
    if (a.kind === 'parallel') return parallelTo(chain, a.block, b, a.dir);
    if (a.kind === 'before') return insertBefore(chain, a.block, b);
    if (a.kind === 'after') return insertAfter(chain, a.block, b);
    if (a.kind === 'replace') return replaceBlock(chain, a.block, b);
    return null;
  }

  /** Close up shunts (one tile's worth). One block moving is applied at once; more than one asks first. */
  function closeSlots(ids: number[]) {
    const chain = editor.chain;
    const grid = editor.grid;
    const slots = ids.map((id) => editor.gapped?.gaps.get(id)).filter((g) => g !== undefined);
    if (!chain || !grid || !slots.length) return;
    const res = closeGaps(chain, slots, grid);
    if (!res.ok) {
      editor.error = `Can't close that: ${res.error}`;
      return;
    }
    const what = slots.reduce((t, g) => t + g.count, 0) === 1 ? 'shunt' : 'shunts';
    const label = `Close up ${what} before ${slots.map((g) => nameOf(g.to)).join(' and ')}`;
    if (res.moved.length <= 1) {
      void editor.applyGrid(label, res.grid, res.moved);
      return;
    }
    const names = res.moved.map(nameOf);
    const writes = diffGrids(grid, res.grid).length;
    const time = editor.device?.kind === 'live' ? `, about ${Math.ceil(writes * 0.5)} s` : '';
    const cols = res.directions.length;
    const dirs = new Set(res.directions);
    const way = dirs.size > 1 ? 'left and right' : dirs.has('pull') ? 'left' : 'right';
    confirmBox = {
      title: `Move ${res.moved.length} blocks on the device?`,
      detail: `Closing up ${what === 'shunt' ? 'this shunt' : 'these shunts'} moves ${names.join(', ')} ${cols === 1 ? 'one column' : `${cols} columns`} ${way}: ${writes} writes${time}. Block settings are kept.`,
      yes: `Move ${res.moved.length} blocks`,
      run: () => void editor.applyGrid(label, res.grid, res.moved)
    };
  }

  /** Every drop a block could be dragged to, against the grid as it is now. */
  // A drop that only fits by moving other blocks out of the way carries what it moves, for the yellow target.
  const optionsFor = (id: number) => {
    const grid = editor.grid;
    if (!editor.chain || !grid) return [];
    return moveOptions(editor.chain, grid, id).map((p) => (p.ok ? { ...p, big: bigDrop(p, nameOf, diffGrids(grid, p.grid).length, vertical, p.block) } : p));
  };

  /** A dropped block. Worked out again against the grid as it is now; one block moving is applied at once, more asks first. */
  function moveBlock(id: number, target: MoveTarget) {
    const chain = editor.chain;
    const grid = editor.grid;
    if (!chain || !grid) return;
    const plan = planMove(chain, grid, id, target);
    if (!plan.ok) {
      editor.error = `Can't move ${nameOf(id)} there: ${plan.error}`;
      return;
    }
    // the same test as the yellow target: a drop that moves only the dropped block just happens
    const writes = diffGrids(grid, plan.grid).length;
    if (!bigDrop(plan, nameOf, writes, vertical, id)) {
      void editor.applyGrid(plan.label, plan.grid, plan.moved);
      return;
    }
    const time = editor.device?.kind === 'live' ? `, about ${Math.ceil(writes * 0.5)} s` : '';
    confirmBox = {
      title: `Move ${plan.moved.length} blocks on the device?`,
      detail: `${plan.label}. ${listNames(plan.moved.map(nameOf))} change cells: ${writes} writes${time}. Block settings are kept.`,
      yes: `Move ${plan.moved.length} blocks`,
      run: () => void editor.applyGrid(plan.label, plan.grid, plan.moved)
    };
  }

  function pick(b: BlockInfo) {
    const chain = editor.chain;
    const a = picker?.action;
    picker = null;
    if (!chain || !a) return;
    try {
      const edit = editFor(a, chain, b);
      if (!edit) return;
      // a selected block that is changed stays selected as the block that replaces it
      const follow = a.kind === 'replace' && editor.selected === a.block;
      const apply = async () => {
        if ((await editor.apply(edit)) && follow) editor.select(b.effectId);
      };
      // Adds normally push blocks along their row; one that only fits by moving other blocks out of the
      // way (sliding them into spare columns, or rows over at the top or bottom of the grid) asks first.
      const grid = editor.grid;
      const res = grid && compileGrid(edit.chain, { rows: grid.rows, cols: grid.cols, model: grid.model, name: grid.name, prev: grid, hints: edit.hints });
      const writes = grid && res?.ok ? diffGrids(grid, res.grid).length : 0;
      const big = res?.ok ? bigMove(res, nameOf, writes, vertical) : null;
      if (!res?.ok || !big) {
        void apply();
        return;
      }
      const time = editor.device?.kind === 'live' ? `, about ${Math.ceil(writes * 0.5)} s` : '';
      confirmBox = {
        title: `Move ${res.moved.length} blocks on the device?`,
        detail: `${edit.label} only fits if it ${big.how}: ${writes} writes${time}. Each line keeps its blocks in order, and block settings are kept.`,
        yes: `Move ${res.moved.length} blocks`,
        run: () => void apply()
      };
    } catch (e) {
      editor.error = (e as Error).message;
    }
  }

  /** Compile an add-a-block action with a stand-in block, exactly as the real block would be. Any
   *  block takes one cell, so whether it fits does not depend on which one is picked. */
  function trial(a: ChainAction) {
    const chain = editor.chain;
    const grid = editor.grid;
    if (!chain || !grid) return null;
    const stand = editor.catalog.find((b) => !used.has(b.effectId) && b.family !== 'input' && b.family !== 'output');
    if (!stand) return null;
    try {
      const edit = editFor(a, chain, stand);
      if (!edit) return null;
      const res = compileGrid(edit.chain, { rows: grid.rows, cols: grid.cols, model: grid.model, name: grid.name, prev: grid, hints: edit.hints });
      return { edit, res, stand };
    } catch {
      return null;
    }
  }

  // While the picker is open, show the result ahead of time and draw the stand-in as a dashed placeholder.
  const preview = $derived.by(() => {
    if (!picker) return null;
    const t = trial(picker.action);
    if (!t) return null;
    const c = t.res.ok ? gridToChain(t.res.grid, editor.catalog) : t.edit.chain;
    const g = withGaps(c);
    // the same yellow as the button that opened the picker, when the add only fits by moving others
    const big = t.res.ok && editor.grid ? bigMove(t.res, nameOf, diffGrids(editor.grid, t.res.grid).length, vertical) : null;
    return { chain: c, gapped: g, layout: computeLayout(g.chain), ghost: t.stand.effectId, big };
  });

  // Where the placeholder landed on screen, so the picker can sit beside it instead of over it.
  // Scrolled into view first in case the chain is wider than the window.
  let ghostRect = $state<DOMRect | null>(null);
  // (Effects run after the DOM update, so the placeholder is already laid out here.)
  $effect(() => {
    const g = preview?.ghost;
    const el = g == null ? null : document.querySelector<HTMLElement>('.block.ghost');
    if (!el) {
      ghostRect = null;
      return;
    }
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    ghostRect = el.getBoundingClientRect();
  });

  // Whether an add-a-block action fits on the grid at all, with every rearrangement the compiler
  // may try. Worked out when its button would show (on hover), and remembered until the grid changes.
  // Null when it doesn't fit; `big` when it only fits by moving other blocks out of the way.
  const fitCache = $derived.by(() => {
    void editor.grid;
    void vertical; // the tips say which way things slide on screen
    return new Map<string, { big: BigMove | null } | null>();
  });
  function canAdd(a: ChainAction): { big: BigMove | null } | null {
    const k = JSON.stringify(a);
    if (fitCache.has(k)) return fitCache.get(k)!;
    const grid = editor.grid;
    const res = trial(a)?.res;
    const fit = grid && res?.ok ? { big: bigMove(res, nameOf, diffGrids(grid, res.grid).length, vertical) } : null;
    fitCache.set(k, fit);
    return fit;
  }

  /** Where a parallel lane lies on screen: above or below, or turned, left or right. */
  const side = (dir: number) => (vertical ? (dir < 0 ? 'left of' : 'right of') : dir < 0 ? 'above' : 'below');
  const pickerTitle = (a: ChainAction) => {
    switch (a.kind) {
      case 'insert':
        return `Insert between ${nameOf(a.edge.from)} and ${nameOf(a.edge.to)}`;
      case 'branch':
        return `New branch ${side(a.dir)} ${nameOf(a.edge.from)} → ${nameOf(a.edge.to)}`;
      case 'parallel':
        return `Add ${side(a.dir)} ${nameOf(a.block)}, in parallel`;
      case 'before':
        return `Insert before ${nameOf(a.block)}`;
      case 'after':
        return `Insert after ${nameOf(a.block)}`;
      case 'replace':
        return `Change ${nameOf(a.block)} to…`;
      case 'shunt':
        return a.dir === 0 ? `Insert in the shunt before ${nameOf(a.to)}` : `New branch ${side(a.dir)} the shunt before ${nameOf(a.to)}`;
      default:
        return 'Add block';
    }
  };

  const used = $derived(new Set(editor.chain?.blocks.map((b) => b.id) ?? []));
  const isLive = $derived(editor.device?.kind === 'live');

  /** "preset 402", or offline "this preset". */
  const thisPreset = $derived(editor.preset?.number != null ? `preset ${editor.preset.number}` : 'this preset');
  /** Why a preset command is greyed out, or null when it can run. */
  const presetBlocked = $derived(
    !editor.grid ? 'No preset is open' : editor.busy ? 'Busy' : !editor.canEdit ? `Editing is locked: unlock ${thisPreset} first` : null
  );

  function askClear() {
    const grid = editor.grid;
    if (!grid || presetBlocked) return;
    const blocks = grid.cells.filter((c) => !c.isShunt).length;
    const shunts = grid.cells.length - blocks;
    const writes = diffGrids(grid, { ...grid, cells: [] }).length;
    const time = isLive ? `, about ${Math.ceil(writes * 0.5)} s` : '';
    const what = `${blocks} block${blocks === 1 ? '' : 's'}${shunts ? ` and ${shunts} shunt${shunts === 1 ? '' : 's'}` : ''}`;
    confirmBox = {
      title: `Clear ${thisPreset}'s grid?`,
      detail: `Takes all ${what} off the grid, with their cables: ${writes} writes${time}. Undo puts them back, block settings and all. Revert reloads the preset as stored.`,
      yes: 'Clear the grid',
      run: () => void editor.clear()
    };
  }

  function askRevert() {
    if (presetBlocked) return;
    confirmBox = {
      title: `Revert ${thisPreset}?`,
      detail: isLive
        ? `Reloads ${thisPreset} as it is stored on the unit. Every change that hasn't been saved on the unit is lost, grid and block settings alike, whether made here, on the unit or in another editor. This can't be undone.`
        : `Reloads ${thisPreset} as it was opened. Every edit is lost, and this can't be undone.`,
      yes: 'Revert',
      run: () => void editor.revert()
    };
  }

  const NOT_YET = 'Not available yet';
  const menus = $derived<Menu[]>([
    {
      label: 'Preset',
      items: [
        {
          label: 'Clear…',
          disabled: !!presetBlocked || !editor.grid?.cells.length,
          title: presetBlocked ?? (editor.grid?.cells.length ? 'Take every block, shunt and cable off the grid' : 'The grid is empty'),
          run: askClear
        },
        { label: 'Revert…', disabled: !!presetBlocked, title: presetBlocked ?? 'Reload the preset as stored, dropping every unsaved change', run: askRevert }
      ]
    },
    {
      label: 'Block',
      items: [
        { label: 'Cut', shortcut: 'Ctrl+X', disabled: true, title: NOT_YET },
        { label: 'Copy', shortcut: 'Ctrl+C', disabled: true, title: NOT_YET },
        { label: 'Paste', shortcut: 'Ctrl+V', disabled: true, title: NOT_YET }
      ]
    }
  ]);

  /** The progress bar's fill, in percent. */
  const progressPct = $derived(editor.progress?.total ? Math.round((100 * editor.progress.done) / editor.progress.total) : 0);

  function keydown(ev: KeyboardEvent) {
    // writes running: nothing else until they are done (the app is inert meanwhile)
    if (editor.progress) {
      ev.preventDefault();
      return;
    }
    if (confirmBox && ev.key === 'Escape') {
      ev.preventDefault(); // handled: the chain view leaves the selection alone
      confirmBox = null;
    }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z' && !picker && !confirmBox) {
      ev.preventDefault();
      void editor.undo();
    }
    // Ctrl + / Ctrl − / Ctrl 0 zoom the chain view, not the page
    if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && !picker && !confirmBox) {
      const to = ev.key === '=' || ev.key === '+' ? level + 1 : ev.key === '-' || ev.key === '_' ? level - 1 : ev.key === '0' ? 0 : null;
      if (to !== null) {
        ev.preventDefault();
        void zoomTo(to);
      }
    }
  }
</script>

<svelte:window onkeydown={keydown} onpointerdowncapture={(ev) => (touch = ev.pointerType !== 'mouse')} />

<!-- while writes run, the app takes no input (inert): a click or a key mid-batch could start another edit
     against a grid that is about to change -->
<div class="app" inert={!!editor.progress}>
  <header>
    <div class="brand">Chain<span>for Fractal gen-3</span></div>
    <MenuBar {menus} />
    <select value={source} onchange={(e) => choose(e.currentTarget.value)}>
      {#if directSupported}
        <optgroup label="Live device">
          <option value={USB}>{OFFLINE ? 'Connect over USB (this browser)' : 'Over USB in this browser (no ForgeFX server)'}</option>
          {#if !OFFLINE}<option value="live">Through ForgeFX</option>{/if}
        </optgroup>
      {:else if !OFFLINE}
        <option value="live">Live device (ForgeFX)</option>
      {/if}
      {#if OFFLINE}
        <optgroup label="Demo presets (simulated device)">
          {#each MOCK_PRESETS as p}<option value={p.id}>{p.label}</option>{/each}
        </optgroup>
      {:else}
        <optgroup label="Offline (mock device)">
          {#each MOCK_PRESETS as p}<option value={p.id}>{p.label}</option>{/each}
        </optgroup>
      {/if}
    </select>
    <div class="preset">
      {#if editor.preset}
        {#if editor.preset.number !== null}<span class="pnum">{editor.preset.number}</span>{/if}
        <span class="pname">{editor.preset.name || '(unnamed)'}</span>
        {#if editor.grid}<span class="dim">{editor.device?.label} · {editor.grid.rows}×{editor.grid.cols} grid</span>{/if}
      {/if}
    </div>
    <div class="spacer"></div>
    {#if editor.busy || connecting}<span class="busy">{editor.busy ?? 'Connecting over USB…'}</span>{/if}
    <button class="turn" aria-label="Run the chain top to bottom" aria-pressed={vertical} onclick={turn} title={vertical ? 'Running top to bottom: turn it to run left to right' : 'Running left to right: turn it to run top to bottom'}>
      <span class="turn-icon" class:on={vertical} aria-hidden="true">⇥</span><span class="turn-label">{vertical ? 'Top to bottom' : 'Left to right'}</span>
    </button>
    <button class="panel-toggle" aria-expanded={panelOpen} onclick={() => (panelOpen = !panelOpen)}>Grid & writes</button>
    <button disabled={!editor.undoStack.length || !!editor.busy || !editor.canEdit} onclick={() => editor.undo()} title="Undo (Ctrl+Z)">Undo</button>
    {#if isLive}
      <button onclick={() => editor.refresh()} disabled={!!editor.busy}>Refresh</button>
      {#if editor.unlockedPreset === null}
        <button class="lock" disabled={editor.preset?.number == null} onclick={() => editor.unlock(true)}>🔒 Locked · allow edits to preset {editor.preset?.number ?? '–'}</button>
      {:else}
        <button class="lock open" onclick={() => editor.unlock(false)}>✎ Editing preset {editor.unlockedPreset} · lock</button>
      {/if}
    {/if}
  </header>

  {#if editor.error}
    <div class="error">
      <span>{editor.error}</span>
      <button onclick={() => (editor.error = null)}>Dismiss</button>
    </div>
  {/if}

  <main>
    <!-- the room measured for fitting is the wrapper's, which doesn't shrink when scroll bars appear -->
    <div class="stage-wrap" bind:clientWidth={stageW} bind:clientHeight={stageH}>
    <!-- a press anywhere on the stage but a block or a button clears the selection (a shunt is not selectable) -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <section
      class="stage"
      bind:this={stage}
      onpointerdown={(ev) => {
        if (ev.button === 0 && !(ev.target as HTMLElement).closest('.block:not(.slot), .edge-bar, button, .port')) editor.select(null);
      }}
    >
      {#if editor.layout && editor.chain}
        <ChainView
          layout={preview?.layout ?? editor.layout}
          chain={preview?.chain ?? editor.chain}
          ghost={preview?.ghost ?? null}
          ghostBig={preview?.big ?? null}
          gaps={(preview?.gapped ?? editor.gapped)?.gaps}
          {canAdd}
          moveOptions={optionsFor}
          catalog={editor.catalog}
          canEdit={editor.canEdit && !editor.busy && !picker}
          bind:highlight
          fit={{ width: stageW, height: stageH }}
          {zoom}
          bind:fitScale
          selected={editor.selected}
          onselect={(id) => editor.select(id)}
          {onaction}
          {vertical}
          {touch}
        />
      {:else if !editor.busy}
        <div class="placeholder">
          No grid loaded. {OFFLINE
            ? `Pick a demo preset above${directSupported ? ', or connect the unit over USB' : ''}.`
            : `Pick an offline preset above, or connect the unit${directSupported ? ' over USB or' : ''} through ForgeFX.`}
        </div>
      {/if}
    </section>
    {#if editor.layout && editor.chain}
      <div class="zoom" role="group" aria-label="Zoom">
        <button onclick={() => zoomTo(level - 1)} disabled={level === 0} title="Zoom out (Ctrl −)" aria-label="Zoom out">−</button>
        <button class="level" onclick={() => zoomTo(0)} disabled={level === 0} title="Zoom all the way out (Ctrl 0)">{level === 0 ? 'Fit' : `${Math.round(fitScale * zoom * 100)}%`}</button>
        <button onclick={() => zoomTo(level + 1)} disabled={level === ZOOM_LEVELS.length - 1} title="Zoom in (Ctrl +, or Ctrl + scroll)" aria-label="Zoom in">+</button>
      </div>
    {/if}
    </div>
    <aside class:open={panelOpen}>
      <button class="panel-close" onclick={() => (panelOpen = false)} aria-label="Close the panel">×</button>
      <h3>Device grid <small>what actually gets written</small></h3>
      {#if editor.grid}<GridMini grid={editor.grid} catalog={editor.catalog} selected={editor.selected} {vertical} bind:highlight />{/if}
      <h3>Writes</h3>
      <OpLog log={editor.log} />
    </aside>
  </main>

  <footer>
    {#if touch}
      Tap a block for its tools, then drag it to move it (dashed targets show where it can go) or drag a dot on its edge onto
      another block to connect them. Tap a connection to <b>+</b> insert, branch or <b>×</b> disconnect, or a dashed
      <b>shunt</b> to fill or close it. Pinch to zoom.
    {:else}
    Hover a connection: <b>+</b> insert · <b>{vertical ? '← →' : '↑ ↓'}</b> branch · <b>×</b> disconnect. Dashed <b>shunts</b> are grid columns that only carry a wire: <b>×</b> closes one up. Hover a block: <b>+</b> on a side adds a block there · <b>⇄</b> or <b>double-click</b> changes it to another block · <b>×</b> removes it · drag a dot on its {vertical ? 'top or bottom' : 'left or right'} edge onto another block to connect · <b>drag the block</b> to move it (dashed targets show where it can go; Esc cancels). Ctrl+Z undoes. Ctrl+scroll or Ctrl +/− zooms; Ctrl+0 fits.
    {/if}
  </footer>
</div>

{#if confirmBox}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="scrim" onclick={() => (confirmBox = null)}></div>
  <div class="confirm" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
    <h2 id="confirm-title">{confirmBox.title}</h2>
    <p>{confirmBox.detail}</p>
    <div class="actions">
      <button onclick={() => (confirmBox = null)}>Cancel</button>
      <button
        class="primary"
        onclick={() => {
          const run = confirmBox!.run;
          confirmBox = null;
          run();
        }}>{confirmBox.yes}</button
      >
    </div>
  </div>
{/if}

{#if editor.progress}
  {@const pr = editor.progress}
  <div class="blocker" role="alertdialog" aria-modal="true" aria-labelledby="progress-title" aria-describedby="progress-step">
    <div class="progress-card">
      <div class="progress-title" id="progress-title">{pr.label}</div>
      <div class="bar" class:indeterminate={!pr.total} role="progressbar" aria-valuemin={0} aria-valuemax={pr.total || undefined} aria-valuenow={pr.total ? pr.done : undefined}>
        <span style:width={pr.total ? `${progressPct}%` : undefined}></span>
      </div>
      <div class="progress-step" id="progress-step">
        {pr.step}{#if pr.total}<span class="count">{pr.done} of {pr.total} writes</span>{/if}
      </div>
    </div>
  </div>
{/if}

{#if picker}
  <BlockPicker catalog={editor.catalog} {used} at={picker.at} avoid={ghostRect} {touch} title={pickerTitle(picker.action)} onpick={pick} onclose={() => (picker = null)} />
{/if}

<style>
  .app {
    height: 100vh;
    height: 100dvh; /* a phone's visible height, without the part under its browser bars */
    display: flex;
    flex-direction: column;
  }
  header {
    display: flex;
    align-items: center;
    gap: 8px 12px;
    padding: 10px 16px;
    border-bottom: 1px solid var(--tile-border);
    background: var(--panel);
  }
  header select {
    min-width: 0;
    max-width: 100%;
  }
  header button {
    flex-shrink: 0;
    white-space: nowrap;
  }
  .turn-icon {
    display: inline-block;
    margin-right: 6px;
    transition: transform 0.2s;
  }
  .turn-icon.on {
    transform: rotate(90deg);
  }
  .panel-toggle,
  .panel-close {
    display: none;
  }
  .brand {
    font-weight: 700;
    font-size: 16px;
    white-space: nowrap;
  }
  .brand span {
    font-weight: 400;
    font-size: 11px;
    color: var(--muted);
    margin-left: 6px;
  }
  .preset {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
  }
  .pnum {
    font-family: ui-monospace, monospace;
    background: var(--tile);
    border-radius: 4px;
    padding: 1px 6px;
  }
  .pname {
    font-weight: 600;
  }
  .dim {
    color: var(--muted);
    font-size: 12px;
  }
  .spacer {
    flex: 1;
  }
  .busy {
    color: var(--accent);
    font-size: 12px;
  }
  .lock.open {
    border-color: var(--accent);
    color: var(--accent);
  }
  .error {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    padding: 8px 16px;
    background: color-mix(in srgb, var(--danger) 18%, var(--panel));
    color: var(--text);
    font-size: 13px;
  }
  main {
    flex: 1;
    display: grid;
    grid-template-columns: minmax(0, 1fr) 356px;
    min-height: 0;
  }
  .stage-wrap {
    position: relative;
    min-height: 0;
    min-width: 0;
  }
  .stage {
    position: absolute;
    inset: 0;
    overflow: auto;
    display: grid;
    /* centred top to bottom while it fits; once taller than the view it starts at the top, so all of it scrolls into view */
    align-content: safe center;
    /* one finger scrolls; a pinch here zooms the chain (see the touch handlers), not the page */
    touch-action: pan-x pan-y;
  }
  .zoom {
    position: absolute;
    right: 18px;
    bottom: 18px;
    display: flex;
    background: var(--panel);
    border: 1px solid var(--tile-border);
    border-radius: 8px;
    box-shadow: 0 2px 10px rgb(0 0 0 / 0.35);
    overflow: hidden;
    z-index: 5;
  }
  .zoom button {
    border: 0;
    border-radius: 0;
    background: transparent;
    min-width: 32px;
    padding: 5px 8px;
    font-size: 15px;
    line-height: 1;
  }
  .zoom button.level {
    min-width: 54px;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    border-left: 1px solid var(--tile-border);
    border-right: 1px solid var(--tile-border);
  }
  .zoom button:disabled {
    opacity: 0.45;
  }
  .placeholder {
    text-align: center;
    color: var(--muted);
  }
  aside {
    border-left: 1px solid var(--tile-border);
    padding: 10px 14px;
    overflow-y: auto;
    background: var(--panel);
  }
  h3 {
    font-size: 12px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--muted);
    margin: 10px 0 8px;
  }
  h3 small {
    text-transform: none;
    letter-spacing: 0;
    font-weight: 400;
    opacity: 0.8;
  }
  footer {
    padding: 7px 16px;
    font-size: 12px;
    color: var(--muted);
    border-top: 1px solid var(--tile-border);
  }
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 20;
    background: rgba(0, 0, 0, 0.35);
  }
  .confirm {
    position: fixed;
    z-index: 21;
    left: 50%;
    top: 30%;
    transform: translate(-50%, 0);
    width: min(440px, calc(100vw - 32px));
    padding: 18px 20px 16px;
    background: var(--panel);
    border: 1px solid var(--tile-border);
    border-radius: 10px;
    box-shadow: 0 14px 40px rgba(0, 0, 0, 0.55);
  }
  .confirm h2 {
    margin: 0 0 8px;
    font-size: 16px;
  }
  .confirm p {
    margin: 0 0 16px;
    color: var(--muted);
    font-size: 13px;
    line-height: 1.5;
  }
  .confirm .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  footer b {
    color: var(--accent);
  }
  /* writes running: covers the app at once, but dims it and shows the bar only after a moment, so a
     batch that finishes quickly doesn't flash */
  .blocker {
    position: fixed;
    inset: 0;
    z-index: 40;
    display: grid;
    place-items: center;
    cursor: progress;
    animation: blocker-dim 0.2s ease 0.3s both;
  }
  @keyframes blocker-dim {
    from {
      background: transparent;
    }
    to {
      background: rgb(0 0 0 / 0.35);
    }
  }
  .progress-card {
    width: min(380px, calc(100vw - 32px));
    padding: 16px 18px 14px;
    background: var(--panel);
    border: 1px solid var(--tile-border);
    border-radius: 10px;
    box-shadow: 0 14px 40px rgb(0 0 0 / 0.55);
    animation: progress-in 0.15s ease 0.3s both;
  }
  @keyframes progress-in {
    from {
      opacity: 0;
      transform: translateY(4px);
    }
  }
  .progress-title {
    font-weight: 600;
    margin-bottom: 12px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .bar {
    height: 6px;
    border-radius: 3px;
    background: var(--tile);
    overflow: hidden;
  }
  .bar span {
    display: block;
    height: 100%;
    background: var(--accent);
    border-radius: 3px;
    transition: width 0.25s ease;
  }
  .bar.indeterminate span {
    width: 35%;
    animation: progress-slide 1.1s ease-in-out infinite;
  }
  @keyframes progress-slide {
    from {
      transform: translateX(-100%);
    }
    to {
      transform: translateX(290%);
    }
  }
  .progress-step {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    margin-top: 8px;
    font-size: 12px;
    color: var(--muted);
  }
  .count {
    font-variant-numeric: tabular-nums;
  }

  /* fingers: controls at least about 44 px */
  @media (pointer: coarse) {
    header button,
    header select {
      min-height: 40px;
    }
    .zoom button {
      min-width: 44px;
      min-height: 44px;
      font-size: 18px;
    }
    .zoom button.level {
      min-width: 64px;
      font-size: 13px;
    }
  }
  /* tablets in portrait and phones: the chain gets the whole width; the device grid and the writes open
     in a panel over its lower part */
  @media (max-width: 900px) {
    main {
      grid-template-columns: minmax(0, 1fr);
      position: relative;
    }
    aside {
      display: none;
      position: absolute;
      left: 0;
      right: 0;
      bottom: 0;
      max-height: 60%;
      z-index: 8;
      border-left: 0;
      border-top: 1px solid var(--tile-border);
      box-shadow: 0 -10px 30px rgb(0 0 0 / 0.45);
    }
    aside.open {
      display: block;
    }
    .panel-toggle {
      display: inline-block;
    }
    .panel-close {
      display: block;
      float: right;
      min-width: 40px;
      min-height: 40px;
      font-size: 18px;
    }
    .brand span,
    .preset .dim {
      display: none;
    }
    header {
      flex-wrap: wrap;
      padding: 8px 10px;
    }
  }
  /* phones: the preset menu on its own row, the rest on one row under it */
  @media (max-width: 600px) {
    footer,
    .brand,
    .turn-label {
      display: none;
    }
    header select {
      flex: 1 1 100%;
    }
    .preset {
      flex: 1 1 0;
    }
    .pname {
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .spacer {
      display: none;
    }
    .turn-icon {
      margin-right: 0;
      font-size: 17px;
    }
  }
</style>
