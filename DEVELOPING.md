# Developing GridFree-Fractal

What a user needs is in [README.md](README.md). This file is for working on the code: setup, the moving parts,
what the hardware was seen to do, and the vendored code. [AGENTS.md](AGENTS.md) has the rules for coding
agents.

```
app/        the editor (Vite + Svelte 5 + TypeScript)
vendor/     submodules: forgefx-midi (SysEx codec, Promit's fork with the cable fix) and ForgeFX (HTTP API
            and browser runtime), pinned to the commits the app was tested with (see "Vendored code")
patches/    the cable-encoding fix as a plain patch, and a write-up for upstream
.claude/    launch.json: forgefx (:5056), chain (:5180), demo (:5181), axis (:5173)
```

## Setup and running

```powershell
git clone --recursive https://github.com/Promit/gridfree-fractal.git
npm ci --prefix app
npm run setup --prefix app                   # builds vendor/forgefx-midi, then vendor/ForgeFX (only to reach a unit)
npm run dev --prefix vendor/ForgeFX/server   # device API on :5056; owns the unit's MIDI port (close FM9-Edit first)
npm run dev --prefix app                     # editor on http://localhost:5180 (proxies /api to :5056)
```

The offline presets, tests and build need only `npm ci --prefix app`. `npm run setup` is for reaching a real
unit, through the ForgeFX server or over USB in the browser. It checks out the submodules if the clone wasn't
recursive, then installs and builds both. Stop a running ForgeFX server first, since its `node_modules` are
reinstalled.

The source menu picks **Through ForgeFX**, a unit over USB in this browser, or an offline preset on the mock device
(`app/src/lib/presets.ts`): decoded dumps from an FM9, an FM3 and an Axe-Fx III, synthetic layouts (twin amps,
shunts), a snapshot of a probe preset, and an empty grid. The mock follows the device rules listed under
"What the FM9 itself showed", so edits behave the same offline.

### Checks

```powershell
npm test --prefix app        # vitest: grid↔chain, layout, compile, diff, moves, device-rule round trips
npm run check --prefix app   # svelte-check (types)
```

Test fixtures come from `npm run fixtures --prefix app`, which decodes the `.syx` dumps that ship with ForgeFX's
tests and snapshots the block catalog from a running ForgeFX.

### Over USB in the browser (Browser Direct)

ForgeFX's browser build runs in the page (its device registry, gen-3 drivers and API router, the same code its
server runs) and talks to the unit over Web MIDI or Web Serial. The runtime comes from the submodules
(`vendor/ForgeFX/server/dist/runtime`, built by `npm run setup --prefix app`, or by
`npm run setup --prefix app -- --browser-only` without the server's native MIDI modules). `app/vite.config.ts`
points the import there, or builds without Browser Direct when it's missing. It loads only on connect (about
1.25 MB gzipped). The code is in `app/src/lib/device/direct.ts` (MIDI access, the units on the ports, and the
runtime assembly), `webmidi.ts` (ForgeFX's Transport over Web MIDI) and `webserial.ts` (the same over Web
Serial). Both share ForgeFX's request queue.

The FM9 and the Axe-Fx III are USB MIDI devices. The FM3 is a USB CDC serial port (vendor id 0x2466, product
id 0x8011) that Web MIDI never sees, carrying the same gen-3 SysEx. `webserial.ts` opens it at 115200 baud and
cuts the byte stream into F0…F7 frames for the queue. Its framer drops a partial frame before each request, as
ForgeFX's own serial transport does.

The source menu lists each Fractal-looking pair of MIDI ports as its own unit, and keeps the list current from
MIDI's `statechange` events. On page load the editor looks only if the Permissions API says MIDI with SysEx is
granted already, so the page never opens on a permission prompt; otherwise **Find units over USB…** and the
**↻** button ask for access. Serial ports work differently: `getPorts()` lists, without asking, only the ports
the user has picked for this site before, and a new one must be picked in the browser's chooser
(`requestPort()`, which needs the click itself, so nothing is awaited before it). **Find an FM3 over USB…**
opens that chooser, filtered to Fractal's vendor id, and stays in the menu until a serial unit is listed.
`connect` and `disconnect` events keep the serial part of the list current.

### Hosted demo (GitHub Pages)

