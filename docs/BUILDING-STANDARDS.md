# Building Composition and Playability Standards

These approved standards govern future Hearthfold buildings and structures.
They also guide intentional revisions to existing examples; adopting the
standard does not authorize regenerating or overwriting saved user buildings.
[TODO.md](../TODO.md) owns implementation and review status.

**Core principle:** the exterior sets expectations; the interior supports the
building's purpose, capacity and activities. Believable use and playability
matter more than asset counts or a mechanically applied scale factor.

## 1. Purpose and identity

Before composing a building, define its purpose, expected occupants/workers/
customers, intended capacity, necessary rooms, work and storage zones, furnishing
density, exterior surroundings and any deliberate exceptions.

Building types must differ in layout, silhouette and function, not merely paint.
Every floor needs a purpose. Shared and private areas must remain distinct where
the use requires them.

**Asset-first design gate:** inspect the relevant full Hearthfold source packs,
not just the models already registered in the application. Record the actual
candidate assets and inspect their authored shapes. Present source-backed
silhouettes and layouts for user approval before implementing a new batch.
Reusing suitable modular pieces and shared helpers is appropriate; renaming an
accepted cottage/barn shell, removing some walls or changing its furnishings is
not a genuinely new building. Approval of a capacity brief is not approval of
an unseen architectural design. Automated playability checks cannot replace
that visual approval.

The dedicated Hearthfold Interiors pack joins this full-source survey for
current and future buildings. Select relevant furnishings, supplies, fixtures
and room linings by purpose and architectural identity; do not force every new
asset into a room or replace suitable pieces simply because a newer pack exists.
The completed catalogue receives a separate review tracked in
[TODO.md](../TODO.md). This does not authorize regenerating saved user campaigns.

## 2. Purpose-led, proportional interiors

- Enclosed buildings receive enough expansion to become playable while retaining
  their relative scale. Roughly 1.75 times exterior width/depth is a calibration
  reference, not a mandatory multiplier or minimum.
- Small homes must not accidentally become mansions. Account for expected
  activity and capacity rather than copying the exterior footprint literally.
- Open workshops and barns retain their native footprint rather than acquiring
  expanded interiors.
- Preserve accepted dimensions during furnishing revisions. Floor-plan changes
  require a separate design decision.
- Massively expanded interiors must be identified, intentional exceptions.

| Role | Required interior provision |
| --- | --- |
| Small home | Modest sleeping, cooking, sitting and personal storage |
| Trade/workshop | Equipment, working clearance, materials and finished goods |
| Shop/storehouse | Meaningful stock capacity, organized sections and service routes |
| Inn/tavern | Appropriate seating, stocked service areas and shared/private spaces |
| Healer | Treatment capacity, supplies and clear access to beds |
| Sacred/civic building | Gathering space, circulation and purpose-specific fixtures |

## 3. Occupied, purpose-specific density

The default is inhabited and productive, not minimal. Furnish usable wall
sections, work areas and appropriate central zones. Group supplies where they
are prepared, produced, stored, displayed or sold. Include supporting
possessions, not just the signature workstation.

Reserve circulation before filling the remaining usable space. Empty areas
must serve an identifiable purpose: an aisle, working clearance, gathering
space or intentional architectural openness.

- Homes remain modest but lived-in.
- Retail has substantial wall stock and grouped displays.
- Workshops have materials and tools around usable stations.
- Herbalists have plentiful racks, herbs, jars and preparation supplies.
- The current weaver is deliberately crowded on both floors, including domestic
  possessions. This is a density exception, not the baseline for every home.
- Inns/taverns have adequately seated tables, stocked bars and appropriate shared
  areas. The current tavern's booths span the usable entrance-left wall.
- Healers and chapels retain treatment/ceremonial aisles and capacity-led fixtures.
- Granaries and working stores use organized chaos: delivery/type clusters,
  uneven stack heights, nearby loose stock and a usable packing area. Vary
  spacing and orientation within those clusters; do not default to evenly
  spaced rows or scatter isolated props uniformly across the floor.
  Small angle jitter alone is not meaningful variation: turn suitable sacks
  and crates through visibly different directions. Use available back corners
  for supported piles and keep barrel groups against a suitable wall without
  obstructing openings.

Existing fixture counts are calibration examples, not universal quotas. There
is no single props-per-square rule. A circulation pass alone cannot establish
that a room is sufficiently furnished.

## 4. Circulation and placement

Compose spaces as if ordinary people live and work in them. Physical clearance
is necessary, but does not make a placement believable or useful.

- Plan continuous five-foot circulation routes using actual model bounds.
- Keep entrances, door swings, windows, stairs, landings and workstations usable.
- Keep the full physical door opening and both approaches clear. A clear
  centreline does not excuse shelving or furniture covering part of the doorway.
- Loading platforms need an open cargo face. Do not put a balcony guard rail
  across a working loading doorway or hoist transfer path; preserve the deck
  and structural supports when adapting a source balcony for this purpose.
