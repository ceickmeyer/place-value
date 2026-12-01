# Place Value Disks

Touch-friendly place value disk mat for tutoring (companion to `fractions` and `percentages`).
Type a problem and it's built out of disks on a place value chart, one row per number,
lined up hundreds under hundreds.

| Input | What it makes |
| --- | --- |
| `357` | one number |
| `246 + 178` (up to 4 addends) | addend rows + an empty answer row |
| `425 - 178` | 425 in disks + a "take away 178" row with dashed targets |
| `23 × 4` / `23 x 4` | 4 rows of 23 + an answer row |
| `96 ÷ 4` / `96 / 4` | 96 in disks + 4 empty groups to share into |

- Drag a disk: moves it and every disk after it in that pile (grab the first one for the whole pile).
- Drop onto another pile of the same place: ten of a kind trade for one of the next place
  (cascades, e.g. `99 + 1`). A pile with 10+ also gets a "Trade 10" button.
- Tap a disk: breaks it into ten of the next place down.
- Drag to the trash to take disks away. Undo / Reset in the header.
- The `= ?` in the title fills in once the disks show the answer in standard form.

```sh
npm install
npm run dev      # dev server (exposed on LAN)
npm run build    # static site in build/
```
# place-value
