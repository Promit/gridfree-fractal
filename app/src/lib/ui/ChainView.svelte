<script lang="ts">
  import type { Layout } from '../model/layout';
  import type { BlockInfo, Chain, Edge } from '../model/types';
  import type { ChainAction } from './actions';
  import { familyColor } from './families';
  import { realEdge, type Gap } from '../model/gaps';
  import type { MovePlan, MoveTarget } from '../model/move';
  import type { BigMove } from './bigMove';
  import { feedbackLinks } from '../model/feedback';

  interface Props {
    layout: Layout;
    chain: Chain;
    catalog: BlockInfo[];
    canEdit: boolean;
    highlight?: number | null;
    /** A block that is not there yet: drawn as a dashed placeholder where it will go. */
    ghost?: number | null;
    /** The placeholder's add only fits by moving other blocks out of the way: drawn yellow, like its button. */
    ghostBig?: BigMove | null;
    /** Shunts in the chain (grid columns that only carry a wire), drawn as dashed tiles. */
    gaps?: Map<number, Gap>;
    /** Whether an add-a-block action fits on the device grid (null: no, and its button is hidden), and
     *  whether only by moving other blocks out of the way (`big`: its button is yellow, with a tip). */
    canAdd?: (a: ChainAction) => { big: BigMove | null } | null;
    /** Room available; the view zooms out (to 72%) to fit it before it scrolls. */
    fit?: { width: number; height: number };
    /** How far zoomed in, relative to that fitted size: 1 is all the way out. */
    zoom?: number;
    /** Out: the fitted size's scale (zoom 1), so the zoom can be shown and capped in real terms. */
    fitScale?: number;
    /** Where a block can be dragged to, worked out when a drag starts. No dragging without it. A drop
     *  with `big` only fits by moving other blocks out of the way: its target is yellow, with a tip. */
    moveOptions?: (block: number) => (MovePlan & { big?: BigMove | null })[];
    /** The selected block, drawn outlined. A click on a block selects it (no unlock needed), Esc clears it. */
    selected?: number | null;
    onselect?: (block: number | null) => void;
    onaction: (action: ChainAction, at: { x: number; y: number }) => void;
    /** Drawn turned: the chain runs top to bottom and its parallel lanes sit side by side. */
    vertical?: boolean;
    /** The last input was a finger: a block's tools show when it is selected (not on hover), as a bar of
     *  full-size buttons, and a connection's when it is tapped. */
    touch?: boolean;
  }
  let { layout, chain, catalog, canEdit, highlight = $bindable(null), ghost = null, ghostBig = null, gaps = new Map(), canAdd = () => ({ big: null }), fit, zoom = 1, fitScale = $bindable(1), moveOptions, selected = null, onselect, onaction, vertical = false, touch = false }: Props = $props();

  // The layout is in flow steps (x, along the chain) and lanes (y, across it). Drawn sideways, flow runs
  // left to right and lanes top to bottom; drawn turned, flow runs top to bottom and lanes left to right.
  // Tiles stay upright either way.
  const BW = 152; // block tile
  const BH = 88;
  const PAD = 48;
  const F = $derived(vertical ? 132 : 196); // flow pitch
  const L = $derived(vertical ? 184 : 124); // lane pitch
  const K = $derived((F - (vertical ? BH : BW)) / 2); // half the gap between two tiles along the flow: lane changes curve inside it
  const fpos = (x: number) => PAD + x * F + F / 2;
  const lpos = (y: number) => PAD + y * L + L / 2;
  /** Canvas position of a layout point. */
  const at = (x: number, y: number): [number, number] => (vertical ? [lpos(y), fpos(x)] : [fpos(x), lpos(y)]);
  const cx = (n: { x: number; y: number }) => at(n.x, n.y)[0];
  const cy = (n: { x: number; y: number }) => at(n.x, n.y)[1];
  const width = $derived(PAD * 2 + (vertical ? layout.height * L : layout.width * F));
  const height = $derived(PAD * 2 + (vertical ? layout.width * F : layout.height * L));
  /** Screen words for a lane step (-1 or +1): which side of something a parallel lane lies. */
  const sideWord = (dir: number) => (vertical ? (dir < 0 ? 'left' : 'right') : dir < 0 ? 'above' : 'below');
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
    // worked out along the flow (f) and across it (l), then laid down whichever way the view runs
    const P = points.map(([x, y]) => [fpos(x), lpos(y)] as const);
    const m = (f: number, l: number) => (vertical ? `${l},${f}` : `${f},${l}`);
    let d = `M${m(P[0][0], P[0][1])}`;
    for (let i = 1; i < P.length; i++) {
      const [f, l] = P[i];
      const next = P[i + 1];
      if (next && next[0] === f && next[1] !== l) {
        // a lane change at f: an S-curve from K before it to K after it, instead of a corner
        d += ` L${m(f - K, l)} C${m(f, l)} ${m(f, next[1])} ${m(f + K, next[1])}`;
        i++;
      } else d += ` L${m(f, l)}`;
    }
    return d;
  }

  /** A wire through corner points (flow, lane), with the corners rounded off. */
  function roundedD(pts: [number, number][], r: number): string {
    const m = (f: number, l: number) => (vertical ? `${l},${f}` : `${f},${l}`);
    let d = `M${m(...pts[0])}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const [pf, pl] = pts[i - 1];
      const [f, l] = pts[i];
      const [nf, nl] = pts[i + 1];
      const a = Math.min(r, Math.hypot(f - pf, l - pl) / 2);
      const b = Math.min(r, Math.hypot(nf - f, nl - l) / 2);
      d += ` L${m(f - Math.sign(f - pf) * a, l - Math.sign(l - pl) * a)} Q${m(f, l)} ${m(f + Math.sign(nf - f) * b, l + Math.sign(nl - l) * b)}`;
    }
    return `${d} L${m(...pts[pts.length - 1])}`;
  }

  // Feedback Send N feeds Return N inside the device, with no cable: the way a signal goes back left.
  // Drawn as a loop out of the Send, back along the gap between rows on the Return's side (below it,
  // when both are on one row), and into the Return, so it never runs behind a tile.
  const feedback = $derived(
    feedbackLinks(chain).flatMap((e, k) => {
      const s = layout.nodes.get(e.from);
      const r = layout.nodes.get(e.to);
      if (!s || !r) return [];
      const half = vertical ? BH / 2 : BW / 2;
      const sf = fpos(s.x) + half;
      const rf = fpos(r.x) - half;
      const track = lpos(s.y === r.y ? s.y + 0.5 : s.y + Math.sign(r.y - s.y) * 0.5) + k * 8; // two pairs side by side
      const pts: [number, number][] = [
        [sf, lpos(s.y)],
        [sf + K, lpos(s.y)],
        [sf + K, track],
        [rf - K, track],
        [rf - K, lpos(r.y)],
        [rf, lpos(r.y)]
      ];
      return [{ ...e, d: roundedD(pts, 14) }];
    })
  );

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
  // A finger has no hover: a tap on a connection or a shunt opens its tools (a tap is a click), and they
  // stay until a finger comes down anywhere else. A block's tools follow the selection instead.
  function touchDown(ev: PointerEvent) {
    if (ev.pointerType === 'mouse') return;
    if ((ev.target as HTMLElement).closest('.touchbar, .edge-bar')) return;
    clearTimeout(edgeTimer);
    clearTimeout(blockTimer);
    hoverEdge = null;
    hoverBlock = null;
    highlight = null;
  }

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
  // One finger (or the mouse) drives a drag. Another finger coming down, or the browser taking the
  // touch for itself (pointercancel), calls it off.
  let dragPointer = -1;
  function startDrag(id: number, dir: 1 | -1, ev: PointerEvent) {
    ev.stopPropagation();
    ev.preventDefault();
    const r = canvas.getBoundingClientRect();
    dragPointer = ev.pointerId;
    drag = { id, dir, x: (ev.clientX - r.left) / scale, y: (ev.clientY - r.top) / scale };
    window.addEventListener('pointermove', moveDrag);
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', cancelDrag);
    window.addEventListener('pointerdown', cancelDrag);
  }
  function moveDrag(ev: PointerEvent) {
    if (!drag || ev.pointerId !== dragPointer) return;
    const r = canvas.getBoundingClientRect();
    drag = { ...drag, x: (ev.clientX - r.left) / scale, y: (ev.clientY - r.top) / scale };
    edgeScroll(ev, moveDrag);
  }
  function stopDrag() {
    window.removeEventListener('pointermove', moveDrag);
    window.removeEventListener('pointerup', endDrag);
    window.removeEventListener('pointercancel', cancelDrag);
    window.removeEventListener('pointerdown', cancelDrag);
    stopEdgeScroll();
    dragPointer = -1;
  }
  function cancelDrag(ev: PointerEvent) {
    if (ev.type === 'pointerdown' && ev.pointerId === dragPointer) return;
    stopDrag();
    drag = null;
  }
  function endDrag(ev: PointerEvent) {
    if (ev.pointerId !== dragPointer) return;
    stopDrag();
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
  type Okay = MovePlan & { ok: true; big?: BigMove | null };
  let press: { id: number; pointer: number; x: number; y: number; at: { x: number; y: number }; canMove: boolean } | null = null;
  let move = $state<{ id: number; x: number; y: number; dx: number; dy: number; options: Okay[]; hover: number | null } | null>(null);
  const toCanvas = (ev: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    return { x: (ev.clientX - r.left) / scale, y: (ev.clientY - r.top) / scale };
  };
  // A press that ends without moving is a click: it selects the block. Only an unlocked preset drags.
  // A finger drags only the selected block (tap it first): anywhere else a finger's drag scrolls the view.
  function pressBlock(id: number, ev: PointerEvent) {
    if (ev.button !== 0 || (ev.target as HTMLElement).closest('.b, .port, .touchbar')) return;
    const canMove = ev.pointerType === 'mouse' || selected === id;
    press = { id, pointer: ev.pointerId, x: ev.clientX, y: ev.clientY, at: toCanvas(ev), canMove };
    window.addEventListener('pointermove', pressMove);
    window.addEventListener('pointerup', pressUp);
    window.addEventListener('pointercancel', cancelMove);
    window.addEventListener('pointerdown', cancelMove);
  }
  function pressMove(ev: PointerEvent) {
    if (!press || ev.pointerId !== press.pointer) return;
    const at = toCanvas(ev);
    let m = move;
    if (!m) {
      if (!canEdit || !moveOptions || !press.canMove) return;
      const n = layout.nodes.get(press.id);
      if (!n || Math.hypot(ev.clientX - press.x, ev.clientY - press.y) < 6) return;
      const options = (moveOptions?.(press.id) ?? []).filter((p): p is Okay => p.ok);
      // keep the tile where it was grabbed, relative to the pointer
      m = { id: press.id, x: at.x, y: at.y, dx: press.at.x - cx(n), dy: press.at.y - cy(n), options, hover: null };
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
    window.removeEventListener('pointercancel', cancelMove);
    window.removeEventListener('pointerdown', cancelMove);
    stopEdgeScroll();
    press = null;
    move = null;
  }
  /** The browser took the touch (a scroll), or a second finger came down (a pinch): no click, no move. */
  function cancelMove(ev: PointerEvent) {
    if (ev.type === 'pointerdown' && ev.pointerId === press?.pointer) return;
    endMove();
  }
  function pressUp(ev: PointerEvent) {
    if (ev.pointerId !== press?.pointer) return;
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
  type TargetBox = { i: number; left: number; top: number; w: number; h: number; shape: 'dot' | 'bar' | 'slot' | 'swap'; big?: boolean };
  function boxFor(t: MoveTarget, i: number): TargetBox | null {
    const tile = (id: number) => {
      const n = layout.nodes.get(id);
      return n ? { l: cx(n) - BW / 2, t: cy(n) - BH / 2 } : null;
    };
    // a bar along one side of a tile: before/after it along the flow, or beside it across the lanes
    const flowBar = (b: { l: number; t: number }, after: boolean): Omit<TargetBox, 'i'> =>
      vertical
        ? { left: b.l, top: after ? b.t + BH + GAP : b.t - GAP - BAR, w: BW, h: BAR, shape: 'bar' }
        : { left: after ? b.l + BW + GAP : b.l - GAP - BAR, top: b.t, w: BAR, h: BH, shape: 'bar' };
    const laneBar = (b: { l: number; t: number }, dir: number): Omit<TargetBox, 'i'> =>
      vertical
        ? { left: dir < 0 ? b.l - GAP - BAR : b.l + BW + GAP, top: b.t, w: BAR, h: BH, shape: 'bar' }
        : { left: b.l, top: dir < 0 ? b.t - GAP - BAR : b.t + BH + GAP, w: BW, h: BAR, shape: 'bar' };
    if (t.kind === 'insert') {
      // the wire for that connection; one through a slot is two pieces, either will do
      const es = layout.edges.filter((e) => {
        const r = realEdge(e, gaps);
        return r.from === t.edge.from && r.to === t.edge.to;
      });
      const e = es.find((x) => !gaps.has(x.from) && !gaps.has(x.to)) ?? es[0];
      return e ? { i, left: at(...e.mid)[0] - DOT / 2, top: at(...e.mid)[1] - DOT / 2, w: DOT, h: DOT, shape: 'dot' } : null;
    }
    if (t.kind === 'before' || t.kind === 'after') {
      const b = tile(t.block);
      return b ? { i, ...flowBar(b, t.kind === 'after') } : null;
    }
    if (t.kind === 'swap') {
      const b = tile(t.block);
      return b ? { i, left: b.l, top: b.t, w: BW, h: BH, shape: 'swap' } : null;
    }
    if (t.beside) {
      const b = tile(t.beside.block);
      return b ? { i, ...laneBar(b, t.beside.dir) } : null;
    }
    if (t.slot !== undefined) {
      const b = tile(t.slot);
      return b ? { i, left: b.l, top: b.t, w: BW, h: BH, shape: 'slot' } : null;
    }
    return null;
  }
  // A finger's tools: labelled, full-size buttons in a bar under the selected block (or the tapped shunt),
  // above it when there's no room below. The bar keeps its size whatever the zoom.
  type Tool = { label: string; action: ChainAction; danger?: boolean; big?: BigMove | null };
  const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
  const touchTools = $derived.by(() => {
    if (!touch || !canEdit || drag || move) return null;
    const place = (top: number, bottom: number, mid: number, label: string, items: Tool[]) => {
      const gap = vertical ? 30 : 16; // clear of the ports
      const up = bottom + gap + 110 / scale > height;
      const half = 175 / scale; // half the bar at its widest, so it stays on the canvas
      const x = Math.min(Math.max(mid, half), Math.max(half, width - half));
      return { label, items, up, x, y: up ? top - gap : bottom + gap };
    };
    if (selected !== null && blockById.has(selected) && !gaps.has(selected)) {
      const n = layout.nodes.get(selected);
      if (!n) return null;
      const id = selected;
      const before: ChainAction = { kind: 'before', block: id };
      const after: ChainAction = { kind: 'after', block: id };
      const above: ChainAction = { kind: 'parallel', block: id, dir: -1 };
      const below: ChainAction = { kind: 'parallel', block: id, dir: 1 };
      const items: Tool[] = [{ label: '⇄ Change', action: { kind: 'replace', block: id } }];
      const add = (label: string, action: ChainAction) => {
        const f = canAdd(action);
        if (f) items.push({ label, action, big: f.big });
      };
      if (!hasIn(id)) add('+ Before', before);
      if (!hasOut(id)) add('+ After', after);
      add(`+ ${cap(sideWord(-1))}`, above);
      add(`+ ${cap(sideWord(1))}`, below);
      items.push({ label: '× Remove', action: { kind: 'remove', block: id }, danger: true });
      return place(cy(n) - BH / 2, cy(n) + BH / 2, cx(n), `${nameOf(id)}: tools`, items);
    }
    const sg = hoverBlock === null ? undefined : slotGroups.find((g) => g.key === hoverBlock);
    if (sg) {
      const items: Tool[] = [];
      sg.slots.forEach((g, k) => {
        const fill: ChainAction = { kind: 'shunt', froms: g.froms, to: g.to, dir: 0, at: g.pos };
        const up: ChainAction = { kind: 'shunt', froms: g.froms, to: g.to, dir: -1, at: { row: g.pos.row - 1, col: g.pos.col } };
        const down: ChainAction = { kind: 'shunt', froms: g.froms, to: g.to, dir: 1, at: { row: g.pos.row + 1, col: g.pos.col } };
        const add = (label: string, action: ChainAction) => {
          const f = canAdd(action);
          if (f) items.push({ label, action, big: f.big });
        };
        add(sg.slots.length > 1 ? `+ Insert, row ${g.pos.row + 1}` : '+ Insert', fill);
        if (k === 0) add(`+ Branch ${sideWord(-1)}`, up);
        if (k === sg.slots.length - 1) add(`+ Branch ${sideWord(1)}`, down);
      });
      items.push({ label: '× Close up', action: { kind: 'closeGap', gaps: sg.slots.map((g) => g.id) }, danger: true });
      const a0 = at(sg.x, sg.y0);
      const a1 = at(sg.x, sg.y1);
      return place(a0[1] - BH / 2, a1[1] + BH / 2, (a0[0] + a1[0]) / 2, 'Shunt: tools', items);
    }
    return null;
  });

  const targets = $derived(
    move
      ? move.options
          .map((p, i): TargetBox | null => {
            const b = boxFor(p.target, i);
            return b && { ...b, big: !!p.big };
          })
          .filter((b): b is TargetBox => b !== null)
      : []
  );
  const hovered = $derived(move && move.hover !== null ? move.options[move.hover] : null);
</script>

<svelte:window onkeydown={keydown} onpointerdown={touchDown} />

<div
  class="canvas"
  class:moving={move !== null}
  class:vertical
  class:touch
  bind:this={canvas}
  style:width="{width}px"
  style:height="{height}px"
  style:zoom={scale}
>
  {#if chain.blocks.length === 0}
    <div class="empty">
      <p>This preset has no blocks.</p>
      {#if canEdit}
        <button class="primary" onclick={(e) => act({ kind: 'seed' }, e)}>Start with Input → Output</button>
      {/if}
    </div>
  {/if}

  <svg {width} {height} class="wires">
    <defs>
      <marker id="feedback-arrow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="4" markerHeight="4" orient="auto">
        <path d="M0,1 L9,5 L0,9 z" class="feedback-arrow" />
      </marker>
    </defs>
    {#each feedback as f (f.from)}
      <path d={f.d} class="feedback" class:lit={highlight === f.from || highlight === f.to} marker-end="url(#feedback-arrow)" />
      <path d={f.d} class="feedback-hit"><title>{nameOf(f.from)} feeds {nameOf(f.to)} inside the device: a feedback loop, with no cable on the grid</title></path>
    {/each}
    {#each layout.edges as e, i (`${e.from}>${e.to}`)}
      {@const d = pathD(e.points)}
      <path {d} class="wire" class:lit={edgeLit(e, i)} class:ghost={isGhostEdge(e)} class:big={isGhostEdge(e) && !!ghostBig} />
      {#if !isGhostEdge(e) && !isSharedEdge(e)}
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
        <path
          {d}
          class="hit"
          onmouseenter={() => !touch && enterEdge(i)}
          onmouseleave={() => !touch && leaveEdge()}
          onclick={() => touch && canEdit && enterEdge(i)}
          oncontextmenu={(ev) => {
            if (!canEdit || touch) return;
            ev.preventDefault();
            act({ kind: 'disconnect', edge: realEdge(e, gaps) }, ev);
          }}
        />
      {/if}
    {/each}
    {#if drag}
      {@const a = layout.nodes.get(drag.id)}
      {#if a}
        {@const p = vertical ? [cx(a), cy(a) + (drag.dir * BH) / 2] : [cx(a) + (drag.dir * BW) / 2, cy(a)]}
        <path d="M{p[0]},{p[1]} L{drag.x},{drag.y}" class="wire dragging" />
      {/if}
    {/if}
  </svg>

  {#each [...layout.nodes.values()] as n (n.id)}
    {@const b = blockById.get(n.id)}
    {@const bi = info(n.id)}
    {#if gaps.has(n.id)}
      <!-- slots are drawn below, merged where they stack -->
    {:else if b && n.id === ghost}
      <div class="block ghost" class:big={!!ghostBig} title={ghostBig?.tip} style:left="{cx(n) - BW / 2}px" style:top="{cy(n) - BH / 2}px" style:width="{BW}px" style:height="{BH}px">
        <div class="title">New block</div>
        <div class="sub">{ghostBig ? ghostBig.short : 'goes here'}</div>
      </div>
    {:else if b}
      {@const loose = !hasIn(n.id) && !hasOut(n.id)}
      {@const hovered = canEdit && !touch && hoverBlock === n.id && !drag && !move}
      {@const tapped = canEdit && touch && selected === n.id && !drag && !move}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="block"
        class:hot={highlight === n.id}
        class:loose
        class:grab={canEdit && !!moveOptions && (!touch || selected === n.id)}
        class:lifted={move?.id === n.id}
        class:selected={selected === n.id}
        data-block={n.id}
        style:left="{cx(n) - BW / 2}px"
        style:top="{cy(n) - BH / 2}px"
        style:width="{BW}px"
        style:height="{BH}px"
        style:--fam={familyColor(b.family)}
        onmouseenter={() => !move && !touch && enterBlock(n.id)}
        onmouseleave={() => !touch && leaveBlock()}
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
          {@const fAbove = canAdd(above)}
          {@const fBelow = canAdd(below)}
          {@const fBefore = hasIn(n.id) ? null : canAdd(before)}
          {@const fAfter = hasOut(n.id) ? null : canAdd(after)}
          {#if fAbove}
            <button class="b add above" class:big={fAbove.big} title={fAbove.big?.tip ?? `Add a block in parallel, ${sideWord(-1)}`} onclick={(ev) => act(above, ev)}>+</button>
          {/if}
          {#if fBelow}
            <button class="b add below" class:big={fBelow.big} title={fBelow.big?.tip ?? `Add a block in parallel, ${sideWord(1)}`} onclick={(ev) => act(below, ev)}>+</button>
          {/if}
          {#if fBefore}
            <button class="b add before" class:big={fBefore.big} title={fBefore.big?.tip ?? 'Insert a block before'} onclick={(ev) => act(before, ev)}>+</button>
          {/if}
          {#if fAfter}
            <button class="b add after" class:big={fAfter.big} title={fAfter.big?.tip ?? 'Insert a block after'} onclick={(ev) => act(after, ev)}>+</button>
          {/if}
          <button class="b change" title="Change to another block, in the same cell with the same connections" onclick={(ev) => act({ kind: 'replace', block: n.id }, ev)}>⇄</button>
          <button class="b remove" title="Remove block" onclick={(ev) => act({ kind: 'remove', block: n.id }, ev)}>×</button>
        {/if}
        {#if hovered || tapped}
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
    {@const a0 = at(sg.x, sg.y0)}
    {@const a1 = at(sg.x, sg.y1)}
    {@const open = canEdit && hoverBlock === sg.key && !drag && !move}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div
      class="block slot"
      style:left="{a0[0] - BW / 2}px"
      style:top="{a0[1] - BH / 2}px"
      style:width="{a1[0] - a0[0] + BW}px"
      style:height="{a1[1] - a0[1] + BH}px"
      onmouseenter={() => !touch && enterBlock(sg.key)}
      onmouseleave={() => !touch && leaveBlock()}
      onclick={() => touch && canEdit && enterBlock(sg.key)}
    >
      <div class="title">{wide === 1 ? 'Shunt' : `${wide} shunts`}</div>
      <div class="sub">
        <span class="pos">{rows.map((r) => 'r' + r).join(', ')} c{span(c0, c0 + sg.slots[0].count - 1)}</span>
      </div>
      <!-- one lane per shunt row: where a connection drag can be dropped, with that row's ports.
           Out of a shunt: what runs through it goes on to the block too. Into it: on to its block. -->
      {#each sg.slots as g (g.id)}
        {@const o = at(sg.x, layout.nodes.get(g.id)?.y ?? sg.y0)}
        <div class="lane" data-block={g.id} style:left="{o[0] - a0[0] - 2}px" style:top="{o[1] - a0[1] - 2}px" style:width="{BW}px" style:height="{BH}px">
          {#if open}
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div class="port in" title="Drag onto a block to feed it into this shunt, on to {nameOf(g.to)}" onpointerdown={(ev) => startDrag(g.id, -1, ev)}></div>
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div class="port out" title="Drag onto a block to send what runs through this shunt to it too" onpointerdown={(ev) => startDrag(g.id, 1, ev)}></div>
          {/if}
        </div>
      {/each}
      {#if open && !touch}
        <!-- the wire's own adds, aimed at this shunt's cell or the cell right above or below it;
             a stacked tile gets a + on each of its rows, and the branches on its outer ones -->
        {#each sg.slots as g, k (g.id)}
          {@const fill: ChainAction = { kind: 'shunt', froms: g.froms, to: g.to, dir: 0, at: g.pos }}
          {@const up: ChainAction = { kind: 'shunt', froms: g.froms, to: g.to, dir: -1, at: { row: g.pos.row - 1, col: g.pos.col } }}
          {@const down: ChainAction = { kind: 'shunt', froms: g.froms, to: g.to, dir: 1, at: { row: g.pos.row + 1, col: g.pos.col } }}
          {@const o = at(sg.x, layout.nodes.get(g.id)?.y ?? sg.y0)}
          {@const fFill = canAdd(fill)}
          {@const fUp = k === 0 ? canAdd(up) : null}
          {@const fDown = k === sg.slots.length - 1 ? canAdd(down) : null}
          {#if fFill}
            <button class="b add fill" class:big={fFill.big} style:left="{o[0] - a0[0] + BW / 2 - 14}px" style:top="{o[1] - a0[1] + BH / 2 - 14}px" title={fFill.big?.tip ?? 'Insert a block in this shunt'} onclick={(ev) => act(fill, ev)}>+</button>
          {/if}
          {#if fUp}
            <button class="b add above" class:big={fUp.big} title={fUp.big?.tip ?? `Add a parallel branch ${sideWord(-1)}`} onclick={(ev) => act(up, ev)}>+</button>
          {/if}
          {#if fDown}
            <button class="b add below" class:big={fDown.big} title={fDown.big?.tip ?? `Add a parallel branch ${sideWord(1)}`} onclick={(ev) => act(down, ev)}>+</button>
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
    <!-- the wire out of a shunt tile sits level with the tile's last column, so its adds aim there -->
    {@const out = gaps.get(e.from)}
    {@const aim = out && Number.isInteger(out.pos.row) ? { row: out.pos.row, col: out.pos.col + out.count - 1 } : undefined}
    {@const up: ChainAction = { kind: 'branch', edge, dir: -1, at: aim }}
    {@const ins: ChainAction = { kind: 'insert', edge, at: aim }}
    {@const down: ChainAction = { kind: 'branch', edge, dir: 1, at: aim }}
    {@const fUp = canAdd(up)}
    {@const fIns = canAdd(ins)}
    {@const fDown = canAdd(down)}
    {@const p = at(...e.mid)}
    <!-- for a finger, full size whatever the zoom -->
    {@const z = touch ? 1 / scale : 1}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="edge-bar"
      style:zoom={z}
      style:left="{p[0] / z}px"
      style:top="{p[1] / z}px"
      onmouseenter={() => !touch && enterEdge(hoverEdge!)}
      onmouseleave={() => !touch && leaveEdge()}
    >
      {#if fUp}<button class="h" class:big={fUp.big} title={fUp.big?.tip ?? `Add a parallel branch ${sideWord(-1)}`} aria-label="Add a parallel branch {sideWord(-1)}" onclick={(ev) => act(up, ev)}>{vertical ? '←' : '↑'}</button>{/if}
      {#if fIns}<button class="h insert" class:big={fIns.big} title={fIns.big?.tip ?? 'Insert a block here'} aria-label="Insert a block here" onclick={(ev) => act(ins, ev)}>+</button>{/if}
      {#if fDown}<button class="h" class:big={fDown.big} title={fDown.big?.tip ?? `Add a parallel branch ${sideWord(1)}`} aria-label="Add a parallel branch {sideWord(1)}" onclick={(ev) => act(down, ev)}>{vertical ? '→' : '↓'}</button>{/if}
      <button class="h cut" title="Remove this connection" aria-label="Remove this connection" onclick={(ev) => act({ kind: 'disconnect', edge }, ev)}>×</button>
    </div>
  {/if}

  <!-- a finger's tools for the selected block or the tapped shunt: full-size buttons by the tile -->
  {#if touchTools}
    <div
      class="touchbar"
      class:up={touchTools.up}
      role="toolbar"
      aria-label={touchTools.label}
      style:zoom={1 / scale}
      style:left="{touchTools.x * scale}px"
      style:top="{touchTools.y * scale}px"
    >
      {#each touchTools.items as t (t.label)}
        <button class:danger={t.danger} class:big={t.big} title={t.big?.tip} onclick={(ev) => act(t.action, ev)}>
          {t.label}{#if t.big}<small>{t.big.short}</small>{/if}
        </button>
      {/each}
    </div>
  {/if}

  {#if move}
    {#each targets as t (t.i)}
      <div
        class="target {t.shape}"
        class:on={move.hover === t.i}
        class:big={t.big}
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
        <div class="title">{mi?.label ?? mb.name.replace(/\s*\d+$/, '')}</div>
        <div class="sub">{targets.length ? 'drop on a dashed target' : 'nowhere to move it'}</div>
      </div>
    {/if}
    {#if hovered}
      <!-- text at its normal size whatever the zoom, by the pointer (above a finger, which would cover it) -->
      <div class="drop-label" class:above={touch} class:big={hovered.big} style:zoom={1 / scale} style:left="{(move.x + 18) * scale}px" style:top="{(move.y + (touch ? -30 : 22)) * scale}px">
        <div>{hovered.label}</div>
        {#if hovered.big}
          <div class="tip">{hovered.big.tip}. You'll be asked first.</div>
        {:else}
          <div class="dim">
            {hovered.moved.length > 1 ? `${hovered.moved.length} blocks move: you'll be asked first` : 'only this block moves'}
          </div>
        {/if}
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
  /* Feedback Send → Return: dotted, in its own colour, with an arrow into the Return */
  .feedback {
    fill: none;
    stroke: var(--feedback);
    stroke-width: 3;
    stroke-linecap: round;
    stroke-dasharray: 0.1 7;
    opacity: 0.75;
    transition: opacity 0.12s;
  }
  .feedback.lit {
    opacity: 1;
  }
  .feedback-arrow {
    fill: var(--feedback);
  }
  .feedback-hit {
    fill: none;
    stroke: transparent;
    stroke-width: 14;
    pointer-events: stroke;
    cursor: help;
  }
  .touch .feedback-hit {
    pointer-events: none;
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
  .touch .hit {
    stroke-width: 48;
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
  }
  .block.ghost {
    /* opaque, so its own wires (drawn to its centre) don't show through the text */
    background: color-mix(in srgb, var(--accent) 8%, var(--bg));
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
    display: block;
    color: inherit;
    opacity: 0.8;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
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
  .add.after {
    right: 5px;
    bottom: 4px;
  }
  /* turned: parallel lanes lie left and right, the flow runs down */
  .vertical .add.above {
    left: 4px;
    top: calc(50% - 12px);
  }
  .vertical .add.below {
    left: auto;
    right: 4px;
    top: calc(50% - 12px);
    bottom: auto;
  }
  .vertical .add.before {
    left: 5px;
    top: 4px;
    bottom: auto;
  }
  .vertical .add.after {
    left: 5px;
    right: auto;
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
  /* turned: ports on the top and bottom edges */
  .vertical .port {
    top: auto;
    left: calc(50% - 9px);
  }
  .vertical .port.in {
    top: -10px;
  }
  .vertical .port.out {
    bottom: -10px;
  }
  .vertical .port::before {
    left: -11px;
    right: -11px;
  }
  .vertical .port.in::before {
    top: -16px;
    bottom: -6px;
  }
  .vertical .port.out::before {
    top: -6px;
    bottom: -16px;
  }
  /* a finger: bigger ports with a bigger grab area, and a drag from them (or from the selected block)
     is the editor's, not a scroll */
  .touch .port {
    width: 26px;
    height: 26px;
    top: calc(50% - 13px);
    touch-action: none;
  }
  .touch .port.in {
    left: -14px;
  }
  .touch .port.out {
    right: -14px;
  }
  .touch .port::before {
    top: -16px;
    bottom: -16px;
  }
  .touch .port.in::before {
    left: -22px;
    right: -10px;
  }
  .touch .port.out::before {
    left: -10px;
    right: -22px;
  }
  .touch.vertical .port {
    top: auto;
    left: calc(50% - 13px);
  }
  .touch.vertical .port.in {
    top: -14px;
  }
  .touch.vertical .port.out {
    bottom: -14px;
  }
  .touch.vertical .port::before {
    left: -16px;
    right: -16px;
  }
  .touch.vertical .port.in::before {
    top: -22px;
    bottom: -10px;
  }
  .touch.vertical .port.out::before {
    top: -10px;
    bottom: -22px;
  }
  .touch .block.grab {
    touch-action: none;
  }
  .touch .h {
    width: 40px;
    height: 40px;
    font-size: 20px;
  }
  .touchbar {
    position: absolute;
    z-index: 4;
    transform: translate(-50%, 0);
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
    width: max-content;
    max-width: 340px;
    padding: 6px;
    border-radius: 12px;
    background: var(--panel);
    border: 1px solid var(--tile-border);
    box-shadow: 0 8px 22px rgba(0, 0, 0, 0.5);
    touch-action: manipulation;
  }
  .touchbar.up {
    transform: translate(-50%, -100%);
  }
  .touchbar button {
    min-height: 44px;
    min-width: 44px;
    padding: 0 12px;
    font-size: 14px;
    border-color: var(--accent);
    color: var(--accent);
    background: var(--bg);
  }
  .touchbar button small {
    display: block;
    font-size: 10px;
    opacity: 0.85;
  }
  .touchbar button.danger {
    border-color: var(--danger);
    color: var(--danger);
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
  .drop-label.above {
    transform: translateY(-100%);
  }
  /* a big move: yellow wherever it would be the accent */
  .big {
    --accent: var(--warn);
  }
  .drop-label .tip {
    color: var(--warn);
    font-size: 11px;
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