- Doors between rooms already visible on the same map offer door-state controls,
  not a redundant view/travel action. Entrances to another map retain navigation.
- Shelves and equipment require access from their working/front side, not merely
  an adjacent reachable cell.
- Chairs face tables, paired benches face each other, and wall fixtures face into
  the room. Table groups receive appropriate seating.
- Objects rest on measured support surfaces. Do not assume a model's bounding
  maximum is a flat tabletop; stacked goods also require physical support.
  Inspect whether an asset already contains several stacked objects. Do not
  duplicate a whole shaped hay pile on its narrow top or bridge unsupported
  parts of the upper pile over empty space.
- Inspect authored orientation instead of inferring it from an asset's name.
  Avoid floating, sinking or intersecting fixtures.
- Identify the actual functional face of each model: a hearth's firebox, a
  bunk's ladder, a bed's headboard, cabinet doors and a workstation's operator
  side. A generic forward direction is not evidence of the correct use side.
- Put normal domestic beds close against a suitable wall at the head or unused
  side, with access from the room. Do not leave arbitrary wall gaps or float
  beds in the middle unless the brief intentionally requires that arrangement.
  Keep the ladder and at least one usable bedside exposed, not trapped between
  the bed and a wall, another bed or storage.
- Mount hearth backs against their appropriate wall with the firebox facing a
  clear working/sitting area. A reachable cell behind the hearth is not access.
- Reuse assets only where their actual function and construction are plausible.
  The farm stable uses shared outdoor watering, not a masonry quench trough
  duplicated in each stall. Preserve real stall and animal-handling space.
- Retained native open structures may constrain storage: stock existing edges
  and vertical footprints rather than forcing more fixtures into occupied space.
- Exterior props need an identifiable outdoor use and a coherent relationship
  to the building. Group practical supplies by an appropriate wall or work
  area; do not scatter indoor dining furniture, exposed crockery or open food
  stock away from the house merely to fill the yard.

## 5. Window placement and physical surrounds

- Interior panes represent the exterior's general wall, floor and distribution
  pattern. Exact projected-coordinate matching is unnecessary.
- Decorative placement and playable access pairing are separate concerns.
- Panes face into the room and mount flush on the actual interior wall, including
  generated walls. Frames must not protrude incorrectly.
- Preserve declared along-wall positions instead of forcing panes to cell
  centres. An opening that straddles grid cells must clear every affected cell;
  saved passage validation still binds it to its declared source representation.
- Walls surround rectangular, arched and other shaped openings correctly.
  Physical infill must retain valid passage clearance; a non-colliding visual
  patch is not a repair for a physical wall gap.
- Windows and other wall-mounted furnishings participate correctly in cutaways.
- Mounting checks sample the surrounding wall face and pane separation. Do not
  require a solid wall backstop inside a deliberately playable window aperture.

## 6. Window travel and accessibility

- Every visible window has a corresponding usable entrance/exit, including
  upper-floor, gable, chapel and workshop windows.
- Clearance follows the actual opening: normal windows admit Medium or smaller
  creatures, small windows admit Small/Tiny, and Large creatures require
  explicitly larger openings.
- Preserve bidirectional travel and existing climbing, flying, holding,
  descending and falling rules, including actual exterior elevation.
- An upstairs exit must not silently deliver a creature safely to ground level.
  Overhangs and other obstructions remain physical constraints.
- Furnishings must not block the approach, opening or destination.
- Traversal does not imply unsupported shutter, opening or breakage mechanics.

## 7. Purposeful color and material variation

Use any suitable colors that support the building, trade, climate or theme.
Natural wood, green, dusty blue and muted burgundy are an established starting
palette, not a limit.

Encourage intentional variation in merchandise and props as well as fixtures:
cloth bolts, yarn, garments, jars, books and other goods need not repeat the same
colors. Color-rich stock is appropriate in a tailor or weaver; other rooms may
benefit from more restrained accents.

- Keep the overall composition coherent, rather than assigning every object an
  unrelated bright color.
- Recolor intended components selectively. Preserve texture detail, shading,
  transparency, geometry and untargeted materials.
- Own mutable appearance state per material/group; do not alter shared source
  materials or leak one object's appearance into another.
- Save each object's appearance. Reopening, regrouping or reapplying a theme
  must not reshuffle its colors.
- The current herbalist favors green/wood, the weaver mixes recurring colors,
  shops coordinate merchandise sections, the tailor favors blue/wood fixtures,
  and homes/hospitality favor wood with accents. These are examples, not palette
  restrictions on future buildings.

## 8. Structural and asset correctness

- Use approved kit-native composition, not cladding on an unsuitable legacy
  layout or a silent fallback to the old generator.
- Preserve authored proportions and uniform saved instance scale. Apply
  necessary intrinsic asset corrections without distorting individual instances.
- Walls, roofs, openings, floors and stairs must agree with physical support,
  collision, cover and sight behavior.
