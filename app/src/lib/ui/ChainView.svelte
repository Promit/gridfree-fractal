<script lang="ts">
  import type { Layout } from '../model/layout';
  import type { BlockInfo, Chain, Edge } from '../model/types';
  import type { ChainAction } from './actions';
  import { familyColor } from './families';
  import { realEdge, type Gap } from '../model/gaps';
  import type { MovePlan, MoveTarget } from '../model/move';

  interface Props {
    layout: Layout;
    chain: Chain;
    catalog: BlockInfo[];
    canEdit: boolean;
    highlight?: number | null;
    /** A block that is not there yet: drawn as a dashed placeholder where it will go. */
    ghost?: number | null;
    /** Shunts in the chain (grid columns that only carry a wire), drawn as dashed tiles. */
    gaps?: Map<number, Gap>;
    /** Whether an add-a-block action fits on the device grid; its button is hidden when not. */
    canAdd?: (a: ChainAction) => boolean;
    /** Room available; the view zooms out (to 72%) to fit it before it scrolls. */
    fit?: { width: number; height: number };
    /** How far zoomed in, relative to that fitted size: 1 is all the way out. */
    zoom?: number;
    /** Out: the fitted size's scale (zoom 1), so the zoom can be shown and capped in real terms. */
    fitScale?: number;
    /** Where a block can be dragged to, worked out when a drag starts. No dragging without it. */
    moveOptions?: (block: number) => MovePlan[];
    /** The selected block, drawn outlined. A click on a block selects it (no unlock needed), Esc clears it. */
    selected?: number | null;
    onselect?: (block: number | null) => void;
    onaction: (action: ChainAction, at: { x: number; y: number }) => void;
  }
  let { layout, chain, catalog, canEdit, highlight = $bindable(null), ghost = null, gaps = new Map(), canAdd = () => true, fit, zoom = 1, fitScale = $bindable(1), moveOptions, selected = null, onselect, onaction }: Props = $props();

  const CW = 196; // column pitch
  const CH = 124; // row pitch
  const BW = 152; // block tile
  const BH = 88;
  const PAD = 48;
  const K = (CW - BW) / 2; // half the gap between two tiles: lane changes curve inside it

  const px = (x: number) => PAD + x * CW + CW / 2;
  const py = (y: number) => PAD + y * CH + CH / 2;
  const width = $derived(PAD * 2 + layout.width * CW);
  const height = $derived(PAD * 2 + layout.height * CH);
  const fitted = $derived(fit && fit.width > 0 ? Math.max(0.72, Math.min(1, fit.width / width, fit.height / height)) : 1);
  const scale = $derived(fitted * zoom);
  $effect(() => {
    fitScale = fitted;
  });

  const info = (id: number) => catalog.find((b) => b.effectId === id);
  const blockById = $derived(new Map(chain.blocks.map((b) => [b.id, b])));
  const hasIn = (id: number) => chain.edges.some((e) => e.to === id);
  const hasOut = (id: number) => chain.edges.some((e) => e.from === id);

  function pathD(points: [number, number][]): string {
    const P = points.map(([x, y]) => [px(x), py(y)] as const);
    let d = `M${P[0][0]},${P[0][1]}`;
    for (let i = 1; i < P.length; i++) {
      const [x, y] = P[i];
      const next = P[i + 1];
      if (next && next[0] === x && next[1] !== y) {
        // a lane change at x: an S-curve from K before it to K after it, instead of a corner
        d += ` L${x - K},${y} C${x},${y} ${x},${next[1]} ${x + K},${next[1]}`;
        i++;
      } else d += ` L${x},${y}`;
    }
    return d;
  }

  // Hover state for connections and blocks. Leaving starts a grace period instead of hiding at
  // once, so the pointer can travel to a button without the buttons vanishing on the way.
  const GRACE = 450;
  let hoverEdge = $state<number | null>(null);
  let hoverBlock = $state<number | null>(null);
  let edgeTimer: ReturnType<typeof setTimeout> | undefined;
  let blockTimer: ReturnType<typeof setTimeout> | undefined;
  const enterEdge = (i: number) => {
    clearTimeout(edgeTimer);
    hoverEdge = i;
    hoverBlock = null;
  };
  const leaveEdge = () => {
    clearTimeout(edgeTimer);
    edgeTimer = setTimeout(() => (hoverEdge = null), GRACE);
  };
  const enterBlock = (id: number) => {
    clearTimeout(blockTimer);
    hoverBlock = id;
    highlight = id;
    hoverEdge = null;
  };
  const leaveBlock = () => {
    clearTimeout(blockTimer);
    highlight = null;
    blockTimer = setTimeout(() => (hoverBlock = null), GRACE);
  };

  // Slots stacked in one column of the view (neighbouring lanes, same grid columns) are drawn as
  // one tile, and its × closes them together.
  const slotGroups = $derived.by(() => {
    const ns = [...layout.nodes.values()].filter((n) => gaps.has(n.id)).sort((a, b) => a.x - b.x || a.y - b.y);
    const groups: { key: number; x: number; y0: number; y1: number; slots: Gap[] }[] = [];
    for (const n of ns) {
      const g = gaps.get(n.id)!;
      const last = groups.at(-1);
      const lg = last?.slots[0];
      if (last && lg && last.x === n.x && n.y === last.y1 + 1 && lg.pos.col === g.pos.col && lg.count === g.count) {
        last.y1 = n.y;
        last.slots.push(g);
      } else groups.push({ key: n.id, x: n.x, y0: n.y, y1: n.y, slots: [g] });
    }
    return groups;
  });
  const span = (a: number, b: number) => (a === b ? `${a}` : `${a}–${b}`);

  const nameOf = (id: number) => chain.blocks.find((b) => b.id === id)?.name ?? `#${id}`;
  const isGhostEdge = (e: Edge) => ghost !== null && (e.from === ghost || e.to === ghost);
  /** The piece out of a shunt that several inputs run through: it is all of theirs, so no one connection's actions. */
  const isSharedEdge = (e: Edge) => (gaps.get(e.from)?.froms.length ?? 0) > 1;
  const edgeLit = (e: Edge, i: number) => hoverEdge === i || (highlight !== null && (e.from === highlight || e.to === highlight));

  function act(a: ChainAction, ev: MouseEvent) {
    ev.stopPropagation();
    hoverEdge = null;
    hoverBlock = null;
    onaction(a, { x: ev.clientX, y: ev.clientY });
  }

  // Drag from a block's port onto another block to connect them. The output port (right edge)
  // draws a connection forward from this block; the input port (left edge) draws one backward,
  // from the block it is dropped on into this one.
  let canvas: HTMLDivElement;
  let drag = $state<{ id: number; dir: 1 | -1; x: number; y: number } | null>(null);
  function startDrag(id: number, dir: 1 | -1, ev: PointerEvent) {
    ev.stopPropagation();
    ev.preventDefault();
    const r = canvas.getBoundingClientRect();
    drag = { id, dir, x: (ev.clientX - r.left) / scale, y: (ev.clientY - r.top) / scale };
    window.addEventListener('pointermove', moveDrag);
    window.addEventListener('pointerup', endDrag, { once: true });
  }
  function moveDrag(ev: PointerEvent) {
    if (!drag) return;
    const r = canvas.getBoundingClientRect();
    drag = { ...drag, x: (ev.clientX - r.left) / scale, y: (ev.clientY - r.top) / scale };
    edgeScroll(ev, moveDrag);
  }
  function endDrag(ev: PointerEvent) {
    window.removeEventListener('pointermove', moveDrag);
    stopEdgeScroll();
    const d = drag;
    drag = null;
    const target = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-block]');
    const other = target ? Number(target.dataset.block) : null;
    if (!d || other === null || other === d.id) return;
    const [from, to] = d.dir === 1 ? [d.id, other] : [other, d.id];
    onaction({ kind: 'connect', from, to }, { x: ev.clientX, y: ev.clientY });
  }

  // While a connection or a block is dragged near an edge of the scrolling area (zoomed in, say), the
  // view scrolls that way, faster the closer the pointer is, and the drag follows as if the pointer moved.
  const EDGE = 48;
  let edge: { ev: PointerEvent; handler: (ev: PointerEvent) => void; frame: number } | null = null;
  function edgeScroll(ev: PointerEvent, handler: (ev: PointerEvent) => void) {
    if (edge) {
      edge.ev = ev;
      return;
    }
    edge = { ev, handler, frame: requestAnimationFrame(edgeStep) };
  }
  function edgeStep() {
    if (!edge) return;
    const scroller = canvas?.parentElement;
    if (!scroller) return stopEdgeScroll();
    const r = scroller.getBoundingClientRect();
    const { clientX: x, clientY: y } = edge.ev;
    const speed = (into: number) => (into > 0 ? Math.min(1, into / EDGE) * 16 : 0);
    const dx = speed(r.left + EDGE - x) * -1 + speed(x - (r.right - EDGE));
    const dy = speed(r.top + EDGE - y) * -1 + speed(y - (r.bottom - EDGE));
    const before = [scroller.scrollLeft, scroller.scrollTop];
    if (dx || dy) scroller.scrollBy(dx, dy);
    if (scroller.scrollLeft !== before[0] || scroller.scrollTop !== before[1]) edge.handler(edge.ev);
    if (edge) edge.frame = requestAnimationFrame(edgeStep);
  }
  function stopEdgeScroll() {
    if (edge) cancelAnimationFrame(edge.frame);
    edge = null;
  }

  // Drag a block by its body to move it. Once the pointer has gone a few pixels, every drop the
  // block can take is shown as a dashed target: a dot on a connection (splice it in there), a bar
  // beside a free end (splice it before/after), a bar above or below a block (move to that free
  // cell), a shunt (move into it), or another block (swap the two). Drops that can't be done
  // are not shown. The target under the pointer says what it will do.
  type Okay = MovePlan & { ok: true };
  let press: { id: number; x: number; y: number; at: { x: number; y: number } } | null = null;
  let move = $state<{ id: number; x: number; y: number; dx: number; dy: number; options: Okay[]; hover: number | null } | null>(null);
  const toCanvas = (ev: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    return { x: (ev.clientX - r.left) / scale, y: (ev.clientY - r.top) / scale };
  };
  // A press that ends without moving is a click: it selects the block. Only an unlocked preset drags.
  function pressBlock(id: number, ev: PointerEvent) {
    if (ev.button !== 0 || (ev.target as HTMLElement).closest('.b, .port')) return;
    press = { id, x: ev.clientX, y: ev.clientY, at: toCanvas(ev) };
    window.addEventListener('pointermove', pressMove);
    window.addEventListener('pointerup', pressUp, { once: true });
  }
  function pressMove(ev: PointerEvent) {
    if (!press) return;
    const at = toCanvas(ev);
    let m = move;
    if (!m) {
      if (!canEdit || !moveOptions) return;
      const n = layout.nodes.get(press.id);
      if (!n || Math.hypot(ev.clientX - press.x, ev.clientY - press.y) < 6) return;
      const options = (moveOptions?.(press.id) ?? []).filter((p): p is Okay => p.ok);
      // keep the tile where it was grabbed, relative to the pointer
      m = { id: press.id, x: at.x, y: at.y, dx: press.at.x - px(n.x), dy: press.at.y - py(n.y), options, hover: null };
      hoverBlock = null;
      hoverEdge = null;
      highlight = null;
    }
    const hit = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-target]');
    move = { ...m, x: at.x, y: at.y, hover: hit ? Number(hit.dataset.target) : null };
    edgeScroll(ev, pressMove);
  }
  function endMove() {
    window.removeEventListener('pointermove', pressMove);
    window.removeEventListener('pointerup', pressUp);
    stopEdgeScroll();
    press = null;
    move = null;
  }
  function pressUp(ev: PointerEvent) {
    const m = move;
    const p = press;
    endMove();
    if (!m) {
      if (p) onselect?.(p.id);
      return;
    }
    if (m.hover === null) return;
    onaction({ kind: 'move', block: m.id, target: m.options[m.hover].target }, { x: ev.clientX, y: ev.clientY });
  }
  function keydown(ev: KeyboardEvent) {
    if (ev.key !== 'Escape' || ev.defaultPrevented) return;
    if (move || press) endMove();
    else onselect?.(null);
  }

  const BAR = 14; // thickness of a bar target
  const GAP = 3; // between a bar and the tile it hugs
  const DOT = 30;
  type TargetBox = { i: number; left: number; top: number; w: number; h: number; shape: 'dot' | 'bar' | 'slot' | 'swap' };
  function boxFor(t: MoveTarget, i: number): TargetBox | null {
    const tile = (id: number) => {
      const n = layout.nodes.get(id);
      return n ? { l: px(n.x) - BW / 2, t: py(n.y) - BH / 2 } : null;
    };
    if (t.kind === 'insert') {
      // the wire for that connection; one through a slot is two pieces, either will do
      const es = layout.edges.filter((e) => {
        const r = realEdge(e, gaps);
        return r.from === t.edge.from && r.to === t.edge.to;
      });
      const e = es.find((x) => !gaps.has(x.from) && !gaps.has(x.to)) ?? es[0];
      return e ? { i, left: px(e.mid[0]) - DOT / 2, top: py(e.mid[1]) - DOT / 2, w: DOT, h: DOT, shape: 'dot' } : null;
    }
    if (t.kind === 'before' || t.kind === 'after') {
      const b = tile(t.block);
      return b ? { i, left: t.kind === 'before' ? b.l - GAP - BAR : b.l + BW + GAP, top: b.t, w: BAR, h: BH, shape: 'bar' } : null;
    }
    if (t.kind === 'swap') {
      const b = tile(t.block);
      return b ? { i, left: b.l, top: b.t, w: BW, h: BH, shape: 'swap' } : null;
    }
    if (t.beside) {
      const b = tile(t.beside.block);
      return b ? { i, left: b.l, top: t.beside.dir < 0 ? b.t - GAP - BAR : b.t + BH + GAP, w: BW, h: BAR, shape: 'bar' } : null;
    }
    if (t.slot !== undefined) {
      const b = tile(t.slot);
      return b ? { i, left: b.l, top: b.t, w: BW, h: BH, shape: 'slot' } : null;
    }
    return null;
  }
  const targets = $derived(move ? move.options.map((p, i) => boxFor(p.target, i)).filter((b): b is TargetBox => b !== null) : []);
  const hovered = $derived(move && move.hover !== null ? move.options[move.hover] : null);
