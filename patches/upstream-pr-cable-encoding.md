**Title:** gen3: bit-pack the cable address on 6-row grids (FM9 cables silently not placed)

**Branch:** `fix/gen3-6row-cable-encoding` → `sKuhLight/forgefx-midi:master` (one commit)

---

## Summary

`buildSetGridRouting` builds wrong address bytes for many FM9 (6-row) cables. The FM9 acks those frames
and places no cable, so callers can't tell anything went wrong. This PR uses one encoding for every grid
size: the source and destination cell indices, bit-packed. That is already the FM3 formula, and it is the
community "candidate fill" that the comment in `setParam.ts` held back pending hardware confirmation. This
PR supplies that confirmation for the FM9.

## The encoding

Cells are numbered column-major from 0. The destination column is `srcCol + 1`.

```
fromPos = (srcCol - 1) * rows + (srcRow - 1)
toPos   = srcCol * rows + (destRow - 1)
b21 = fromPos >> 1
b22 = ((fromPos & 1) << 6) | (toPos >> 2)
b23 = (toPos & 3) << 5
```

- **4 rows:** `toPos >> 2 = srcCol` and `toPos & 3 = destRow - 1`, so this is byte-for-byte the FM3 formula
  decoded from FM3-Edit.
- **6 rows:** the fitted `colTerm`/`destSign` formula matches this on the captured cells, but not elsewhere.
  Of the 468 possible FM9 cables:
  - **162 get different bytes:** destination row 2 from odd columns, and destination rows 1, 2, 5 and 6 from
    even columns.
  - **36 were refused:** a row-1 source in an even column.

## Hardware evidence (FM9, firmware 12.0, edit buffer only)

Old bytes, acked by the FM9 but no cable placed (checked by reading the grid back):

- `r2c1→r2c2` using the existing golden `… 00 41 20 …`. Sent straight to the device with ForgeFX stopped,
  between two freshly placed shunts.
- `r3c2→r1c3` sent through ForgeFX.

Bit-packed bytes, all wired as expected:

| Cable | Category where the old formula differed |
|---|---|
| `r2c1→r2c2` (`00 41 60`) | odd source column, destination row 2 |
| `r1c3→r2c4` | odd source column, destination row 2 |
| `r3c2→r1c3` | even source column, destination row 1 |
| `r5c6→r2c7` | even source column, destination row 2 |
| `r2c4→r5c5` | even source column, destination row 5 |
| `r5c6→r6c7` | even source column, destination row 6 |
| `r1c4→r3c5` | row-1 source in an even column (previously refused) |

The FM9 also showed that a cable can join any row to any row in the adjacent column.

## Changes

- `src/gen3/axe-fx-iii/setParam.ts`
  - One code path for 4 and 6 rows.
  - The row-1 even-column refusal is removed.
  - The routing comment now describes the bit-packing, the formula it replaces, and the evidence.
- `test/gen3/axe-fx-iii/routing.test.ts`
  - The destination-row-2 goldens change (`r2c1→r2c2` for FM9 and III, `r3c1→r2c2`, `r2c2→r2c3`, `r4c3→r2c4`,
    `r2c13→r2c14`, and the disconnect case).
  - The two "row-1 even column throws" cases become a positive golden for `r1c4→r3c5`.
  - Worked-derivation comments are updated.
  - Every other golden is unchanged, including all FM3 ones.

`npm test` passes; `axe-fx-iii/routing` has 34 goldens.

## Not covered

- **Axe-Fx III:** not tested. It shares the 6-row grid and the codec, so it very likely had the same bug and
  gets the same fix. It would be great if someone with a III could try a destination-row-2 cable.
- **Origin of the old goldens:** if FM9-Edit was ever captured sending `00 41 20` for `r2c1→r2c2`, I'd like to
  see that capture, because on this unit those bytes do nothing.
- **Overlap with #36:** PR #36 rewrites `buildSetGridRouting` but keeps the old formula, so whichever lands
  second needs a small rebase.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
