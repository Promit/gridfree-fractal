# Fractal-UI — dynamic signal-chain editor prototype

An alternate editor view for Fractal gen-3 floorboards (FM9, FM3; Axe-Fx III should work too). The device's fixed routing
grid (6×14 on the FM9, 4×12 on the FM3) is treated as an implementation detail. The editor shows only the blocks
and how they connect, with blank cells and shunts collapsed and blocks rearranged around a straight main line.
Edits are made on that chain and compiled back to grid placements, shunts and cables.

```
app/        the prototype (Vite + Svelte 5 + TypeScript)
vendor/     submodules: forgefx-midi (codec, Promit's fork with the cable fix) and ForgeFX (HTTP API and
            browser runtime), pinned to the commits the app was tested with — see "Vendored code"
.claude/    launch.json: forgefx (:5056), chain (:5180), axis (:5173)
```

## Running

```powershell
git clone --recursive https://github.com/Promit/gridfree-fractal.git
npm ci --prefix app
npm run setup --prefix app                   # builds vendor/forgefx-midi, then vendor/ForgeFX (only to reach a unit)
npm run dev --prefix vendor/ForgeFX/server   # device API on :5056; owns the FM9's MIDI port (close FM9-Edit first)
npm run dev --prefix app                     # editor on http://localhost:5180 (proxies /api to :5056)
```

The offline presets, tests and build need only `npm ci --prefix app`. `npm run setup` is for reaching a real unit,
through the ForgeFX server or over USB in the browser. It checks out the submodules if the clone wasn't recursive,
then installs and builds both. Stop a running ForgeFX server first, since its `node_modules` are reinstalled.

The source menu picks **Live device** or an offline preset on a mock device. Offline presets: two real decoded
dumps (FM9 and FM3), a synthetic twin-amp rig, a snapshot, and an empty grid. The mock follows the same rules
as the hardware (listed below), so edits behave the same offline.

Live editing starts **locked**. The lock button allows edits to the preset loaded *right now* only. Before every
batch of writes the editor checks the preset number again, and it locks itself if the preset changes, whether
from the front panel or anywhere else (it polls every 4 s). Writes go to the edit buffer only. The editor never
stores presets or switches to another one.

The **Preset** menu has **Clear** and **Revert**. Both ask first, and both need editing unlocked.
- **Clear** takes every block, shunt and cable off the grid. Undo puts them back.
- **Revert** reloads the loaded preset as it is stored on the unit, by selecting that same preset again. It drops
  every unsaved change, grid and block settings alike, wherever it was made, along with the undo history.

The **Block** menu's Cut, Copy and Paste aren't available yet. While a batch of writes runs, the app takes no input
and shows its progress: a click mid-batch could otherwise start another edit on a grid that is about to change.

Hovering a block shows a dashed bar on each side, drawn like a drop target, and a click on one adds a block
there. The bars before and after take over all of the block's connections on that side, however many: after a
block that feeds two others, the new block feeds both. A connection's own tools branch from it or remove it.
Above and below add a block in parallel, and show no bar where another block sits right there: between two
stacked blocks the gap would hold two bars that mean different things, and making room would slide a whole
line. A side that can't take a block shows no bar.

Dragging a block shows its drop targets the same way: a bar before and after every other block, which wires it
in there taking over that side's connections, a bar above and below a block for the free cell there, and a
dashed outline on a block to swap with. A connection is a target, drawn dashed over the wire, only where a
drop on it wires the block in differently from every side bar: out of a block with several outputs and into
one with several inputs. Anywhere else the side bar does the same, and only the bar is shown.

An add that moves two or more blocks, or a drop that moves any block but the one dropped, shows in **yellow**:
its bar or button, or its drop target while dragging. Its tip says what moves, which way, and how many writes it
takes. Blocks move when the rest of a line is pushed along to make room, when blocks squeeze into spare columns,
or when a block goes beside one whose column is full on that side, so that block's line (and any between it and
a free row) slides over a row to open one right beside it. Yellow edits ask before they write anything.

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

- **Tap a block** to select it. Its dashed bars appear on each side to add a block there, a toolbar under it
  changes or removes it, and its connection dots appear. Drag a dot to another block to connect them.
- **Drag a selected block** to move it. Dragging an unselected block scrolls the view instead, as does a second
  finger, which cancels a drag in progress.
- **Tap a connection** to branch from it or disconnect it.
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