</script>

<svelte:window onkeydown={keydown} />

<div class="canvas" class:moving={move !== null} bind:this={canvas} style:width="{width}px" style:height="{height}px" style:zoom={scale}>
  {#if chain.blocks.length === 0}
    <div class="empty">
      <p>This preset has no blocks.</p>
      {#if canEdit}
        <button class="primary" onclick={(e) => act({ kind: 'seed' }, e)}>Start with Input → Output</button>
      {/if}
    </div>
  {/if}

  <svg {width} {height} class="wires">
    {#each layout.edges as e, i (`${e.from}>${e.to}`)}
      {@const d = pathD(e.points)}
      <path {d} class="wire" class:lit={edgeLit(e, i)} class:ghost={isGhostEdge(e)} />
      {#if !isGhostEdge(e) && !isSharedEdge(e)}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <path
          {d}
          class="hit"
          onmouseenter={() => enterEdge(i)}
          onmouseleave={leaveEdge}
          oncontextmenu={(ev) => {
            if (!canEdit) return;
            ev.preventDefault();
            act({ kind: 'disconnect', edge: realEdge(e, gaps) }, ev);
          }}
        />
      {/if}
    {/each}
    {#if drag}
      {@const a = layout.nodes.get(drag.id)}
      {#if a}
        <path d="M{px(a.x) + (drag.dir * BW) / 2},{py(a.y)} L{drag.x},{drag.y}" class="wire dragging" />
      {/if}
    {/if}
  </svg>

  {#each [...layout.nodes.values()] as n (n.id)}
    {@const b = blockById.get(n.id)}
    {@const bi = info(n.id)}
    {#if gaps.has(n.id)}
      <!-- slots are drawn below, merged where they stack -->
    {:else if b && n.id === ghost}
      <div class="block ghost" style:left="{px(n.x) - BW / 2}px" style:top="{py(n.y) - BH / 2}px" style:width="{BW}px" style:height="{BH}px">
        <div class="title">New block</div>
        <div class="sub">goes here</div>
      </div>
    {:else if b}
      {@const loose = !hasIn(n.id) && !hasOut(n.id)}
      {@const hovered = canEdit && hoverBlock === n.id && !drag && !move}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="block"
        class:hot={highlight === n.id}
        class:loose
        class:grab={canEdit && !!moveOptions}
        class:lifted={move?.id === n.id}
        class:selected={selected === n.id}
        data-block={n.id}
        style:left="{px(n.x) - BW / 2}px"
        style:top="{py(n.y) - BH / 2}px"
        style:width="{BW}px"
        style:height="{BH}px"
        style:--fam={familyColor(b.family)}
        onmouseenter={() => !move && enterBlock(n.id)}
        onmouseleave={leaveBlock}
        onpointerdown={(ev) => pressBlock(n.id, ev)}
        ondblclick={(ev) => {
          // the same as its ⇄ button: change it to another block
          if (!canEdit || drag || move || (ev.target as HTMLElement).closest('.b, .port')) return;
          act({ kind: 'replace', block: n.id }, ev);
        }}
      >
        <div class="title">{bi?.label ?? b.name.replace(/\s*\d+$/, '')}</div>
        <div class="sub">
          {#if bi && bi.instance > 0}<span class="inst">{bi.instance}</span>{/if}
          {#if b.pos}<span class="pos">r{b.pos.row + 1}c{b.pos.col + 1}</span>{/if}
          {#if loose}<span class="tag">not connected</span>{/if}
        </div>
        {#if hovered}
          {@const above: ChainAction = { kind: 'parallel', block: n.id, dir: -1 }}
          {@const below: ChainAction = { kind: 'parallel', block: n.id, dir: 1 }}
          {@const before: ChainAction = { kind: 'before', block: n.id }}
          {@const after: ChainAction = { kind: 'after', block: n.id }}
          {#if canAdd(above)}
            <button class="b add above" title="Add a block in parallel, above" onclick={(ev) => act(above, ev)}>+</button>
          {/if}
          {#if canAdd(below)}
            <button class="b add below" title="Add a block in parallel, below" onclick={(ev) => act(below, ev)}>+</button>
          {/if}
          {#if !hasIn(n.id) && canAdd(before)}
            <button class="b add before" title="Insert a block before" onclick={(ev) => act(before, ev)}>+</button>
          {/if}
          {#if !hasOut(n.id) && canAdd(after)}
            <button class="b add after" title="Insert a block after" onclick={(ev) => act(after, ev)}>+</button>
          {/if}
          <button class="b change" title="Change to another block, in the same cell with the same connections" onclick={(ev) => act({ kind: 'replace', block: n.id }, ev)}>⇄</button>
          <button class="b remove" title="Remove block" onclick={(ev) => act({ kind: 'remove', block: n.id }, ev)}>×</button>
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="port in" title="Drag onto a block to connect it into this one" onpointerdown={(ev) => startDrag(n.id, -1, ev)}></div>
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="port out" title="Drag onto a block to connect this one into it" onpointerdown={(ev) => startDrag(n.id, 1, ev)}></div>
        {/if}
      </div>
    {/if}
  {/each}

  {#each slotGroups as sg (sg.key)}
    {@const total = sg.slots.reduce((t, g) => t + g.count, 0)}
    <!-- the label counts columns only: a stacked tile is already as tall as its rows (and stacked ones span the same columns) -->
    {@const wide = sg.slots[0].count}
    {@const rows = sg.slots.map((g) => g.pos.row + 1)}
    {@const c0 = sg.slots[0].pos.col + 1}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="block slot"
      style:left="{px(sg.x) - BW / 2}px"
      style:top="{py(sg.y0) - BH / 2}px"
      style:width="{BW}px"
      style:height="{py(sg.y1) - py(sg.y0) + BH}px"
      onmouseenter={() => enterBlock(sg.key)}
      onmouseleave={leaveBlock}
    >
      <div class="title">{wide === 1 ? 'Shunt' : `${wide} shunts`}</div>
      <div class="sub">
        <span class="pos">{rows.map((r) => 'r' + r).join(', ')} c{span(c0, c0 + sg.slots[0].count - 1)}</span>
      </div>
      <!-- one lane per shunt row: where a connection drag can be dropped, with that row's ports.
           Out of a shunt: what runs through it goes on to the block too. Into it: on to its block. -->
      {#each sg.slots as g (g.id)}
        <div class="lane" data-block={g.id} style:top="{py(layout.nodes.get(g.id)?.y ?? sg.y0) - py(sg.y0) - 2}px" style:height="{BH}px">
          {#if canEdit && hoverBlock === sg.key && !drag && !move}
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div class="port in" title="Drag onto a block to feed it into this shunt, on to {nameOf(g.to)}" onpointerdown={(ev) => startDrag(g.id, -1, ev)}></div>
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div class="port out" title="Drag onto a block to send what runs through this shunt to it too" onpointerdown={(ev) => startDrag(g.id, 1, ev)}></div>
          {/if}
        </div>
      {/each}
      {#if canEdit && hoverBlock === sg.key && !drag && !move}
        <!-- the wire's own adds, aimed at this shunt's cell or the cell right above or below it;
             a stacked tile gets a + on each of its rows, and the branches on its outer ones -->
        {#each sg.slots as g, k (g.id)}
          {@const fill: ChainAction = { kind: 'shunt', froms: g.froms, to: g.to, dir: 0, at: g.pos }}
          {@const up: ChainAction = { kind: 'shunt', froms: g.froms, to: g.to, dir: -1, at: { row: g.pos.row - 1, col: g.pos.col } }}
          {@const down: ChainAction = { kind: 'shunt', froms: g.froms, to: g.to, dir: 1, at: { row: g.pos.row + 1, col: g.pos.col } }}
          {@const mid = py(layout.nodes.get(g.id)?.y ?? sg.y0) - py(sg.y0) + BH / 2}
          {#if canAdd(fill)}
            <button class="b add fill" style:top="{mid - 12}px" title="Insert a block in this shunt" onclick={(ev) => act(fill, ev)}>+</button>
          {/if}
          {#if k === 0 && canAdd(up)}
            <button class="b add above" title="Add a parallel branch above" onclick={(ev) => act(up, ev)}>+</button>
          {/if}
          {#if k === sg.slots.length - 1 && canAdd(down)}
            <button class="b add below" title="Add a parallel branch below" onclick={(ev) => act(down, ev)}>+</button>
          {/if}
        {/each}
        <button
          class="b remove"
          title="Close up {total === 1 ? 'this shunt' : 'these shunts'}, moving as few blocks as possible"
          onclick={(ev) => act({ kind: 'closeGap', gaps: sg.slots.map((g) => g.id) }, ev)}>×</button
        >
      {/if}
    </div>
  {/each}

  {#if canEdit && hoverEdge !== null && layout.edges[hoverEdge] && !drag && !move}
    {@const e = layout.edges[hoverEdge]}
    {@const edge = realEdge(e, gaps)}
    {@const up: ChainAction = { kind: 'branch', edge, dir: -1 }}
    {@const ins: ChainAction = { kind: 'insert', edge }}
    {@const down: ChainAction = { kind: 'branch', edge, dir: 1 }}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="edge-bar" style:left="{px(e.mid[0])}px" style:top="{py(e.mid[1])}px" onmouseenter={() => enterEdge(hoverEdge!)} onmouseleave={leaveEdge}>
      {#if canAdd(up)}<button class="h" title="Add a parallel branch above" onclick={(ev) => act(up, ev)}>↑</button>{/if}
      {#if canAdd(ins)}<button class="h insert" title="Insert a block here" onclick={(ev) => act(ins, ev)}>+</button>{/if}
      {#if canAdd(down)}<button class="h" title="Add a parallel branch below" onclick={(ev) => act(down, ev)}>↓</button>{/if}
      <button class="h cut" title="Remove this connection" onclick={(ev) => act({ kind: 'disconnect', edge }, ev)}>×</button>
    </div>
  {/if}

  {#if move}
    {#each targets as t (t.i)}
      <div
        class="target {t.shape}"
        class:on={move.hover === t.i}
        data-target={t.i}
        style:left="{t.left}px"
        style:top="{t.top}px"
        style:width="{t.w}px"
        style:height="{t.h}px"
      ></div>
    {/each}
    {@const mb = blockById.get(move.id)}
    {@const mi = info(move.id)}
    {#if mb}
      <div
        class="block floating"
        style:left="{move.x - move.dx - BW / 2}px"
        style:top="{move.y - move.dy - BH / 2}px"
        style:width="{BW}px"
        style:height="{BH}px"
        style:--fam={familyColor(mb.family)}
      >
        <div class="title">{mi?.label ?? mb.name.replace(/s*d+$/, '')}</div>
        <div class="sub">{targets.length ? 'drop on a dashed target' : 'nowhere to move it'}</div>
      </div>
    {/if}
    {#if hovered}
      <!-- text at its normal size whatever the zoom, by the pointer -->
      <div class="drop-label" style:zoom={1 / scale} style:left="{(move.x + 18) * scale}px" style:top="{(move.y + 22) * scale}px">
        <div>{hovered.label}</div>
        <div class="dim">
          {hovered.moved.length > 1 ? `${hovered.moved.length} blocks move: you'll be asked first` : 'only this block moves'}
        </div>
      </div>
    {/if}
  {/if}
</div>

<style>
  .canvas {
    position: relative;
    margin: 0 auto;
  }
  .wires {
    position: absolute;
    inset: 0;
  }
  .wire {
    fill: none;
    stroke: var(--wire);
    stroke-width: 3;
    stroke-linecap: round;
    transition: stroke 0.12s;
  }
  .wire.lit {
    stroke: var(--wire-lit);
  }
  .wire.dragging,
  .wire.ghost {
    stroke: var(--accent);
    stroke-dasharray: 6 5;
  }
  .hit {
    fill: none;
    stroke: transparent;
    stroke-width: 34;
    pointer-events: stroke;
    cursor: pointer;
  }
  .block {
    position: absolute;
    box-sizing: border-box;
    border-radius: 10px;
    background: var(--tile);
    border: 1px solid var(--tile-border);
    border-top: 5px solid var(--fam);
    padding: 12px 14px;
    transition:
      left 0.28s ease,
      top 0.28s ease,
      box-shadow 0.12s;
    user-select: none;
  }
  .block.hot {
    box-shadow:
      0 0 0 2px var(--fam),
      0 6px 18px rgba(0, 0, 0, 0.45);
  }
  .block.loose {
    opacity: 0.85;
  }
  .block.selected {
    border-color: var(--accent);
    box-shadow:
      0 0 0 2px var(--accent),
      0 0 0 6px color-mix(in srgb, var(--accent) 25%, transparent),
      0 6px 18px rgba(0, 0, 0, 0.45);
  }
  .block.slot {
    background: transparent;
    border: 2px dashed var(--tile-border);
    color: var(--muted);
  }
  .block.slot .title {
    font-weight: 500;
  }
  .lane {
    position: absolute;
    left: -1px;
    right: -1px;
  }
  .block.ghost {
    background: color-mix(in srgb, var(--accent) 8%, transparent);
    border: 2px dashed var(--accent);
    color: var(--accent);
    animation: ghost-in 0.2s ease;
  }
  @keyframes ghost-in {
    from {
      opacity: 0;
    }
  }
  .title {
    font-weight: 600;
    font-size: 15px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    padding-right: 18px;
  }
  .sub {
    display: flex;
    gap: 6px;
    align-items: center;
    margin-top: 6px;
    font-size: 11px;
    color: var(--muted);
  }
  .ghost .sub {
    color: inherit;
    opacity: 0.8;
  }
  .inst {
    background: color-mix(in srgb, var(--fam) 30%, transparent);
    color: var(--text);
    border-radius: 4px;
    padding: 0 5px;
  }
  .pos {
    font-family: ui-monospace, monospace;
    font-size: 10px;
    opacity: 0.7;
  }
  .tag {
    white-space: nowrap;
    font-size: 10px;
    border: 1px solid var(--tile-border);
    border-radius: 4px;
    padding: 0 4px;
  }
  .b,
  .h {
    width: 24px;
    height: 24px;
    border-radius: 50%;
    border: 1px solid var(--accent);
    background: var(--bg);
    color: var(--accent);
    font-size: 15px;
    line-height: 1;
    padding: 0;
    cursor: pointer;
    display: grid;
    place-items: center;
  }
  .b:hover,
  .h:hover {
    background: var(--accent);
    color: var(--bg);
  }
  /* block buttons sit just inside the tile, on the side they act on */
  .b {
    position: absolute;
    z-index: 1; /* above the ports' grab areas */
  }
  .add.above {
    left: calc(50% - 12px);
    top: 3px;
  }
  .add.below {
    left: calc(50% - 12px);
    bottom: 4px;
  }
  .add.before {
    left: 5px;
    bottom: 4px;
  }
  .add.fill {
    left: calc(50% - 12px);
  }
  .add.after {
    right: 5px;
    bottom: 4px;
  }
  .remove {
    right: 5px;
    top: 4px;
    width: 20px;
    height: 20px;
    font-size: 13px;
    border-color: var(--danger);
    color: var(--danger);
  }
  .remove:hover {
    background: var(--danger);
  }
  .change {
    right: 29px;
    top: 4px;
    width: 20px;
    height: 20px;
    font-size: 12px;
  }
  /* connection ports: on the left and right edges, where wires meet the tile */
  .port {
    position: absolute;
    top: calc(50% - 9px);
    width: 18px;
    height: 18px;
    box-sizing: border-box;
    border-radius: 50%;
    background: var(--accent);
    border: 3px solid var(--bg);
    cursor: crosshair;
  }
  /* a grab area well beyond the dot, reaching out over the wire more than into the tile, so the
     pointer doesn't slip off onto the wire's own hover */
  .port::before {
    content: '';
    position: absolute;
    top: -11px;
    bottom: -11px;
    border-radius: 50%;
  }
  .port.in::before {
    left: -16px;
    right: -6px;
  }
  .port.out::before {
    left: -6px;
    right: -16px;
  }
  .port:hover {
    transform: scale(1.25);
  }
  .port.in {
    left: -10px;
  }
  .port.out {
    right: -10px;
  }
  /* connection toolbar: a pill centred on the wire, above the tiles */
  .edge-bar {
    position: absolute;
    z-index: 2;
    transform: translate(-50%, -50%);
    display: flex;
    gap: 4px;
    padding: 5px;
    border-radius: 18px;
    background: var(--panel);
    border: 1px solid var(--tile-border);
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45);
  }
  .edge-bar::before {
    /* a margin of hover around the pill */
    content: '';
    position: absolute;
    inset: -14px;
    z-index: -1;
  }
  .h.insert {
    font-size: 17px;
  }
  .h.cut {
    border-color: var(--danger);
    color: var(--danger);
  }
  .h.cut:hover {
    background: var(--danger);
    color: var(--bg);
  }
  /* dragging a block */
  .block.grab {
    cursor: grab;
  }
  .moving,
  .moving .block {
    cursor: grabbing;
  }
  .moving .hit {
    pointer-events: none;
  }
  .block.lifted {
    opacity: 0.3;
  }
  .block.floating {
    z-index: 5;
    pointer-events: none;
    transition: none;
    opacity: 0.92;
    box-shadow: 0 12px 28px rgba(0, 0, 0, 0.55);
    transform: rotate(-1.5deg);
  }
  .target {
    position: absolute;
    z-index: 3;
    box-sizing: border-box;
    border: 2px dashed color-mix(in srgb, var(--accent) 70%, transparent);
    background: color-mix(in srgb, var(--accent) 7%, transparent);
    border-radius: 6px;
    transition:
      background 0.1s,
      border-color 0.1s;
  }
  .target::before {
    /* a margin of hit area around thin targets */
    content: '';
    position: absolute;
    inset: -7px;
  }
  .target.dot {
    border-radius: 50%;
    background: var(--bg);
  }
  .target.slot::before,
  .target.swap::before {
    inset: 0;
  }
  .target.swap {
    border-radius: 10px;
    background: transparent;
    border-color: color-mix(in srgb, var(--accent) 35%, transparent);
  }
  .target.on {
    border-style: solid;
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 30%, transparent);
  }
  .target.swap.on {
    background: color-mix(in srgb, var(--accent) 14%, transparent);
  }
  .drop-label {
    position: absolute;
    z-index: 6;
    pointer-events: none;
    max-width: 280px;
    padding: 6px 9px;
    border-radius: 6px;
    background: var(--panel);
    border: 1px solid var(--accent);
    font-size: 12px;
    line-height: 1.4;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45);
  }
  .drop-label .dim {
    color: var(--muted);
    font-size: 11px;
  }
  .empty {
    position: absolute;
    inset: 0;
    display: grid;
    place-content: center;
    gap: 12px;
    text-align: center;
    color: var(--muted);
  }
</style>