`npm run build:pages --prefix app` builds the demo into `app/dist`. It opens on the first offline preset, and
edits go to the in-browser mock device. A unit over USB is reached through Browser Direct, since
GitHub Pages is HTTPS, as Web MIDI requires. Asset paths are relative, so the folder works from any subpath, such
as `https://<user>.github.io/<repo>/`. `npm run dev:pages --prefix app` runs the same mode on :5181.
`app/.env.pages` lists the presets the demo offers, in menu order. A dump-backed preset left off that list is not
bundled at all, so a dump you'd rather not publish can stay out.

`.github/workflows/pages.yml` tests, builds and deploys the demo. For now it runs only when started by hand
(**Actions → Deploy demo to GitHub Pages → Run workflow**). It checks out the submodules at their pinned commits
and builds them first with `npm run setup -- --browser-only`, for Browser Direct. To turn it on, set
**Settings → Pages → Source** to **GitHub Actions**, then add the `push: branches: [main]` trigger back (the
workflow's header says where) to deploy on every push to `main`.

## How it works

The unit stores routing as a grid of cells: blocks, shunts (pass-through cells) and cables between adjacent
columns. The editor turns that grid into a chain of blocks and connections, lays the chain out for the screen,
applies edits to the chain, and compiles the result back into a grid and the writes that get there.

| Step | File (`app/src/lib/model`) | What |
|---|---|---|
| grid → chain | `chain.ts` | Follows cables through shunts so only block→block connections remain. `connectable` says whether a connection could be added (not there already, no loop). |
| chain → view | `layout.ts` | The grid with what holds no block squeezed out: x is the block's column counting only columns with blocks in them, y its row counting only rows with blocks. Shunts are not drawn, so a connection through spare columns is one plain wire. A wire that would run behind a block bends through the gap between rows. |
| edit | `ops.ts` | Insert before/after a block (taking over all of that side's connections), add in parallel above/below, branch from a connection, insert on one connection, remove (bridges the gap only where no other path carries the signal), connect, disconnect, the first block of an empty grid (`firstBlock`, in `centreCell`). |
| chain → grid | `compile.ts` | Stable placement: blocks stay put unless an input pushes them right, and new blocks go where they were added. Long connections get shunt runs, which are shared only when their source or their destination is the same. When an edit pushes blocks along, or doesn't fit, squeezing out spare columns is tried as well, and whichever moves fewer blocks wins: an insert after a block with spare columns before it moves that block left a column rather than everything after it right. A squeezed block moves only as far as the room needs. A block added beside one whose column is full on that side, up to the edge (a shunt counts: it carries another line), gets a new row right beside that block: its row, and any rows past it up to the nearest free one, slide one row away, so every line keeps its blocks and their order and the line on the other side stays put. A block dropped above the top row or below the bottom one gets a new edge row the same way. Anything that still doesn't fit is refused, never re-arranged. Moves (`pushOnly`) only push. |
| drag and drop | `move.ts` | Every drop a dragged block can take, each compiled in full: splices before/after a block or on a connection, free cells above/below a block, swaps. Splices that wire the block in the same way are offered once, as the side of a block rather than a connection. |
| grid → writes | `diff.ts` | Clears, then places, then cables, and only for what changed. Each batch is read back and checked against the plan (✓ in the Writes panel). |

The view is `app/src/lib/ui/ChainView.svelte`, with its drawing geometry (tile pitches, wire curves, feedback
loops) in `chainGeometry.ts`. The app (`app/src/App.svelte`) decides what each action does:
every add, connection and drop is compiled before it is offered, so the view shows only what can be done.
`app/src/lib/ui/bigMove.ts` decides which of those are **big moves** (yellow, and asked about first): an add or a
connection that moves two or more blocks, or a drop that moves two or more besides the dragged one. The editor
state, the device lock and the write queue are in `app/src/lib/editor.svelte.ts`. Feedback Send/Return links
are worked out in `app/src/lib/model/feedback.ts`.

### The write queue

Edits don't hold up the app. Each one is compiled against the grid on screen, which already includes every
edit queued before it, and shows there at once, with its undo entry. A single runner works through the queue,
one edit at a time. For each it checks the preset number, diffs from the grid last read from the unit, writes,
reads the grid back and compares it with the plan. The next edit waits for that read-back.

Large edits hold up the app instead: a big move the user confirmed, Clear, and the undo of either (the undo
entry remembers). From the moment one is queued, behind any small edits already waiting, until it has landed,
`editor.progress` is set, so the progress card shows and the app is inert.

The read-back is the only check that an edit landed: the unit answered `ok` to the badly encoded cable frames
and placed nothing (see below). When a write fails, the read-back differs, the preset has changed or editing
was locked, the edits still queued were planned from a grid the unit doesn't have. The runner drops them
unwritten, sets the screen and the undo stack back to the last edit that landed and read back as planned, and
shows an error. Locking, opening another preset and Revert drop the waiting edits and let the one being
written finish, so the unit is never left half way through an edit. The preset poll, ForgeFX's `changed`
events and Refresh wait while the queue is busy, since the screen is ahead of the unit then. Revert still
holds up the app while it reloads. `editor.test.ts` covers these cases with a test unit that can fail a write,
drop cable writes or load another preset.

## What the FM9 itself showed (fw 12.0, preset 402, 2026-12-04)

- Placing a block never wires it up. Cables are separate writes, and they only join adjacent columns (any row to
  any row).
- Clearing a cell drops the cables into and out of it.
- A block can be on the grid only once, so a move is clear-then-place. **Block settings survive the move** (a
  Delay's mix stayed at 50%).
- Every shunt needs its own id (1024 + n).
- Output need not be in the last column.
- Writes through ForgeFX take about 0.5 s each, so a 14-write edit takes around 7 s.

## Vendored code

`vendor/forgefx-midi` and `vendor/ForgeFX` are git submodules, so this repo records the exact commit of each
(`git submodule status` lists them):

- **forgefx-midi**: [Promit/forgefx-midi](https://github.com/Promit/forgefx-midi), branch
  `fix/gen3-6row-cable-encoding`, which is upstream plus the cable fix below.
- **ForgeFX**: upstream [sKuhLight/ForgeFX](https://github.com/sKuhLight/ForgeFX), `main`.

To move a pin, check out the new commit inside the submodule, rebuild with `npm run setup --prefix app`, test,
then commit the submodule path here (`git add vendor/ForgeFX`). **Push a commit to its GitHub repo before
committing it as the pin.** A pin to a commit that is only on your machine gives everyone else "reference is not
a tree" when they clone. `git submodule update --remote` moves both to the tip of their branches. Axis
(`vendor/Axis`, the reference UI) isn't part of this repo: clone [sKuhLight/Axis](https://github.com/sKuhLight/Axis)
there by hand if you want it.

### The cable-encoding fix (forgefx-midi)

The cable frame (`fn 0x01 sub 0x35`) is plain bit-packing of the source and destination cell indices,
`pos = (col−1)·rows + (row−1)`, for every grid size:

```
b21 = fromPos >> 1     b22 = (fromPos & 1) << 6 | toPos >> 2     b23 = (toPos & 3) << 5
```

Upstream uses a fitted 6-row formula ("colTerm/destSign"). It gives wrong bytes for 162 of the 468 possible FM9
cables, and it refuses the 36 with a row-1 source in an even column. On the FM9 those frames return `ok` and
**silently do nothing**: `r3c2→r1c3` and upstream's own `r2c1→r2c2` golden (`00 41 20`) both placed no cable. The
bit-packed frames for the same cables, and for one cable in every category where the two formulas differ, all
wired correctly. The FM3 4-row formula is the same bit-packing, which is why the FM3 was never affected.

The patch is in `src/gen3/axe-fx-iii/setParam.ts`, and the goldens are updated in
`test/gen3/axe-fx-iii/routing.test.ts`. All forgefx-midi (139) and ForgeFX (74 suites) tests pass. The fix is
commit `d1aecc1` on the fork's `fix/gen3-6row-cable-encoding` branch, which the submodule pins.
`patches/forgefx-midi-cable-encoding.patch` is the same change as a plain patch, and
`patches/upstream-pr-cable-encoding.md` is a write-up for upstream. Once upstream has the fix, point the submodule
back at [sKuhLight/forgefx-midi](https://github.com/sKuhLight/forgefx-midi) (`git submodule set-url`, then move the
pin). Axe-Fx III frames change the same way but have not been tried on a III.
