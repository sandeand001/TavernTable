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

**Match the asset to the job.** Select the available piece that fits the
function, scale, and formality of its setting, rather than reusing a nearby
generic default. A great hall calls for a ceremonial entrance; an adjacent
service door should still read as a service door. Fit the selected art to
the real opening and verify that moving parts and collision agree.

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
- **Size expansion is not a shape exception.** For every building, preserve a
  recognizable exterior-derived outline, relative wing/tower arrangement and
  entrance/connection relationships in the interior. Generate both from shared
  footprint data and compare normalized outlines. Do not invent a different
  room-map shape merely because the interior is expanded. A deliberate footprint
  redesign must update the exterior proposal too and receive approval; this
  standard does not authorize remodeling accepted saved buildings.
- Small homes must not accidentally become mansions. Account for expected
  activity and capacity rather than copying the exterior footprint literally.
- Open workshops and barns retain their native footprint rather than acquiring
  expanded interiors.
- Unenclosed city walls, wall-walks and their access stairs share the exterior's
  physical map. Do not create a duplicate interior map for outdoor circulation.
  Real enclosed wall chambers or passages require a separate explicit design.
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

### Modular outdoor walls

- Compose longer walls from repeatable, unscaled bays. Match the actual source
  pitch; do not repeat a standalone assembly's shortened ends, returned corners
  or access stair at every join. Caps and returns belong only at exposed ends;
  closed runs have none.
- Keep stairs as deliberately placed access attachments. Extending a run must
  not duplicate its stair or obstruct an existing stair landing.
- Collinear and non-right-angle connections need real joined masonry, deck and
  parapet geometry, not overlapping sealed ends or a rotated 90-degree corner.
  Preserve the selected wall headings without silently forcing right angles or
  inserting a tower at every bend.
- Preserve a continuous five-foot patrol route, matching deck elevations,
  collision, visibility and support through each join. If a tight bend cannot
  meet those requirements, show the conflict explicitly rather than hiding a
  gap, narrowing the route or allowing movement through stone.
- Reuse shared wall construction, rotation/snapping and edit/Undo behavior, not
  a rectangular building's interior-join mechanism. The complete wall run,
  corners, stairs and walk remain in the same exterior physical map.

The native city-wall controls are in the DM's Terrain panel under
**Hearthfold city walls**. Place full bays or extend either endpoint with a
relative turn in degrees; headings are not restricted to cardinal angles.
New extensions omit stairs unless explicitly requested. Select a segment to
edit its position/stair offset or remove it. Endpoint snapping previews the
actual joined collision/deck geometry as a wireframe without changing saved
terrain; Apply commits it, while Cancel or Escape discards it. Terrain
Undo/Redo applies to committed changes. Unsupported branching, obstructed
stairs and invalid tight or intersecting joins must report a conflict, not
silently alter the requested layout.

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
- Size spiral wells for their intended use, with normal-rise treads and a solid
  floor-level upper landing. Align the guard opening with the actual exit route;
  showing only three descending treads must not remove the connecting landing.
- Lower stair entries and the first visible treads must open the ordinary
  traversal interaction, including compact spirals. Preserve top access and
  normal wall, furniture and creature click occlusion.
- Clip decorative floor skins to the same actual shaft as the physical floor and
  grid. A valid opening must not remain hidden under complete timber tiles;
  preserve supported flooring at the corners of a round well's bounding square.
- Authored stair and angled patrol guides must support ordinary full-size walking,
  not only scripted crossing or collision probes. Dense physical guide points
  charge actual travel distance rather than an extra five feet for every sample.
- Keep the full physical door opening and both approaches clear. A clear
  centreline does not excuse shelving or furniture covering part of the doorway.
- Loading platforms need an open cargo face. Do not put a balcony guard rail
  across a working loading doorway or hoist transfer path; preserve the deck
  and structural supports when adapting a source balcony for this purpose.
- Doors between rooms already visible on the same map offer door-state controls,
  not a redundant view/travel action. Entrances to another map retain navigation.
- Cross-map doors face the creature in the direction of travel. When entering
  a building or passing between rooms, keep the camera's bearing relative to
  travel. On a building exit, place the camera ahead of the outward-facing
  creature, looking back at its face and the door behind it, regardless of the
  indoor viewing angle. If foreground masonry or a covered approach blocks that
  view, frame the sprite and doorway from inside the obstruction, on the same
  bearing. Do not carry this automatic close-up into the next room. Use the
  same bearings for **View area** without moving a creature. Selecting a map
  directly still restores its own saved view.
