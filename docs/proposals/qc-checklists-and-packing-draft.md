# Draft · the first QC checklists and the packing specification

**For:** both founders, to correct and approve (decision 0079, answer 7). **Status:** draft, written by Claude
Code on 13 December 2026. Nothing here is in force: a founder types the corrected text in the admin console's
**Hub standards** page, and the other founder approves it (decision 0081).

These are starting points from general knowledge of each craft, not from anyone who works it. Check every line
with the artisans and with whoever will inspect. Each item is something an inspector looks at and ticks; each
finding is something that can be wrong, with how serious it is. **Major** means the piece fails for good;
**minor** means it goes back for rework. A finding code keeps its meaning for ever once in force, so choose the
words carefully.

Typed into the page, an item is one line `id | what is checked`, and a finding is one line
`QC.CODE | minor or major | what it means | every craft or this craft`.

## Findings for every craft

```
QC.NOT_AS_LISTED | major | Not the piece in its listing photographs | every craft
QC.TAG_MISSING | minor | Its tag is missing or cannot be read | every craft
QC.SURFACE_SOILED | minor | Dirt or marks that can be cleaned | every craft
QC.BROKEN | major | Broken, cracked through, or a part missing | every craft
QC.WEIGHT_OFF | minor | Weight far from what was declared at the village | every craft
```

## Kangra painting

```
paper_intact | The sheet or board is whole: no tears, holes or creases
pigment_fixed | The colour holds: nothing rubs off on a dry white cloth
line_work | The fine line work is crisp, not smudged or blurred
borders_square | The borders are straight and the margins even
no_damp | No damp, mould spots or tide marks
frame_secure | If framed: the glazing is whole and the frame joints are tight
```

```
QC.PIGMENT_LIFTING | major | Pigment flakes or rubs off | this craft
QC.LINE_SMUDGED | minor | Line work smudged in a small area | this craft
QC.PAPER_TORN | major | The sheet is torn into the painted area | this craft
QC.FOXING | minor | Small brown spots outside the painted area | this craft
QC.FRAME_LOOSE | minor | A frame joint or the glazing is loose | this craft
```

## Chamba metal art

```
casting_whole | The casting is complete: no holes, gaps or cold joins
edges_finished | Edges and seams are filed smooth: nothing sharp
surface_even | The surface finish is even, with no flaking plating or paint
fittings_secure | Hooks, rings and hinges hold and move as they should
stands_level | It stands level on a flat surface
```

```
QC.CAST_HOLE | major | A hole or gap in the casting | this craft
QC.SHARP_EDGE | minor | An edge or burr that can cut | this craft
QC.FINISH_FLAKING | minor | Finish flaking in a small area | this craft
QC.FITTING_LOOSE | minor | A hook, ring or hinge is loose | this craft
QC.CRACKED_JOIN | major | A crack at a join or a soldered seam | this craft
```

## Kullu shawl

```
weave_even | The weave is even, with no slubs or thin patches out of place
no_holes | No holes, moth damage or pulled threads
pattern_borders | The patterned borders are complete and straight
colour_fast | The colour does not run on a damp white cloth
edges_finished | The fringe or edges are finished and secure
```

```
QC.MOTH_DAMAGE | major | Moth holes or eaten patches | this craft
QC.PULLED_THREAD | minor | A pulled thread that can be worked back | this craft
QC.COLOUR_RUNS | major | The colour runs when damp | this craft
QC.BORDER_FAULT | minor | A slip in the patterned border | this craft
QC.FRINGE_LOOSE | minor | The fringe or an edge is coming undone | this craft
```

## Kullu wood carving

```
wood_sound | The wood is sound: no splits, rot or insect holes
carving_clean | The carving is clean, with no chipped detail
joints_tight | Joints and glued parts are tight
finish_even | Oil, lacquer or polish is even, not sticky
stands_level | It stands or hangs level
```

```
QC.WOOD_SPLIT | major | A split or crack through the wood | this craft
QC.INSECT_HOLES | major | Insect holes or live borer dust | this craft
QC.DETAIL_CHIPPED | minor | A small chip in the carved detail | this craft
QC.FINISH_STICKY | minor | The finish is uneven or still tacky | this craft
QC.JOINT_LOOSE | minor | A joint or glued part is loose | this craft
```

## Packing specification

How each fragility class is packed (DM-09 §07 holds layers, corner blocks and void fill, nothing else). The
numbers below are a first guess for the founders to change.

| Fragility | Layers of wrap | Corner blocks | Void fill |
|---|---|---|---|
| Robust (shawls, textiles) | 1 | no | yes |
| Moderate (framed paintings, small carvings) | 2 | yes | yes |
| Fragile (pottery, glass, thin metal) | 3 | yes | yes |
| Very fragile | 4 | yes | yes |

Not in the data model, so not on the page, but worth writing on the packing bench: very fragile pieces in a box
inside a box; paintings flat, never rolled; textiles in acid-free tissue.
