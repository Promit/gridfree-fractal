# Fractal-UI — dynamic signal-chain editor prototype

An alternate editor view for Fractal gen-3 floorboards (FM9, FM3; Axe-Fx III should work too). The device's fixed routing
grid (6×14 on the FM9, 4×12 on the FM3) is treated as an implementation detail. The editor shows only the blocks
and how they connect, with blank cells and shunts collapsed and blocks rearranged around a straight main line.
Edits are made on that chain and compiled back to grid placements, shunts and cables.

```
app/        the prototype (Vite + Svelte 5 + TypeScript)
vendor/     upstream clones: ForgeFX (HTTP API), forgefx-midi (codec), Axis (reference UI) — see "Local patches"
.claude/    launch.json: forgefx (:5056), chain (:5180), axis (:5173)
```

## Running

```powershell
npm run dev --prefix vendor/ForgeFX/server   # device API on :5056; owns the FM9's MIDI port (close FM9-Edit first)
npm run dev --prefix app                     # editor on http://localhost:5180 (proxies /api to :5056)
```

The source menu picks **Live device** or an offline preset on a mock device. Offline presets: two real decoded
dumps (FM9 and FM3), a synthetic twin-amp rig, a snapshot, and an empty grid. The mock follows the same rules
as the hardware (listed below), so edits behave the same offline.

Live editing starts **locked**. The lock button allows edits to the preset loaded *right now* only. Before every
batch of writes the editor checks the preset number again, and it locks itself if the preset changes, whether
from the front panel or anywhere else (it polls every 4 s). Writes go to the edit buffer only. The editor never
stores presets or switches between them.

An add or a drop that only fits by moving other blocks out of the way shows in **yellow**: its button, or its
drop target while dragging. Its tip says what moves and how many writes it takes. That happens when a block goes
beside one whose column is full on that side, so that block's line (and any between it and a free row) slides
over a row to open one right beside it, or when blocks have to squeeze into spare columns.
Yellow edits ask before they write anything.

A **Feedback Send** and the **Feedback Return** with the same number are joined inside the device, with no cable on the
grid. It's the one way a signal can travel back to the left. When a preset has both, the view joins them with a
dotted purple wire. The wire loops out of the Send, back along the gap between rows, and into the Return, with an
arrow showing which way the signal goes. It is drawn only and can't be edited like a cable
(`app/src/lib/model/feedback.ts`).

### Orientation, phones and tablets

The **⇥** button in the header turns the whole chain so it runs top to bottom instead of left to right, with
branches and parallel paths side by side. Every tool and drop target turns with it. The choice is kept in the
browser. A portrait screen opens top to bottom the first time.

With a finger there is no hover, so taps do what hovering does with a mouse:

- **Tap a block** to select it. A toolbar under it changes, removes or adds a block before, after or beside it,
  and its connection dots appear. Drag a dot to another block to connect them.
- **Drag a selected block** to move it. Dragging an unselected block scrolls the view instead, as does a second
  finger, which cancels a drag in progress.
- **Tap a connection** for insert, branch and disconnect. **Tap a shunt** to insert on it, branch from it or close it up.
- **Pinch** to zoom. The +/− buttons and the block menu are sized for fingers.

Below 900 px the device grid and the writes move into a panel that **Grid & writes** opens over the lower part of
the screen. Below 600 px the header shrinks to the preset menu and one row of buttons.

### Over USB in the browser (Browser Direct, no ForgeFX server)

In Chrome, Edge or Firefox the source menu also offers **over USB in this browser**. ForgeFX's browser build runs
in the page (its device registry, gen-3 drivers and API router, the same code its server runs) and talks to the
unit over Web MIDI, so nothing else needs to be running. The browser asks for MIDI access with SysEx first.
Editing works as above: locked until you allow the loaded preset, and the same preset check before every write.
Windows lets one program at a time hold a MIDI port: quit the ForgeFX server and FM9-Edit before connecting, and
switch to an offline preset to let the port go again.