The runtime comes from the submodules (`vendor/ForgeFX/server/dist/runtime`, built by `npm run setup --prefix app`,
or by `npm run setup --prefix app -- --browser-only` without the server's native MIDI modules). `app/vite.config.ts` points the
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
(**Actions → Deploy demo to GitHub Pages → Run workflow**). It checks out the submodules at their pinned commits
and builds them first with `npm run setup -- --browser-only`, for Browser Direct. To turn it on, set
**Settings → Pages → Source** to **GitHub Actions**, then add the `push: branches: [main]` trigger back (the
workflow's header says where) to deploy on every push to `main`.

`npm test --prefix app` runs the model tests: grid↔chain, layout, compile, diff, and device-rule round trips.
Test fixtures come from `npm run fixtures --prefix app`, which decodes the `.syx` dumps that ship with ForgeFX's
tests and snapshots the block catalog from a running ForgeFX.

## How it works (`app/src/lib/model`)

| Step | File | What |
|---|---|---|
| grid → chain | `chain.ts` | Follows cables through shunts so only block→block edges remain. |
| chain → view | `layout.ts` | The grid with what holds no block squeezed out: x is the block's column counting only columns with blocks in them, y its row counting only rows with blocks. Shunts are not drawn, so a connection through spare columns is one plain wire, and a block dropped on it uses a spare column if there is one. A wire that would run behind a block bends through the gap between rows. |
| edit | `ops.ts` | Insert on a connection, branch up/down, add a block in parallel above/below, insert before/after, remove (bridges the gap only where no other path carries the signal), connect, disconnect. |
| chain → grid | `compile.ts` | Stable placement: blocks stay put unless an input pushes them right, and new blocks go where they were added. Long connections get shunt runs, which are shared only when their source or their destination is the same. When an edit pushes blocks along, or doesn't fit, squeezing out spare columns is tried as well, and whichever moves fewer blocks wins: an insert after a block with spare columns before it moves that block left a column rather than everything after it right. A squeezed block moves only as far as the room needs. A block added beside one whose column is full on that side, up to the edge (a shunt counts: it carries another line), gets a new row right beside that block: its row, and any rows past it up to the nearest free one, slide one row away, so every line keeps its blocks and their order and the line on the other side stays put. A block dropped above the top row or below the bottom one gets a new edge row the same way. Anything that still doesn't fit is refused, never re-arranged. |
| grid → writes | `diff.ts` | Clears, then places, then cables, and only for what changed. Each batch is read back and checked against the plan (✓ in the Writes panel). |

## What the FM9 itself showed (fw 12.0, preset 402, 2026-12-04)

- Placing a block never wires it up. Cables are separate writes, and they only join adjacent columns (any row to any row).
- Clearing a cell drops the cables into and out of it.
- A block can be on the grid only once, so a move is clear-then-place. **Block settings survive the move** (a Delay's mix stayed at 50%).
- Every shunt needs its own id (1024 + n).
- Output need not be in the last column.
- Writes through ForgeFX take about 0.5 s each, so a 14-write edit takes around 7 s.

## Vendored code

`vendor/forgefx-midi` and `vendor/ForgeFX` are git submodules, so this repo records the exact commit of each
(`git submodule status` lists them):

- **forgefx-midi**: [Promit/forgefx-midi](https://github.com/Promit/forgefx-midi), branch
  `fix/gen3-6row-cable-encoding`, which is upstream plus the cable fix below.
- **ForgeFX**: upstream [sKuhLight/ForgeFX](https://github.com/sKuhLight/ForgeFX), `main`.

To move a pin, check out the new commit inside the submodule, rebuild with `npm run setup --prefix app`, test, then
commit the submodule path here (`git add vendor/ForgeFX`). **Push a commit to its GitHub repo before committing
it as the pin.** A pin to a commit that is only on your machine gives everyone else "reference is not a tree"
when they clone. `git submodule update --remote` moves both to the tip of their branches. Axis (`vendor/Axis`,
the reference UI) isn't part of this repo: clone [sKuhLight/Axis](https://github.com/sKuhLight/Axis) there by
hand if you want it.

## The cable-encoding fix (forgefx-midi)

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
`test/gen3/axe-fx-iii/routing.test.ts`. All forgefx-midi (139) and ForgeFX (74 suites) tests pass. The fix is
commit `d1aecc1` on the fork's `fix/gen3-6row-cable-encoding` branch, which the submodule pins.
`patches/forgefx-midi-cable-encoding.patch` is the same change as a plain patch, and
`patches/upstream-pr-cable-encoding.md` is a write-up for upstream. Once upstream has the fix, point the submodule
back at [sKuhLight/forgefx-midi](https://github.com/sKuhLight/forgefx-midi) (`git submodule set-url`, then move the pin).
Axe-Fx III frames change the same way but have not been tried on a III.