- Exterior-only native buildings cut away only the connected roof range above
  the selected or focused creature. Unselected creatures and open courtyards
  do not hide roofs. Restore the roof on deselection, departure or standing
  on/above it; keep roof collision, support and saved geometry unchanged.
- Native open-sided roofs must not intercept a selected ground creature's
  ordinary walking clicks. Preserve real wall occlusion and roof selection for
  flying, climbing and on-roof creatures; this is a picking rule, not a collision
  exemption or a separate stable interior map.
- A gatehouse road arch stays at road level. Raised tower openings connect to
  their actual tower floor and wall-walk sill, not a ground-floor substitute.
  Wall-walk entrances do not invent floating porches when no wall is attached.
  Its road-level entry uses the exterior's stone floor and walls, including
  authored partitions; remove obsolete timber floor skins rather than covering them.
  Carry that stone finish through both middle tower rooms. Retain timber floor
  skins only where intended, such as the upper wooden machinery house.
- Distinguish an outdoor stone parapet walk from its cutaway wooden machinery
  house. Remove obsolete interior floor skins outside that house rather than
  layering another floor over them.
- A native portcullis reuses saved door state, its original unscaled model and
  measured lattice collision. Its capstan offers state controls, not travel to
  the gateway; player commands require proximity and sight to the actual wheel.
  DM controls retain their normal override. Occupants do not prevent lowering:
  the DM adjudicates displacement and damage, with neither applied automatically.
  Animate gate travel for existing outside host and player observers, preserving
  progress across presentation rebuilds and reversals. Reopening a saved gate
  initializes at its saved endpoint. Public clients use a separate movable
  original, not a duplicate static pooled prop. Long snapshot/frame stalls must
  not skip its visible travel. Collision still follows authoritative door state.
- Clicking an outdoor wall walk offers normal supported walking, climbing or
  clear flight with full creature clearance and movement costs, plus DM camera
  focus. Freestanding walls remain on the actual exterior map, without an
  invented interior. Gatehouse detail-view transfers require first reaching the
  real exterior parapet and retain a supported return landing. Mantling its
  higher coping must end on actual supported stone with full body clearance;
  ordinary movement limits and partial-climb holds still apply.
- Keep the full physical door opening and both approaches clear. A clear
  centreline does not excuse shelving or furniture covering part of the doorway.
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

## 12. Castle source-design review

The user rejected the entire first December 12 castle proposal: its monolithic
keep, wall/gate gaps, inconsistent corners/turrets, inconspicuous main entrance
and inventory-like rectangular rooms are not an approved baseline. Rebuild
castle architecture from individual source pieces and original layouts. Shared
geometry/rendering/furnishing helpers remain reusable; the old complete keep
and previous room templates do not.

The six supplied reference images are inspiration, not plans to reproduce.
The replacement review proposes these distinct relationships:

| Proposal | Architectural identity | Connected activity programme |
| --- | --- | --- |
| Alder Court | Unified castellated hall/private range, broad round library without a central pointed mini-tower, and a continuous roofed cloister | Guarded entry, hall, exterior-shaped library/gallery and private/service ranges |
| Three-Gate Bailey | Two irregular wards, round towers and a tall Hall between unequal wings | Cart Gate, Well Gate and paired Hall doors; working garrison, household and separate watch and supply stairs |
| Honour Spire | Steep-roofed cross wings, conical turrets and one dominant inhabited spire | Receiving gallery, dining/hearth hall, side chapel, great stair and rear kitchen/buttery circuit |
| Minster Ward | Ambitious four-quarter fortified township, corner/junction/centre towers and occupied/spired precincts | Separate minster/learning, civic/market, manor/household and craft/service quarters connected by guarded streets |
| Crownbridge Citadel | High bridge, setback crown and consistent square-battlement defences | Receiving, apsidal audience hall, radial library, council tower, screen passage, restricted vault, guard and solar |
| Mountain Stair Eyrie | Occupied terraces, switchbacks and a royal crown anchored to the mountain | Road intake, supply/repair/water, armoury, petition court, archive/council branches and controlled private ascent |

Make the main approach and front door legible in the exterior itself. Curtains
must meet their gate flanks with real masonry, not a visual gap or a decorative
bridge over missing wall. Use one coherent corner/gate-flank tower and cap family
within each defence set; a taller principal tower can have a distinct role.
Measure whole roof coverage too: native eaves span two metres down the slope,
but middle slope pieces extend it by one metre, not two. Retain original scales.