The runtime comes from the vendored clones (`vendor/ForgeFX/server/dist/runtime`, which needs
`npm run build` in `vendor/forgefx-midi`, then in `vendor/ForgeFX/server`). `app/vite.config.ts` points the
import there, or builds without Browser Direct when it's missing. It loads only on connect (about 1.25 MB
gzipped). The code is in `app/src/lib/device/direct.ts` (the runtime assembly) and `webmidi.ts` (ForgeFX's
Transport over Web MIDI, sharing ForgeFX's request queue).

### Hosted demo (GitHub Pages)

`npm run build:pages --prefix app` builds the demo into `app/dist`. It opens on the first offline preset, and
edits go to the in-browser mock device; **Connect over USB** reaches a real unit through Browser Direct (above),
since GitHub Pages is HTTPS, as Web MIDI requires. Asset paths are relative, so the folder
works from any subpath, such as `https://<user>.github.io/<repo>/`. `npm run dev:pages --prefix app` runs the same
mode on :5181. `app/.env.pages` lists the presets the demo offers, in menu order. A dump-backed preset left off
that list is not bundled at all, so a dump you'd rather not publish can stay out.

`.github/workflows/pages.yml` tests, builds and deploys the demo. For now it runs only when started by hand
(**Actions → Deploy demo to GitHub Pages → Run workflow**). It fetches forgefx-midi and ForgeFX at pinned commits
and builds them first, for Browser Direct; move those pins when you update `vendor/`. To turn it on, set
**Settings → Pages → Source** to **GitHub Actions**, then add the `push: branches: [main]` trigger back (the
workflow's header says where) to deploy on every push to `main`.

`npm test --prefix app` runs the model tests: grid↔chain, layout, compile, diff, and device-rule round trips.
Test fixtures come from `npm run fixtures --prefix app`, which decodes the `.syx` dumps that ship with ForgeFX's
tests and snapshots the block catalog from a running ForgeFX.

## How it works (`app/src/lib/model`)

| Step | File | What |
|---|---|---|
| grid → chain | `chain.ts` | Follows cables through shunts so only block→block edges remain. |
| chain → view | `layout.ts` | x = longest-path layer, with Outputs pinned to the right. The spine is the path along the device's main row; other paths get lanes above or below, on the side they sit on the grid. A connection that would run through a block gets a detour lane. Empty lanes are removed. |
| edit | `ops.ts` | Insert on a connection, branch up/down, add a block in parallel above/below, insert before/after, remove (bridges the gap only where no other path carries the signal), connect, disconnect. |
| chain → grid | `compile.ts` | Stable placement: blocks stay put unless an input pushes them right, and new blocks go where they were added. Long connections get shunt runs, which are shared only when their source or their destination is the same. When an edit doesn't fit, spare columns are squeezed out, moving as few blocks as possible. A block added beside one whose column is full on that side, up to the edge (a shunt counts: it carries another line), gets a new row right beside that block: its row, and any rows past it up to the nearest free one, slide one row away, so every line keeps its blocks and their order and the line on the other side stays put. A block dropped above the top row or below the bottom one gets a new edge row the same way. Anything that still doesn't fit is refused, never re-arranged. |
| grid → writes | `diff.ts` | Clears, then places, then cables, and only for what changed. Each batch is read back and checked against the plan (✓ in the Writes panel). |

## What the FM9 itself showed (fw 12.0, preset 402, 2026-12-04)

- Placing a block never wires it up. Cables are separate writes, and they only join adjacent columns (any row to any row).
- Clearing a cell drops the cables into and out of it.
- A block can be on the grid only once, so a move is clear-then-place. **Block settings survive the move** (a Delay's mix stayed at 50%).
- Every shunt needs its own id (1024 + n).
- Output need not be in the last column.
- Writes through ForgeFX take about 0.5 s each, so a 14-write edit takes around 7 s.

## Local patches (vendor/forgefx-midi)

The cable frame (`fn 0x01 sub 0x35`) is plain bit-packing of the source and destination cell indices,
`pos = (col−1)·rows + (row−1)`, for every grid size:

```
b21 = fromPos >> 1     b22 = (fromPos & 1) << 6 | toPos >> 2     b23 = (toPos & 3) << 5
```

Upstream uses a fitted 6-row formula ("colTerm/destSign"). It gives wrong bytes for 162 of the 468 possible FM9 cables, and it
refuses the 36 with a row-1 source in an even column. On the FM9 those frames return `ok` and **silently do nothing**: `r3c2→r1c3`
and upstream's own `r2c1→r2c2` golden (`00 41 20`) both placed no cable. The bit-packed frames for the same cables,
and for one cable in every category where the two formulas differ, all wired correctly. The FM3 4-row formula
is the same bit-packing, which is why the FM3 was never affected.

The patch is in `src/gen3/axe-fx-iii/setParam.ts`, and the goldens are updated in
`test/gen3/axe-fx-iii/routing.test.ts`. All forgefx-midi (139) and ForgeFX (74 suites) tests pass. Upstream should
hear about this. Until it is fixed there, re-apply `patches/forgefx-midi-cable-encoding.patch` after re-cloning (`git -C vendor/forgefx-midi apply ../../patches/forgefx-midi-cable-encoding.patch`, then `npm run build` there).
Axe-Fx III frames change the same way but have not been tried on a III.
