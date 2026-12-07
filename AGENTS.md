# AGENTS.md

Guidance for coding agents working on GridFree-Fractal. [README.md](README.md) says what the editor does for a
user; [DEVELOPING.md](DEVELOPING.md) explains setup, the model pipeline and the hardware findings. Read both
before a change that touches behaviour.

## What this is

A Svelte 5 + TypeScript editor (in `app/`) for the routing grid of Fractal gen-3 units (FM9, FM3, Axe-Fx III).
It shows the preset as a chain of blocks and connections, and compiles every edit back into grid cells, shunts
and cables, then into the fewest device writes. It reaches a unit through ForgeFX (`vendor/`, git submodules),
either a local server or ForgeFX's browser runtime over Web MIDI (or Web Serial, for the FM3). Offline presets run on a mock device that
follows the hardware's rules.

## Commands

Run from the repo root:

```powershell
npm ci --prefix app          # install; enough for offline work, tests and the build
npm test --prefix app        # vitest
npm run check --prefix app   # svelte-check: types must be clean
npm run dev --prefix app     # editor on http://localhost:5180 (offline presets work without a unit)
```

`npm run setup --prefix app` builds the submodules, and is needed only to reach a real unit. Don't run it while a
ForgeFX server is running: it reinstalls that server's `node_modules`.

Before any commit, `npm test` must pass and `npm run check` must report 0 errors and 0 warnings. For a change
that shows on screen, also check it in the running app with an offline preset (the Shunts and Twin amps presets
cover stacked rows, spare columns, fan-out and fan-in), in both orientations (the **⇥** button).

## Where things are

- `app/src/lib/model/`: pure TypeScript, no UI. `chain.ts` (grid → chain), `layout.ts` (chain → screen
  positions), `ops.ts` (edits on the chain), `compile.ts` (chain → grid), `move.ts` (drag-and-drop targets),
  `diff.ts` (grid → writes, and the device's write rules), `feedback.ts`. Tests sit beside each file
  (`*.test.ts`); `testing.ts` has random-grid helpers.
- `app/src/lib/ui/`: `ChainView.svelte` (the chain: tiles, wires, add bars, drop and connect targets),
  `chainGeometry.ts` (where it draws tiles and wires, in either orientation), `bigMove.ts` (which edits count
  as big moves, and their wording), `actions.ts` (the actions the view raises, and the words for where an add
  goes), the block picker, menus, the device grid and the write log.
- `app/src/App.svelte`: turns actions into edits, works out whether each one fits before it is offered, and
  asks before big moves. `app/src/lib/editor.svelte.ts`: editor state, the edit lock, undo and the write queue.
- `app/src/lib/device/`: the `Device` interface, `MockDevice`, and Browser Direct (`direct.ts`, `webmidi.ts`,
  `webserial.ts`).
- `app/src/lib/presets.ts`: the offline presets. `app/src/lib/data/`: the block catalog and decoded fixtures.

## Rules for the hardware

These protect the user's presets and are not negotiable:

- Write only to the **edit buffer of the preset that is loaded**, and only once the user has unlocked that
  preset. Never store or save a preset, never switch to another preset, and never write global settings.
- Keep the safeguards: editing starts locked, the lock covers one preset number, and the preset number is
  checked again before every batch of writes.
- On a real unit, test only on the scratch presets the maintainer names (currently 401 and 402), loaded by the
  maintainer. Don't send anything to a unit unless asked to.

## How the editor should behave

- **The chain, not the grid.** The grid is an implementation detail. Don't draw shunts, spare columns or empty
  cells, and don't make the user think in cells. The one exception is the dashed tile of an empty preset.
- **Don't forbid what the unit allows.** If an operation is legal on the device, expose it. If it is risky or
  surprising, ask first or mark it yellow; don't hide it.
- **Offer only what can be done.** Every add bar, drop target and connect target is compiled before it is shown.
  Anything that would fail is simply not offered, so a click never ends in an error message.
- **Show cost, then ask.** An add, connection or drop that moves two or more other blocks (the dragged block
  doesn't count, so a plain swap isn't one) is a big move: yellow, with a tip that says what moves, which way
  (right/left/up/down as drawn, never "along"), and how many writes, and it asks before writing, then holds the
  app until it is written and checked. Anything smaller just happens, its writes queued in the background. `bigMove.ts` and `bigMove.test.ts` hold this rule; keep the view, the tests and the
  confirmation in step.
- **Move as little as possible.** The compiler keeps blocks where they are, picks whichever strategy moves the
  fewest blocks, and refuses rather than rearranging the preset. Every write costs about half a second on the
  unit.
- **Uncluttered.** Each target or button should mean one thing in one place. When two would do the same,
  show one; when a spot would be ambiguous, show neither.

## Code and docs

- Svelte 5 runes (`$state`, `$derived`, `$props`), TypeScript throughout. New model behaviour gets a test; prefer
  tests that run every offline preset or random grids over a single hand-picked case.
- Files use LF line endings and UTF-8. Comments explain why, in full sentences.
- Keep [README.md](README.md) about using the editor, and put implementation detail in
  [DEVELOPING.md](DEVELOPING.md). Update whichever a change affects, in the same commit. The in-app help (the
  footer in `App.svelte`) must match too.

## Git

- Work on a branch, never directly on `main`. The maintainer merges into `main` after testing on hardware.
- Branches are squash-merged: each lands on `main` as one commit, never fast-forwarded. When the work took
  several branches, each built on the last, they land in order, one squash commit per branch. That commit's
  message sums up the branch's own commits in the same style.
- Don't push, and don't open pull requests, unless asked.
- Commit subjects are short, imperative and say what changed for the user ("Offer only connections that can
  be made as connect targets"). The body says why, and what was checked.