Plan public, service and private routes before stock. Kitchens must serve halls;
stairs must land in circulation; bedrooms must not become routes to unrelated
rooms. Use connected galleries, apses, round rooms, screens, stairs and courts
where the architecture calls for them. Do not scatter independent rectangular
inventory rooms or fill every room with regular rows. Formal hall seating and
architectural rhythms are purposeful exceptions, not a universal furnishing
algorithm.

The December 13 Alder sprite walkthrough reopened castle interior design.
The source studies and linked-room prototype are evidence, not an accepted
layout. Write the room uses and public, household and service routes before
deriving doors from the enlarged outlines. A wing name does not justify a
combined room. For each great hall, review the actual throne facing and sight
from the entrance, room capacity and the reason for open floor area. Confirm
that these reads hold at sprite height before extending the layout to other
variants. Track the reassessment in [TODO.md](../TODO.md).

A great hall needs both an expansive plan and a deliberately tall section.
Reserve the open upper volume before assigning occupied storeys or stairs;
upper rooms belong outside that void, and any partial gallery needs a supported
edge and its own route. Review ceiling height, roof structure and suspended
fixtures together. Earlier upper-storey counts must not force a floor through
the hall. Furnish for the chosen feasting capacity with grand tables and seating,
not chapel pews. Pair coherent household livery, banners and heraldry with
appropriately mounted candles, candelabra and chandeliers. Preserve service
routes and ceremonial space without leaving the room barren.
Authored candle flames remain visibly emissive even when their fixture is not
selected for one of the room's limited point lights.

The previous fixed 79-case archive layout is rejected. Preserve the dense archive
purpose through radial subject collections, reading/sorting work, restricted
storage and usable routes rather than treating a bookcase quota as the design.
Measure rotated native fixture footprints, doorway landings and five-foot
circulation. Use proper support surfaces for tabletop stock. Source-sized floor
and wall linings can be clipped at room edges without stretching originals.

The dense archive belongs within these castle interiors, not a separate
standalone building/project. The current source review furnishes Alder's actual
round library and connected intake/sorting gallery, and Crownbridge's existing
west records wing. Full original bookcases, subject bays, handling work and
protected manuscripts share the real castle floor and its hall/stair approaches.
Counts describe the resulting layout, not a compulsory quota for every castle.
Validate the actual native fixture identities/footprints and five-foot shelf
access, including other furnishings in overlapping joined rooms. A per-room
check alone can miss a desk or chair intersecting a neighbouring room's shelves.
Retain the approved exterior shapes and existing Minster/prison programmes.
The user accepted these archive interiors for now on December 13. Later
gameplay/save qualification remains separate; source-plan clearance is not
live actor-traversal evidence.

Upper interiors must account for every deliberately occupied storey, including higher
embedded crown/watch bases: timber pavilions rise three metres per floor;
masonry floors, drums and towers use four-metre source storeys unless the revised
design explicitly reserves a taller open hall. Partitions retain the whole host
outline and independently entered circulation; a named programme is not a
substitute for its actual working, household, records or guard furnishing.
Plan related seating as a complete group before committing its furniture.
Native tabletop stock must fit its support and rest on an actual mesh surface,
not the top of a decorative backboard's bounding box.

An upper stair opening must cut every overlapping floor, including adjoining
host floors and edge tiles. Shader clipping and connected graph labels are
insufficient: ray-check open wells and intact surrounding floor geometry.
Fit inward-facing original interior windows to exposed walls without crowding
doors, stairs or tall furnishings. Retain the Minster alarm frame's original
pose and its full-scale service ladder, including the upper landing/stub.
Only tightly necessary local ground furnishing moves may clear the new vertical
access; record those moves explicitly and preserve the accepted exteriors,
packed ground archives, prisons and undercity. Upper source-design approval and
playable integration remain separate gates.

The user liked the replacement directions on December 12 but required less
repetitive fenestration and genuine exterior/interior shape correspondence.
Crownbridge's exterior and window rhythm are specifically retained; its source
recipe is checked unchanged. Mountain Eyrie's arrangement is retained while its
window bands are reduced. Use solid masonry between purposeful openings rather
than window modules on nearly every bay/storey. Source-panel selection counts
are a review aid, not a universal artistic quota or a substitute for looking.

