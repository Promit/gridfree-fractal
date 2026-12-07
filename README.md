# GridFree-Fractal

An alternate editor for the signal chain on Fractal Audio gen-3 units: the FM9 and FM3, and the Axe-Fx III
(which should work but has not been tried on hardware). Fractal's own editors show the routing grid, 6×14 on
the FM9 and 4×12 on the FM3. GridFree-Fractal hides the grid. You see your blocks and how they connect, and
when you edit the chain, it works out the grid cells, shunts and cables for you and writes them to the unit.

It is a prototype. It edits the routing of the preset that is loaded: which blocks are in it, where they sit,
and how they connect. It does not edit block parameters, and it never saves a preset.

## Trying it

The quickest way in is the offline presets: real preset dumps and a few made-up layouts running on a mock
device that follows the same rules as the hardware. No unit is needed.

```powershell
git clone --recursive https://github.com/Promit/gridfree-fractal.git
npm ci --prefix gridfree-fractal/app
npm run dev --prefix gridfree-fractal/app
```

Then open http://localhost:5180 and pick a preset from the source menu. The same build can be hosted as a
static site; see [DEVELOPING.md](DEVELOPING.md).

## Connecting to your unit

There are two ways to reach a real unit. Either way, close FM9-Edit (or FM3-Edit, Axe-Edit) first: only one
program at a time can hold the unit's USB port.

- **Over USB in this browser**, in Chrome, Edge or Firefox. Nothing else needs to run. Each unit has its own
  entry in the source menu, such as **FM9 over USB**. The first time, choose **Find units over USB…** and allow
  MIDI access with SysEx. After that, your units are listed as soon as the page opens, and the list follows
  them as you plug them in and switch them on. **↻** beside the menu looks again. Switch to an offline preset to
  let the port go again.
- **An FM3 over USB** works in Chrome and Edge. The FM3 shows up as a serial port rather than a MIDI device, so
  the first time, choose **Find an FM3 over USB…** and pick it in the browser's list. After that it's listed
  as **FM3 over USB** like any other unit.
- **Through ForgeFX**, a small local server that talks to the unit. Setting it up is described in
  [DEVELOPING.md](DEVELOPING.md).

### What it will and won't change

- Editing starts **locked**. The lock button in the header allows edits to the preset that is loaded right
  now, and only that one.
- Before every batch of writes, the editor checks which preset is loaded. If it has changed, from the front
  panel or anywhere else, editing locks again.
- Writes go to the edit buffer only. Nothing is saved until you save it on the unit, and the editor never
  switches presets or changes global settings.
- Each write takes about half a second, so an edit that moves several blocks can take several seconds. You
  don't have to wait: each edit shows at once, and its writes queue up behind the ones before it. The header
  says what is being written. After each edit the editor reads the grid back from the unit and checks it.
- Large edits are the exception: a big move you confirmed (see below), clearing the grid, and the undo of
  either. They show their progress, and the editor takes no input until they are written and checked.
- If a write fails, or the unit's grid isn't what was planned, the editor stops, shows the grid as the unit
  has it, and says so. Edits queued after that one are dropped without being written. Locking editing also
  drops the edits still waiting, and lets the one being written finish.

## Editing the chain

- **Add a block.** Hover a block (or tap it, on a touch screen) and a dashed bar appears on each side. Click
  one and pick a block.
  - The bars **before** and **after** take over every connection on that side: a block added after one that
    feeds two others feeds both of them.
  - The bars **above** and **below** add a block in parallel, with the same inputs and outputs. Untick **in
    parallel with it** in the block list to add it there unconnected instead, and wire it up yourself. There
    is no bar between two blocks stacked right next to each other.
  - An empty preset shows one dashed tile. Click it to add the first block, which goes in the middle of the
    grid so the chain has room to grow every way.
- **Branch from or remove a connection.** Hover a connection for its arrows, which start a parallel branch on
  either side, and **×**, which disconnects it.
- **Connect two blocks.** Drag the dot on the edge of a block onto another block. While you drag, the blocks
  it can connect to are outlined. A block that is already connected, or one that would feed the signal back
  into itself, isn't.
- **Move a block.** Drag it. Dashed targets show where it can go:
  - a bar before or after a block puts it there, taking over that side's connections;
  - a bar above or below a block moves it to the free cell there;
  - an outlined block swaps places with it;
  - a dashed connection puts it on that one connection, where no bar would do the same.

  Esc cancels a drag.
- **Change or remove a block.** Hover it for **⇄** (or double-click it) to change it to another block, and
  **×** to remove it. Removing a block joins up its neighbours, unless the signal already reaches them
  another way.
- **Undo** with Ctrl+Z.

**Yellow means other blocks move.** An add, a connection or a drop that has to move two or more other blocks
to make room is drawn in yellow. Its tooltip says what moves, which way, and how many writes it takes, and it
asks before writing anything. Anything smaller, such as swapping two blocks, just happens.

The **Preset** menu has **Clear**, which takes everything off the grid (undo puts it back), and **Revert**,
which reloads the preset as it is stored on the unit, dropping every unsaved change and the undo history. Both
ask first. The **Block** menu's Cut, Copy and Paste aren't available yet.

A **Feedback Send** and the **Feedback Return** with the same number are joined inside the unit, with no cable.
The editor draws that link as a dotted purple wire with an arrow. It shows the signal path but can't be edited.

### View, touch and small screens

- The **⇥** button turns the chain to run top to bottom instead of left to right. A portrait screen starts
  that way.
- Ctrl+scroll or Ctrl +/− zooms, and Ctrl+0 fits the chain to the window. On a touch screen, pinch to zoom.
- On a touch screen, tap a block to select it and show its bars and dots, then drag it to move it. Dragging
  anywhere else scrolls. Tap a connection for its tools.
- **Grid & writes** (or the side panel, on a wide screen) shows the device grid and every write the editor
  sends: ○ waiting, ✓ written and checked, – dropped.

## For developers

[DEVELOPING.md](DEVELOPING.md) covers setup, running against a unit through ForgeFX, the hosted demo, tests,
how the chain is turned into grid writes, what the hardware was seen to do, and the vendored code.
[AGENTS.md](AGENTS.md) is the guide for coding agents working in this repo.

## License

GridFree-Fractal is released under the [MIT License](LICENSE). The submodules in `vendor/` keep their own
licenses: [ForgeFX](https://github.com/sKuhLight/ForgeFX) is MIT, and forgefx-midi is Apache 2.0.