- Use level entrances where appropriate; retain genuine architectural steps,
  such as the chapel's. Raised buildings need supported access.
- Keep floor openings, stairs and landings supported and unobstructed.
- Respect baked-in equipment and actual available space.
- Follow [ASSET-INGESTION.md](./ASSET-INGESTION.md) for provenance, protection,
  asset calibration and delivery. A private pilot is not distribution approval.

## 9. Persistence and acceptance

Each building requires:

1. A purpose/capacity brief and an intentional layout/density/palette.
2. Exterior and every-floor visual inspection, both whole-room and close-up.
   Inspect functional faces, bed/wall relationships, ladders, stock clusters
   and the activities implied by the room, not just a distant overview.
3. Real-model placement, support, circulation and opening-clearance checks,
   including working-side access and stable, visibly supported stacks.
4. Relevant host/player door, stair and window traversal checks.
5. Save/reopen verification of connections, poses and appearance choices.
6. A separate review campaign or guarded update preserving existing user content.

Passability, fixture counts and automated tests alone are not visual acceptance.
Nearby-access checks must not pass a fireplace facing a wall or a blocked bunk
ladder. A wall-contact check must use the authored head/back/unused side, not
whichever bounding-box edge happens to be closest.
Review manageable batches and correct shared causes of repeated defects.
Reuse shared placement, window and appearance mechanisms rather than layering
ad hoc fixes over obsolete implementations; retain compatibility still in use.

## 10. Explicitly unfinished capabilities

Do not claim the following are complete merely because a review building works:

- Direct sight and spell targeting across separate-interior windows.
- Full automatic settlement-generation integration.
- Safe planner resizing/replacement of linked separate interiors.
- Adjustable per-building clutter controls.
- Further cellar/storey variants and massively expanded interior exceptions.

These remain separately tracked in [TODO.md](../TODO.md).

## 11. Village-support source designs

The first seven-design batch was rejected for recycling existing building
shells and has been retired. On December 1, the user approved the replacement
source-backed exterior/layout concepts, then accepted all seven playable
structures after navigation review, wall-join repairs and the storehouse
planking corrections. Preserve these accepted designs during later work.

| Design | Purpose and capacity | Typical setting |
| --- | --- | --- |
| Storehouse | New T-plan warehouse with a delivery/loading area and bulk-storage wings; mixed stock, packing and tally provision for 2–4 workers | Working village or small town |
| Covered shrine | Authored Temple rotunda: circular, six-column, all-sided covered worship for about six, with an unobstructed approach | Village, estate or busy road |
| Neighborhood shrine | Side-entry short nave and rounded sanctuary for 8–12; four short pews, a small ritual table, candles and text/offerings storage | Town neighborhood or larger village |
| Wayside altar | Authored ribboned cairn, offering bowl, outdoor bench and uncovered gathering apron | Road, hamlet, farm boundary or remote path |
| Watch post | Authored Village stone-and-timber tower for 2–4 guards; records, supplies and one rest berth below; native external ladder to the covered watch deck | Village perimeter or small town |
| Raised lookout | Authored Camps palisade lookout for two; roofed open-sided deck, guarded access and native external rear ladder | Rural outpost, road or settlement edge |
| Checkpoint | Native palisade gate/walls with a separate unstocked canopy, records desk, guard kit and a clear inspection/road lane | Road entrance, market boundary or town gate approach |

These are new asset-backed compositions or whole authored structures, not
renamed cottage/barn profiles. The circular covered shrine, ribboned cairn,
roofed lookout and authored ladder access are approved changes to the earlier
generic descriptions. The six-map navigation review remains separate from
accepted campaigns. Its three enclosed interiors are purpose-led; both native
observation decks retain their authored exterior elevations and access.

Retain the general enclosed/open interior standards above. Open structures show
their actual contents from outside. Preserve the measured plinth/threshold
heights and grid-aligned approach to the rotunda steps. The small sanctuary uses
the Temple offering table as its ritual focus rather than forcing the larger
chapel altar across the rear-window route. Window representations need physical
surrounds and clear approaches, including the high rose and curved-apse windows.
Collision/support geometry remains authoritative but must not render as a
second roof, wall, floor or floating rail over the authored models.

The nave/apse join needs both overlapping shoulder walls and a complete upper
gable behind the half-cone roof. Check the actual rendered envelope, not just
its solid collision proxy. Storehouse interior flooring retains only upper plank
surfaces before flattening; lower joists and raised nail heads must not become
coplanar layers that flicker through the walking surface.

Use the plain name **Storehouse**: this is a warehouse with a loading area, not
a separate "receiving court" building type. Its floor uses source-sized plank
courses with varied boards and staggered end joints, not one repeated square
panel per movement cell. Vary boards within each course too, so staggering does
not merely replace square panels with repeated colour bands. Clip edge pieces
without stretching the source; keep the optional wire grid independent of the
flooring treatment.

Settlement roles are design guidance only. The review batch does not enable
automatic settlement generation or introduce population-selection rules.