The current ground/terrace comparisons use native scale, shared exterior
footprints, the same outdoor fortifications/bridge/landings and explicit shape
overlays. Tests must reject changed aspect, misplaced wings, a rectangular
substitute for a round tower/library, and displaced entrance anchors even when
an intentional uniform expansion is allowed. Earlier accepted buildings require
a separate audit/opt-in correction; do not silently regenerate them.

The enlarged Minster study has four occupied quarters, with towers at the four
outer corners, four cross-wall/outer-wall junctions and centre. Each quarter has
a distinct use and multiple buildings/spires. Main street paving, working
earth/gravel yards and planted gardens must read differently; a garden being
turf does not imply the remaining bailey should also be lawn. The
[playable Minster review](#minster-ward-study-01) is a separate authored
township, not a general settlement generator.

Do not substitute repeated housing plots, identical house counts or slight
rotation jitter for a lived-in precinct. Minster's revised study uses joined
ranges, different roof/material/height profiles, open stalls and shelters,
and coherent quarter courts/frontages informed by the activities they serve.
Retain the four distinct quarters and nine defence anchors while allowing
their populations and building arrangements to differ.
The user explicitly rejects haphazard/disorderly variation: use aligned
frontages, framed courts, stepped massing, different wing depths and integrated
landmarks instead of arbitrary rotations or scattered plots. Primary streets
must not run through building footprints.

Underground programmes follow purpose, not a compulsory cloned prison.
Alder proposes a service cellar; the bailey proposes guarded stores/strongroom
and two holding cells; Crownbridge proposes foundation stores, an independent
cistern, secure/evidence rooms and one holding room; the eyrie proposes
rock-cut stores and a separate clean-water tank. No separate dungeon is
proposed for Honour Spire in this pass.
The small holding rooms alone do not communicate convincing castle prisons.
The bailey and Crownbridge now each propose a dedicated B2 gaol, reached through
the existing B1 keep shaft, with four barred cells, guarded intake, controlled
circulation and washing/common/effects rooms. Validate actual cell-door/bed
models, solid partitions and the four-metre inter-level connection. A shared
wall between prison cells must not automatically become an unguarded doorway.

Minster is explicitly a full adventuring undercity, not only narrow drains:
three connected layers, distributed city entrances, an external service exit,
chambers, non-linear galleries and alternate descents. The current source
study contains 19 principal chambers, 18 gallery routes and four inter-layer
stairs. Bind cellar/crypt outlines and surface hatches to actual source hosts;
validate proposed yard/external entrances against their own landing areas.
The wider undercity may extend beyond individual above-ground buildings.
Keep narrow utility channels distinct from party-width dry galleries. Check
gravity fall, protected water/crypt separation, real stair geometry/reserves,
dry surface approaches and furnishings along required routes. A validated
graph alone is not proof of usable source geometry or character traversal.
These are architectural design constraints, not sanitation certification.

The board contains six matched furnished ground/terrace models, nine
below-level proposals and 26 furnished upper-elevation plans covering all 86
occupied source storeys. Sixteen district details make Minster's upper
furnishings inspectable without relying on a tiny whole-town overview.
The 100-view source review is not six implemented gameplay castles.
Its source catalogue includes
1,265 measured originals across thirteen packs, including all 82 Dungeon
originals; no model is stretched to fit a room or stair rise.
Exterior entrance detail views explicitly cut away foreground fortifications
for inspection; ordinary exterior silhouettes remain intact. Design checks do
not qualify full floor topology, game collision, sight, roof/cutaway behaviour,
host/player travel or save/reopen. Closed hatches/secure doors in the proposal
are not working terrain openings or integrated travel commands. Those checks
follow architectural approval.
Terrain/bridge/cliff forms remain illustrative site studies until qualified.

### Alder Court

The Alder Court sprite review replaced the continuous-floor plan with linked
room maps. Only deliberately open joins share a room map: the library and intake
gallery, and the private range and its joined cloister. Keep the approved room
outlines, native fixture scale, openings and relative elevations. The host's
active room renders on its own so upstairs floors cannot cover the sprite.
Show only the uppermost steps of the lower flight through its actual well,
and hide them when a hatch closes. Guard the unused sides of open wells.
Collision and sight still use the real geometry.
Stacked stair flights preserve
the approved well centres and check swept actor clearance across maps, not just
landings. Test both directions again after loading the original furnishings.
Click the stair tread or opening itself; do not add a visible spiral marker.
The host validates travel without sending an unseen board to the player.
The Alder 02 review uses its checksum-pinned source export. The Great Hall
uses matched arched windows and heraldic hangings in three equally spaced
pairs between the piers, with paired hunting tapestries in the end bays.
Two matching bays flank the recessed, fixed stained-glass rose on the throne
axis. The rose is not a travel opening. The source packets remain intact.
A closed cross-room doorway
projects its own clickable opening, not the hidden destination map. Reuse
the boundary-wall cutaway on the actual room footprint, including its piers,
glazing and wall-mounted scenery, not the padded grid edge. Active room
cutaways are render-only: the physical roof and walls still govern collision
and sight. Do not truncate the Great Hall using the frame of a nearby upper map.
The native route goes directly from the courtyard to the Great Hall.
Fit the original arched surround, heraldry, and two iron-banded leaves to
each side's masonry at its own scale. Both leaves swing toward the hall,
with one saved state across the two maps. Preserve the knight statues and
put the outdoor guard post beside the approach, not across the aisle.
Do not use the ceremonial treatment on the pantry door. The separate
linked-room review retains its receiving-to-hall entrance.
Use wall-backed sconces in the galleries and bracket lanterns
in service and watch rooms, not tabletop candelabra suspended in mid-air.
Keep serving supplies on the kitchen route and dispatch records in dedicated
scroll racks. Put watch seating or lockers against the ground-level turret
walls, away from the door and stair approaches; keep upper landings clear.
For the native review, the kitchen and serving pantry connect through an
enclosed serving hall with stock against one wall and an unobstructed route
between the two working doors. The walls remain visible when the roof cuts
away. The exterior uses native textured stone modules and meets both buildings,
not a courtyard canopy or blind exterior doorway.
Keep delivery access to the kitchen and a controlled service door into the Hall.
Keep the private wing's side wall in line through both storeys. Centre the
arched doorway in the outermost front bay, not on the corner. Move the entire
arcade, its column footings, roof, paving and arrival point inward together
onto that axis. Leave the garden intact and keep the paving at its original
grade up to the sill. Seat the slate above the capitals and keep the adjacent
sitting-room casement clear of the ridge and the Hall wall.
The outside door enters Guard & antechamber. Walk straight down the east
gallery through its end door into the guarded stair. The stair room occupies
the rear corner, with the private Hall door on the right-hand wall as you
enter. Keep the spiral aligned with the original upper well and landing.

The indoor route runs from the last bay beside the throne through a locked
timber door directly into that stair room. Keep the front of the Great Hall
closed to the antechamber. Keep the paired hunting tapestries above the rear
lintel and the way from the formal aisle clear. Upstairs all five doors show
the same face to the Household landing and swing into the rooms, including
the upper stair room. Mark the principal chamber with paired heraldry. Align
the royal canopy, foot chest and runner with its door, and keep both sides of
the bed accessible past the fireside seats and the lord's writing desk.
Do not expose the provisional courts as a playable area of the native save.
Keep the separate standalone layout review unchanged.
For the native exterior, map the real unscaled thresholds to the enlarged
rooms without projecting neighboring room geometry into the outer ward.
Fit both ends of each ward entrance to its own stone opening with one shared
door state. Keep the braced kitchen entrance and the public entry.
The native archive uses one locked solid iron door from the rear of the Hall;
both former outside bays are masonry without misleading entrance dressings.
Retain every existing casement's size limit and physical approach. Fit the
visible opening through stock stone and nearby parapets; inspect its width and
height rather than testing only a center ray. Preserve the open join between the
intake and round library and its upper stair.
Use square-headed timber leaves with iron hardware throughout the ordinary
keep rooms. Household trim may be simpler, but service and guarded doors
use the same leaf shape. Keep the dressing-room swing clear of its bench.
Face curtain-turret doors into the courtyard, clear of the joined walls.
Keep each native turret's silhouette and footprint. Alder uses its six
turret guardrooms and interior stairs for all five curtain walks, with paired
doors from both gate turrets onto the higher gate deck. There are no outside
stair flights, contrasting approach pads, or ramps beside the main gate.
Fit both the rendered masonry and collision to the actual door openings,
connect each interior landing to the measured deck height, and preserve
continuous support across native wall bays. Test with a sprite starting
in the courtyard and returning through the working doors.
Fit the turret's arched iron leaves to the round bases and the braced
timber leaves into continuous stone reveals at the rectangular deck exits.
Fit the timber header to the stone reveal separately from the walking opening
so the gate-turret frame stays under the deck. Align the entrance knight
statues to face the approach, using the model's actual visor and sword as
the front reference rather than the source yaw.
Hang both types to open away from the circular landing, leaving the full
standing floor selectable around the guarded well. Allow for the moving
leaf's full thickness at the hinge so it clears the stone jamb.
The original portcullis travels in the gate vault, not above the battlements.
Players raise or lower it only from the inside wall lever; the grate never
offers an ordinary hand-operated door. The DM retains an override. Fit its lowered edge to the native road sill and its
top beam past the arch crown; the raised grate must still clear a walking
creature without projecting through the gate deck.
Keep each open turret top on the same board as the ward. Use the exposed
stone deck built into the battlements, without the coplanar timber floor.
Extend the interior stairs to a fitted iron-banded hatch that opens clear of the
landing, supports a creature when closed, and can be reached from below.
Keep the rim and hinge seats fixed in the stone, with an exposed rim at the
finished deck. Pivot only the lid, on the edge opposite the stair's roof-side
exit. Check the rendered face of all six rims, not just their mesh positions.
Terminate the last handrail under the closed lid, with a supporting end post.
Match the Great Hall's exterior rhythm to the three mirrored interior pairs:
one upper sill line, matching arched surrounds, and two rear arches flanking
the fixed rose. Retain the native buttresses and smaller adjoining roofs.
Use the smaller usable opening to qualify travel: two Hall casements support
Medium creatures, and the others have recessed lintels for Small and Tiny
travel, as in the other stock arches. Use stone in exterior blind bays.
Fit the buttery's square iron-banded lid below the finished floor surface,
with guards on the sides of the well and its handrail below the lid. Keep the
landing approach and the existing spiral stair route.
Run `npm run manual:design:browser -- --grep "Alder Court keeps the revised hall"`
with the private asset configuration to verify native fixtures, host/player
travel, the unseen-room check, wall restoration while orbiting, and durable
reopening in a disposable campaign.
Use `--grep "Alder native ward reaches"` for the turret route and gate deck.

### Three-Gate Bailey (Study 01)

The third gate is the paired entrance straight into the Great Hall, not a third
portcullis or a lobby. Follow the dry road through the Cart Gate and Well Gate.
Each grate starts raised and responds only to its own inside lever or a DM
override. Keep the cart lane, horse approaches, well and muster ground clear.

The stable and inspection shelter are open bays in the outer ward. Use the
native thatch on supported posts, not a complete stable model with gates and
stalls hidden in its mesh. Put the mangers, tack and short divider in the
stable, the weighing and tally station in the inspection bay. The ready room
leads to twelve two-person bunks for 24 guards. Give the workshop a level
cart turning apron where the delivery and issue paths meet. Keep their doors
distinct and the staff lodging accessible past the range. Walk the turn at
normal speed in both directions. A level stride needs continuous support,
and a move that stops short must end on the paving under the walker, not
the next section of road.

The revised working buildings supersede the partitions on sheet 5. In the
6 by 18 m workshop, the cart door and issue door open onto the same 6 by 8 m
stock floor. Keep a clear cross aisle at the counter and a level join to the
6 by 6 m repair bay. Only the rear 6 by 4 m armoury gets a locked door.
Use the existing two side windows to light one staff common room. Fit the
table for four, laundry and screened basins around a clear route from the
yard to the private four-bed room. Retain the exterior openings and paths.

Reserve the Hall's full height to the ridge. Face the throne down the centre
aisle between six eight-seat tables. Suspend the three chandeliers from real
ties. The three high front lancets and one rear lancet cut through both stone
courses. An opening above the entrance may share its axis, never its vertical
extent. Check both faces of each opening; only a creature that fits and can
reach the sill can pass. A Medium flier fits a Hall lancet, not a stock sash.

Trace three separate stairs and their working routes:

- **Supply:** receiving to the B1 cellar and bulk stores. The ground-floor
  route continues through the kitchen and serving pantry into the Hall.
- **Household:** the east passage and locked door near the throne meet the
  private stair. The linen gallery serves the lord's chamber, solar and guest
  room beside the Hall, not over it. Continue up to the east terrace.
- **Watch:** enter from the west guard post. Climb to the low kitchen roof
  and high lookout, or descend past the B1 treasury and two holding cells
  to B2 intake, four individually locked cells and the washing/effects room.
  No internal supply or household route bypasses the guard post.

Enlarge the enclosed room plans horizontally by 1.75 where indicated, not
the fittings, heights, towers, open bays or patrol routes. Fit shared doors
to both ends of a change in scale. At the west guard post, give the straight
door frame a flat stone bay on both sides of the round tower. The floor edge
must follow the jambs even when the near wall is cut away. Keep the paving
around each spiral continuous from every doorway to its flight.
The 18 ward towers, tall watch
and east terrace have 20 working hatches. All rims stay exposed and fixed;
the closed lids support a walker. Connect curtain walks at 4.2 m and the
two raised gate decks at 6.2 m through the corresponding turret landings.

Run `npm run manual:design:browser -- --grep "Three-Gate Bailey"` with the
private asset configuration. Walk both the keep and the working yard with a
real character. Test independent levers, native openings, hatch operation
from below, player room visibility, door travel and the exterior exit camera.
Check the edges of the doorway as well as the sprite: a flank tower can mask
one side of the entrance without crossing the centre of the view.
Check an invited player entering and leaving a gate turret. Only roofs over
the room should subdivide its cutaway; retain the player's sight limits on
the ward beyond the open door.
Cold-open the same disposable campaign. Loading scenery in a different order
must not change the save revision, placement order or matching sight and
cover data. Verify the character, focus, camera, movement and changed doors.

### Honour Spire (Study 01)

Use the `chateau` packet for checked original models, not its old room
allocations. `generateSpireNativeCastleReview` builds only on an independent
blank location. The dry gate road, porch, paired receiving doors, grand stair,
raised Hall and throne share an axis. The guard operates the raised grate at
the inside lever; the DM can override it. Walk the entire curtain at 4.2 m
and use the gate flanks for the 6.2 m crossing. All six towers terminate
under their cones. There is no roof exit or underground level.

The 55 enclosed house maps use 1.5 times the plan dimensions, not enlarged
objects, heights, steps or openings. Use both open returns of the guest
gallery without extra doors. Recess the two original 4.2 m flights by
0.2 m. The grand stair uses full-width, moss-free slabs in the pale marble
of the receiving gallery columns. Match all 16 measured supports and show
the same uninterrupted treads from the landing. Leave the weathered stone
on the kitchen serving stair. Put the approaches 0.45 m beyond each end of the 8 m run so a
30-foot move covers the flight in either direction. On a continuous spiral,
begin the next ascent **after** the level landing wedge. From above, the
descending treads should be visible and selectable only through the open
well, and only when the lower map is visible to that player.
Keep the entire Hall open at +8 m. Four eight-seat tables flank a clear
3.52 m ceremonial aisle. Hang the lights over the tables from the trusses,
and fit the three west and two rear high panes inside their stone reveals.

All 29 controlled doors, including the two iron leaves, start shut and
locked. Use the standard DM controls. Check public access **before** opening
controlled doors on a disposable copy:

- **Public:** porch, reception, grand stair, raised landing, paired Hall
  doors, chapel and drawing room. Click the Vestry door from the chapel
  aisle and return from the tower. Only the local panes represent the
  windows here, not the separate court facade. The guest stair is controlled.
- **Provision:** west delivery, hot kitchen, serving stair, buttery, Hall.
  Clear dishes through the separate rear room and northwest spiral to the
  scullery. The staff bunks sleep six; the watch bunks sleep eight.
- **Household:** enter the northeast stair from the garden lobby or the
  guarded passage behind the throne. Keep the royal bedchamber, dressing
  room and study independent. The southeast stair serves the guest gallery.
- **Crown:** use the rear watch entrance or the guarded passage. The
  audience room, treasury and map room each have their own door off the
  stair; none needs to be opened to reach the lookout.

Run `npm run manual:design:browser -- --grep "Honour Spire"` with the
private asset configuration. Verify the starting locks, player visibility,
gate and door operation, both service routes, continuous patrol, exterior
arrival views and cold reopening. At the garden door, unlock for an invited
player, let them enter and return, then close and relock. Both clients must
agree on the Scout's position at each threshold without interpolating
between unrelated locations. Never persist the all-open route probe.

### Minster Ward (Study 01)

Use `generateMinsterNativeCastleReview` on an independent blank location
with the checked `manor` packet. Its 235 records include parts of corridors.
Build 122 maps in three coordinate systems, not a map per record:

- **Town and patrol:** keep streets, yards, curtain walks, gate crossings
  and roofs together on the 99 x 96 exterior. The 64 corner, junction and
  gate-flank floors share its native scale. Retain all 46 site uses and
  36 enclosed footprints. Align fronts along real streets; vary the depth,
  roofline and stock of the joined ranges and their working courts.
- **Rooms:** enlarge enclosed plans horizontally by 1.5, never the
  furnishings, openings or rises. The 25 ground and 29 upper maps contain
  93 occupied zones including the central watch. Of 84 building openings,
  36 face streets, nine join boards and 39 share a floor. Cut the common
  wall once. Walk through the 37 working leaves and two open arches without
  a map change. Recess the 135 windows in their local walls.
  Number storeys within each building, counting shared floors. Use the same
  name in the area selector, overview and connection labels, for example
  `Central watch - Floor 5: Lookout`. Keep elevations in the geometry, not
  in the room names.
- **Undercity:** join chambers and galleries into three walkable floors
  at -4, -8 and -12 m (84 x 68, 50 x 40 and 44 x 33 squares). Keep 1.5 m
  clear through bends and around open leaves. Keep all three floors dry.
  Continue the stone paving across the former B1 channels and B2 pools,
  with no basin cuts, submerged drains or projecting outlet. Preserve the
  grid origins for existing landings and saved positions.
  The DM can survey the whole floor. Publish only the invited character's
  chamber or passage and short, connected approaches to open exits. Closed
  doors stop the view without removing the adjoining walls. Apply the same
  boundary to scenery, other characters and their movement. Show a stair
  marker only with its supported landing.

Save Knight as the Scout's creature type on the sheet before placing the
token. Start outside the east Market Gate facing west in Physical movement.
Raise Market, Pilgrim, Cart and all four internal grilles. Lower
only Manor. Each protected-side lever and DM override operates one gate.
The grille is separate from the **72 locked doors**:

- Lock the 24 non-central tower street entrances. Unlocking **one** must
  give access to all four patrol circuits across 20 curtain runs at +4.2 m
  and eight gate bridges at +6.2 m. Reach the four-way watch from above
  without opening its diagonal street door.
- The 44 building locks include that watch door, the four guest bedrooms
  and the weaver's bedroom. Keep the guest reception, stairs and galleries
  public. Only the shared pilgrim chambers offer public sleeping quarters.
- Control the crypt (A), receiving cellar (B), provision cellar (C) and
  outside service outlet (E) **below ground**, not at the lids. From the
  craft yard (D), walk D -> S1 -> S4 -> S3 -> S2 -> D without unlocking
  anything. Check all 19 chambers and 18 galleries on a separate copy.

Keep the 18 x 18 m Great Hall open to its roof, with high sills at +5.70 m.
Four eight-seat tables flank the 3.1 m throne approach. Hang four chandeliers
from the ties and leave room for a fireside audience. Serve from the attached
hot kitchen and clear through the buttery. Keep bulk preparation above
cellar C, across the garden. Plated meals never cross the garden or the road.
Fit the market stalls and working tables with distinct goods supported on the
actual rotated planks. The review has 984 scheduled pieces, 230 additional
lights and 26 tabletop goods.

Register A-E and both watch roof hatches against their actual lower columns
and upper openings. Closed lids support walkers. An open hatch exposes the
fitted steps, not the other location. A 30-foot Scout can stop on a
supported tread and resume after reload. Within a location match **each**
incoming stair to its own well: B1 and B2 each have two from the floor below.
Show the descent only through the aperture and respect player sight limits.
The two exposed halves of the belfry ladder operate one 30-foot climb;
select a visible rung on each floor, not the bounding box of the lower rails.

Run `npm run manual:design:browser -- --grep "Minster Ward" --workers=1`
with the private asset configuration. Verify independent gates, the guarded
patrol and watch exit camera, market and keyless circuit, Hall service,
crypt and belfry. Have an invited Scout operate D, walk into the passage
and back, resume the climb and use the ladder both ways. The landing should
disappear and return without revealing the crypt. From beside the foot of
the ladder, a single click on a rung should walk the Scout around the rail
and offer the climb after arrival.
Check that both clients agree on the landing with no pending host edit.
Verify that a private lodger appears only while visible through the guest
door and disappears on closing and relocking.
Cold-open and travel on a copy. Compare placements, cover, sight records,
locks, pose and camera, not just the number of saved maps.

### Castle acceptance

Before accepting a castle, trace the full public, service, archive, household
and defensive routes from the real exterior. Check that the normal walking graph
reaches every intended room without a climbable window or provisional board.
Measure both sides of each authored threshold and compare the exterior and
interior route roles; passing a door probe by itself is not a layout check.
Each playable castle needs its own review and approval. Keep dry-land
approaches unless water, a bridge and its crossings are explicitly approved.
Do not regenerate existing castles or change their actors, movement mode,
accepted furnishings or separately parked gameplay work.
