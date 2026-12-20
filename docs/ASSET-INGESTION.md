# 3D Asset Ingestion Foundation

This is the repeatable contract for bringing new model packs into TavernTable.
`TODO.md` owns active pack-specific work; this file defines the common process.
Building composition, furnishing, window playability and purposeful color
variation must also follow [BUILDING-STANDARDS.md](./BUILDING-STANDARDS.md).

### Local native creature pilot

The [source record](../assets/animated-sprites/source-packs/characters/HEARTHFOLD-PILOT.json)
pins all 20 pack-animated designs: 16 original GLBs, the forward-flight
dragon, the edited Giant Snake, and finger-weight repairs for the mummy and
zombie. Their existing finger joints now move the actual hand surfaces; their
mesh positions, textures and animation curves are unchanged. The snake retains its green back and
yellow belly. A corrective shape straightens the tight part of the resting
coil only during locomotion. `Slither_Fast` reuses that gait at 1.7 times the
cadence and map speed of `Slither`; neither changes the sheet's movement
allowance. The coiled idle and threat display use the original shape.
All use their own skeletons and embedded clips. Ordinary authorized local and
cloud campaigns can select these appearances in Create Character without the
review flag. The releasable frontend includes the registered, hash-checked
encrypted envelopes only. The archive, fitting data, source record, raw GLBs
and keys stay out of the public package. In-game packaging approval is not
deployment approval.

With the project's existing authorized Hearthfold keyring configured through
`TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE`, run
`node tools\manual\open-creature-pilot.js "C:\Private\TavernTable-creature-pilot"`.
Use a private directory reserved for the review. The launcher opens Chrome in
the loopback-only local development workspace: no host sign-in key is requested.
The protected-model keyring is still required. It seeds a separate **Hearthfold
animated creature review** campaign with all 20 creatures in four spaced rows.
An existing four-creature campaign is not changed.
Closing that browser stops its host; rerunning the launcher reopens the saved
board without replacing placements. This pilot covers board movement, native
flight and expressions, not qualification for humanoid combat or traversal.

For **Bandit, Cultist and Dark Knight**, run
`node tools\manual\open-creature-pilot.js "C:\Private\TavernTable-enemy-review" enemies`.
This opens a different campaign and never reseeds the original 20. Each
enemy uses a fitted skeleton with individually weighted fingers and three in-place Quaternius CC0
motions: `Idle_Loop`, `Walk_Loop`, and `Sprint_Loop`. The meshes and textures
retain their Hearthfold license. These are locomotion pilots, not statblocks.

To reproduce the three fitted GLBs, put the original `HF_Chr_Bandit_01.glb`,
`HF_Chr_Cultist_01.glb`, `HF_Chr_DarkKnight_01.glb` and `UAL1_Standard.glb`
in a private directory outside the checkout. Run
`node tools\animations\prepare-hearthfold-enemies.js "C:\Private\EnemySources"`.
The tool checks the original fingerprints and produces private `_PilotRig.glb`
files. Only their registered `.ttasset` envelopes belong in the repository.
For the mummy and zombie, run the same tool on a private directory containing
the two original animated GLBs with `--existing-hands`.

For **Goblin, Kobold, Skeleton, Necromancer and Ogre**, use the five originals
in `Static/GLB/Enemies` listed in the source record and the same motion donor.
Run the authoring tool with `--encounter-enemies`. The fits retain the sculpt
sizes, including the Goblin's angled arms and the Kobold's raised heels and
articulated tail. Cloth is bound separately from the legs on the other four.
Open their separate saved board with
`node tools\manual\open-creature-pilot.js "C:\Private\TavernTable-encounter-enemies" encounter-enemies`.

For **Lich and Undead Knight**, use a private directory containing
`HF_Chr_BossLich_01.glb`, `HF_Chr_BossUndeadKnight_01.glb` and the same
`UAL1_Standard.glb`. Run `prepare-hearthfold-enemies.js` as above with
`--bosses`. The fitted variants preserve the original mesh sizes. Their
crowns, collar and armor use bindings fitted to the sculpt; continuous
garment panels follow the stride without being split between the calves.
The Lich's extra outer fingers have their own joints and visible skin weights.
Open the saved review with
`node tools\manual\open-creature-pilot.js "C:\Private\TavernTable-boss-review" bosses`.
This is a locomotion review, not a boss statblock or combat-action import.

For the other six bosses, prepare the six `Static/GLB/Bosses` originals
listed in the source record with `UAL1_Standard.glb` in a private directory.
Use `--remaining-bosses` instead of `--bosses` when running the authoring tool.
Open their separate board with
`node tools\manual\open-creature-pilot.js "C:\Private\TavernTable-six-bosses" remaining-bosses`.
Forest Guardian, Giant and Golem Titan have slower, weighted gaits; the
Demon Lord and Vampire Lord have independently bound wings and native
takeoff, hover, forward-flight and landing clips. Only those two sample
sheets are given a fly speed (60 ft). Existing campaigns are not reseeded.

The complete local pilot now covers all 79 archive designs. To reproduce the final
43 fitted variants, place the 19 remaining `Static/GLB/Enemies`, 14 `Townsfolk`
and 10 `Heroes` originals listed in the source record in one private directory,
alongside `UAL1_Standard.glb`. Keep their original filenames. Run
`node tools\animations\prepare-hearthfold-enemies.js "C:\Private\RosterSources" --complete-roster`.
The [fit data](../tools/animations/hearthfold-roster-fits.json) records source
fingerprints and per-sculpt bone and finger landmarks; it is authoring input,
not part of the runtime. Fitted hems follow the leading and trailing legs;
the long gowns have a shorter stride, and the Priest's trouser layers move
with the legs underneath the robe.

Open **all 79 on one map** on a keyless local host with
`node tools\manual\open-creature-pilot.js "C:\Private\TavernTable-full-roster" complete-roster`.
This creates or reopens **Hearthfold all 79 review**. In the opening view,
bosses are at the back, enemies in the middle, creatures and townsfolk on
opposite sides, and heroes in front. Scroll to zoom in. No campaign switching
is needed. The smaller saved boards are unchanged; their individual launcher
keys include `remaining-enemies`, `townsfolk` and `heroes`.
Existing campaigns are reopened without replacing placements. Gargoyle and Imp
have independently weighted back wings; the Harpy flies with its feathered arms.
The Ghost uses an airborne idle and two gliding paces instead of footsteps.
On their bestiary and combined review sheets, Gargoyle has a 60 ft fly speed; Harpy, Imp
and Ghost have 40 ft, and Ghost has Hover. These are sample settings, not imported
statblocks or abilities attached to an appearance.

The review flag is for seeding those sample boards, not a permission to see
or use the artwork. At campaign open the client requests available character
pack IDs, not model files or keys. `hearthfold-v1` adds 79 appearances and
`quaternius-character-v1` adds six; the six built-ins need neither. On Create
or placement the selected protected model still requires the existing authorized
delivery path. Search is confined to Create Character; it does not change the
native control for repairing a saved character without an appearance.

The `hands` board retains the earlier 31 humanoid appearances. The three
new boards exercise the other 43 with the same shared hand renderer.

## 1. Source record

Before copying an asset into runtime folders, record:

- Stable pack ID and display name
- Creator and canonical HTTPS source URL
- Redistribution license or explicit owner authorization
- Notice/license files that ship with the frontend
- Original archive or source-pack path
- Whether the pack is local-only, private-pilot approved, or production approved

Incomplete provenance is acceptable only for an existing legacy runtime asset.
A newly ingested asset must pass `normalizeAssetSource`.

The Hearthfold bundle folder is ignored by Git and blocked by newly started
local hosts. Fifteen Hearthfold packs have 533 selected encrypted models for
the current private biome previews and native building pilots; source details and
fingerprints are recorded in `assets/terrain/source-packs/hearthfold`. The preview uses the
`hearthfold-v1` key in an access-restricted keyring outside the checkout.
Derived cave tile fragments and sparse ground authenticate the original model
envelope and adapt its geometry in memory; no separate plaintext models are
distributed.
Restart older local hosts to apply the source-folder restriction. Production
delivery requires separate review of the included license and the VTT use case.
The approved city storage/hospitality batch reuses 87 compatible source mappings
and protects 41 missing originals from the existing seven-pack catalogue.
Its warehouse, counting house, three-storey inn and two-height tavern use the
shared modular composer and review/staging pipeline, with nine playing floors.
The warehouse's open loading-platform variant removes only its front rails and
posts through the existing component filter; the original envelope, plank faces
and below-deck supports remain unchanged. No extra plaintext model is distributed.
The inn has ten separately controlled guest-room doors, eight double beds and
two single beds, a furnished middle-floor common room and separate stair columns.
All seven newly used seat profiles use measured prepared-model contact heights
in the existing furniture interaction catalogue.
The tavern intentionally retains the approved orientation as drawn, rather than
being mirrored. The user also retained six lower-roof climbing constraints: two
counting-house upper front windows, two inn middle-floor side windows and two
tavern upper side windows. Their visual apertures remain; roof collision and
creature clearance are not disabled to permit climbing.
The user accepted the separate playable walkthrough after save/reopen,
portable-backup, interaction and player-floor qualification. This accepted
private review does not modify existing campaigns or authorize production
distribution. Publication remains a separate request.
The approved civic concepts add guildhall, town hall, courthouse and temple
through the same composer and staging pipeline. The complete nine-pack civic
survey covers 925 static originals; 104 selected sources reuse 79 compatible
mappings and require 25 newly protected originals. The temple reuses the
established compact chapel corner post, including its measured collision bounds;
the obsolete full-buttress alias is removed.
Seven purposeful playing floors retain the approved capacities. Explicit window
elevation bands and declared pane positions keep clerestories separate from
lower glazing. The town hall has a 20-foot public hall and 10-foot administrative
wing, not a phantom intermediate floor. Native side entrances retain their
measured inset, threshold and supported steps. The temple reuses the established
managed door frame rather than layering controls over baked closed leaves.
The lord's chair and both pew lengths have nine-sample measured seating contacts.
The separate civic review passes 124 available passage checks, seven isolated
player-floor exports, all 90 window and seven same-floor room-door picks, all
85 live seating picks and 63 intended wall mounts within 0.02 foot. No measured
furniture, frame or approach conflicts remain. Four upper guildhall windows keep
the actual lower assembly-roof constraint rather than weakening roof collision.
Exact post-interaction reopen, portable backup, all 104 original/envelope
fingerprints and 230 initially selected local tests pass, alongside lint, typed
contracts and layering. Follow-up visual corrections pass 171 related tests with
no skips. Shared Hearthfold timber cladding uses render-only surface separation
and receives furnishing shadows without changing saved transforms or collision.
Eight zoom levels on three representative interiors are checked with normal
shadows; all 261 unobstructed temple floor samples match the native-floor
reference. Only eight generated corner bounds were corrected in the latest
saved civic campaign; other campaign state is preserved, with exact reopen and
a freshly validated portable backup.
The user accepted the corrected civic playable walkthrough. Existing campaigns
are not regenerated and production distribution is not approved. Publication
remains a separate request.
The approved city-services batch adds the library, school, infirmary and barracks
through the same composer and staging pipeline. Its complete twelve-pack survey
covers 1,183 static originals; 94 selected sources reuse 78 compatible mappings
and require 16 newly protected originals. The Armour archive contains 84 static
originals, 16 separately inventoried animated variants and 201 model files.
The full registered source catalogue now has 27 packs and 7,687 model files,
excluding the separately counted AssetQuest entry. Only selected static display
props are used; no character-equipment system is introduced.
Six playing floors retain the approved capacities: 16 library readers with an
upper archive/copying range, 24 pupils, eight ward beds plus two treatment cots,
and 16 barracks berths with 16 mess seats. Two shared stair layouts serve only
the declared upper ranges. Each bunk's personal chest sits at its foot facing
the aisle, leaving side, ladder and window approaches clear.
The treatment cot uses nine measured canvas contacts;
the existing bunk exposes both mattress actions. Frame binding distinguishes
parallel wall planes before elevation bands, and bunk picking selects the
mattress nearest the actual geometry hit rather than always the lower berth.
All 125 available passage checks, six isolated player-floor exports, 96 window
and six same-floor door picks, and all 84 live furniture/rest picks pass.
All 110 non-window wall mounts are within 0.02 foot of real backing, and all
100 stock placements rest on their actual protected-model support surfaces.
No measured furniture, frame or approach conflicts remain. One library and four
barracks upper windows retain their actual lower-roof climbing constraints.
The barracks drill court remains intentionally open; its dummy leaves the kitchen
entrance clear. Exact post-interaction reopen, portable backup, all 94
original/envelope/decrypted-original fingerprints and 229 selected local tests
pass with no selected skips, alongside lint, typed contracts and layering.
The user accepted the separate services playable walkthrough after the bunk-foot
chest correction. Earlier campaigns and live previews are not regenerated or
replaced. This private review does not authorize production distribution;
publication remains a separate request.
The [biome coverage list](./HEARTHFOLD-BIOME-COVERAGE.csv) records source-model
candidates, gaps and current preview status; it does not imply visual approval
or production distribution permission.
The native townhouse pilot uses a straight 15-tread Furniture kit staircase and
a matching, tile-aligned upper-floor opening; its physical steps remain the
traversal and collision authority.
The village trade pilots use a bake oven, woodworking stations and Market goods
with a barn-opening workshop and a hipped-roof cooperage. Their separate
showcase does not replace existing maps or the selectable village generator.
The weaver pilot reuses the measured straight stair for two connected floors;
the tailor and herbalist pilots use distinct roofs and trade-specific furnishings.
The venue pilots add a healer, a two-storey inn with a supported jetty and an
L-shaped tavern with a native roof valley. The inn's guest-room entrances are
open passages, not closable doors.
The landmark pilots add a jettied shop and residence, an open barn and a
chapel assembled on the Temple kit's 4 m grid. The chapel's protected door
frame is derived in memory from the animated source with the leaves removed;
the existing procedural door controls opening and closing.
The open smithy pilot uses the Village workshop with roof and roofless views
clipped in memory, plus a Crafting Stations quench trough. Its authored forge,
anvil and other built-in workstations are static fixtures with physical bounds.
The source-backed village-support review adds the actual rotunda, cairn,
Village watchtower, Camps lookout/gate and new cargo/apsidal compositions.
Native tower floors and external ladders use measured source elevations rather
than ten-foot house stairs. Roof, door-frame and roof-junction derivatives adapt
authenticated geometry in memory without distributing plaintext models.
The approved family-cottage, longhouse, windmill and watermill concepts use their
four dedicated Village source models under the existing Hearthfold key.
The eight furnished floors include full-size static milling equipment, while the
two external rotors retain their authored animation clips on host and player
rendering paths. All authored entrances have separate saved door state.
The 25 mapped windows preserve source aperture heights and creature-size limits;
uniformly scaled interior panes are representations rather than copied exterior
wall pieces. Stacked glazing retains its separating masonry. Physical access,
building-specific host/player walkthroughs, real save/reopen and portable-backup
checks pass. The four designs and their review corrections are accepted;
packaging is not production distribution approval.
The four new interiors use measured glazing derivatives of the protected sill
model. Geometry fitting preserves uniform saved placement scale; interaction
bounds cover the complete visible frame at its actual depth. Interior window
representations do not cast opaque shadows. Native timber cladding leaves stair
openings clear, and upper views clip the lower flight to three normal-sized
descending treads within 2.5 feet of the floor. Lower rooms remain hidden.
The mills retain their authored water and rotor motion without a second terrain
water channel. Door representations retain source proportions, including the
windmill arch/inset and the wider longhouse loading entrance. Flat-room cutaway
queries avoid splitting curved solids at unrelated volume boundaries; nonflat
floors and roof limits retain their existing clipping.
Bunks and double beds support saved `hearthfold-bedding-*` palettes. Measured
fabric UVs and model-space bounds isolate blankets from sheets, pillows and
timber; finish-only changes preserve opaque bed shadows and cached materials.
Window and stair interaction is shared across building generations. Interior
window assets declare measured frame bounds once; both mapped and native windows
publish the same placement-scaled, rotated frame view for host and player.
Do not add per-building click planes or fixed inward hit offsets. Windows without
a separate pane use their physical aperture at the wall. Straight stairways share
the existing lower-entry/first-treads target whether their geometry is authored or
generated; existing upper-opening and traversal behavior is unchanged.
Cut-away window frames are excluded from physical and logical picking; opaque
walls and other visible obstructions still block interactions.
Interaction validation must also include visible same-floor room-door meshes
alongside logical door and stair targets. Exercise the picker before traversal;
successful passage planning alone does not verify that a user can select it.
Solid furnishings reuse their existing saved cover bounds for movement. Layered
surface navigation includes the active floor's furniture as well as connected-map
obstacles, including swept diagonal clearance. Saved physical bounds do not vanish
when a visual cutaway hides an object. Rugs and small surface clutter remain
nonblocking through the existing placement classification; elevated bounds do not
become floor-to-ceiling blockers.
Planned and native interior floors select this surface-navigation path even when
their terrain contains no authored volumes. Do not select the legacy flat-grid
movement path solely because an interior's geometry is empty; click-to-walk must
retain the same furniture collision behavior as multi-level interiors.
Furniture is not a blocked five-foot square. Surface navigation reuses measured
bounds to add clear perimeter waypoints with only the creature's physical
half-width, permitting fitting gaps and exact supported stopping points beside
objects. The authoritative player path does not add a whole-tile veto for models
with measured cover geometry; unmeasured solid scenery retains its conservative
fallback. The blue outer reachable-area perimeter remains visible; enclosed
obstacle-hole contours are omitted so furnishings are not individually outlined.
Public `nativeBuildingVolumeIds` identifies only existing additive collision
volumes whose visible surfaces are supplied by ready native models. It is
validated against the delivered geometry, does not remove physics, and retains
physical picking; it must not expose a second proxy shell or roof to players.

The approved city-craft concepts add a stone jewelhouse, brick T-plan bakery,
native-scale forge/sales compound and stepped carpenter office/workhall.
The seven-pack source survey covers 763 static originals, with 410 candidates
rendered and verified. Seventy compatible mappings are reused and 54 missing
originals are protected, including original-sized Loot & Items stock. Its 104
static originals and 17 separate animated variants are inventoried; these
interiors use static stock, not production or economy simulation.
The playing programmes are two 35-by-35-foot jeweler floors, one 45-by-45-foot
T-shaped bakehouse, the smithy's actual 33 1/3-by-26 2/3-foot site, and a
45-by-55-foot L-ground with a 25-by-25-foot upper carpenter office. Native
smithy stock uses matching indoor/outdoor physical placements rather than an
expanded private workshop. Half-cell shape offsets preserve the centered oven
wing; mapped windows carve real aperture/niche clearance while retaining their
one-foot sills. Native display-window grips reference the physical wall faces,
not the deeper decorative reveal.
The shared review/staging helpers serve both commerce batches. All 37 intended
wall fixtures use measured backs. The two new stool contacts are ray-measured
and use existing seating actions. Physical cover snapshots retain canonical
instance transforms across cutaways and terrain resync; native floors retain
their measured scenery visibility even without logical passages. Earlier
accepted campaigns are not regenerated. The user accepted the separate playable
review and requested a local commit. Its 118 focused regressions, 76 passage
checks, six isolated player floors, measured fixture placement and exact
save/reopen/backup checks pass. Private-pilot acceptance does not imply production
distribution approval.

The approved city residences use four distinct compositions of original Modular
Building components, not renamed village shells: a row house, railed-gallery
tenement, six-flat apartment building and courtyard merchant residence. Their
ten furnished floors include eight independently entered rented rooms and six
self-contained flats, with 13 exterior door links, six stair flights and 95
mapped windows. All 48 bounded door, stair and permitted-size window travel
checks pass, as do isolated player assets on all ten floors and real save/reopen.
The four designs and their current review corrections are accepted for now;
the playable review is saved separately from existing user campaigns.
The actual city apertures admit Tiny and Small creatures, not Medium creatures;
their heights remain below the existing five-foot Medium requirement.
Doorway support follows the successive physical treads within the unchanged
step-height limit. Static clearance uses the existing small geometry tolerance.
The native facade validates doorway crossing beyond a mapped floor mask; the
full standing footprint, physical furnishings and occupants remain checked.
Same-map room doors expose only their appropriate open/close and lock/unlock
controls; entrances to other maps retain view/travel actions. The apartment's
first flight and its upper landing guards are inset from the hall partition,
with the stair opening and timber flooring kept aligned. Furnishing checks cover
the full physical doorway and both approaches, not only a clear centreline.

The dedicated Hearthfold Interiors pack is separate from Furniture & Interiors.
Its full source survey covers 244 static originals and 18 animated variants in
20 authored families. Sixteen suitable domestic and noble fixtures are protected
and used selectively in the current city residences: hearths, dressers, larder
shelves, hanging kitchen stock, boot racks, laundry, a wash stand and noble
furnishings. Placement uses inspected functional faces, native pivots and measured
support surfaces. The wash stand retains its authored water, material groups and
normalized colour/UV data; the shared importer completes only missing optional
attributes without discarding source geometry. Timber cladding follows the
interior mask as well as stair openings, preserving the merchant courtyard void.
Measured bounds show no furniture overlaps or blocked door/window approaches on
the ten floors. Future buildings must consider the full source collection,
including this pack. Review of previously completed buildings is separate pending
work; existing user campaigns are not regenerated automatically.

Standing shop shelves support saved `hearthfold-shelf-finish-*` variants:
original green, natural wood, dusty blue and muted burgundy. The original
`modelKey` remains unchanged. Painting combines measured normalized frame
coordinates with the source atlas strip and green pigment; the merchandise jar
shares that strip and must not be recolored. Material-owned shader uniforms
retain texture detail, UVs, alpha, unpainted wood and geometry fingerprints.
Building recipes assign restrained themes once and preserve saved choices.
Existing reviews are not recolored automatically.
Tailor cloth stock uses saved `hearthfold-cloth-palette-*` variants with four
measured fabric atlas regions. The supporting crate, hardware and wooden
spindle ends retain their source materials. Palette sets are examples of
purposeful merchandise variation, not a limit on future suitable colors.

## Approved castle source intake: 2026-12-13

The six accepted castle proposals have immutable, checksum-pinned source
packets under [native-castles/v1](../assets/data/native-castles/v1).
The [source adapter](../src/campaigns/HearthfoldCastleSources.js) rejects missing
or changed source data; it does not substitute the old complete keep.
Original module poses, non-grid outlines, native floor elevations, furnishing,
door/stair anchors and the actual procedural floor/roof/site geometry remain
separate from protected GLB references.

Regenerate the reviewed version with the
[approved-castle importer](../tools/import-approved-castles.js):

```powershell
node tools\import-approved-castles.js --source-directory 'C:\Private\castle-review' --keyring-file 'C:\Private\asset-keys.json'
```

The private directory supplies the passing `redesign-audit.json` and surveyed
`source-catalog.json`. The importer checks all six approved exterior signatures,
matches existing originals by source SHA-256, verifies ciphertext fingerprints,
and encrypts only missing originals under the existing private key. Ninety
compatible originals are reused and 64 are added; no plaintext originals,
private paths or keys are copied into runtime data. Versioned packet contents
cannot be overwritten. Older asset IDs and protected files are retained.

Repeated procedural geometry shares a lossless geometry library while retaining
individual transforms and materials. The six lazy-loadable packets total about
25.5 MB rather than duplicating approximately 216 MB of expanded snapshots.
Geometry tests verify real opening/rim raycasts, rotated/elevated placement,
rejected bad indices, and exclusion of protected mesh contents.

This completes source ingestion, not playable castle qualification. Floor
assembly, controllable doors, vertical travel, visibility, actor movement and
save/reopen must pass their normal runtime checks before deployment.

## Shared humanoid startup motion

The [action catalogue](../src/config/HumanoidActionCatalog.js) selects the
non-lazy FBX sources. The [motion builder](../tools/animations/prepare-humanoid-motion.js)
reads those originals with the pinned Three.js loader in local headless Chrome.
Using Chrome for the build and checks avoids Node/browser rounding differences
in bone rotations. Requests are served from the checkout, not a running campaign.
The builder stores only the
transform hierarchies, clip metadata and original Float32 keyframes in one
compressed game asset. No target characters, skins, textures, equipment or
keys go into the pack. The original [Mixamo terms](../assets/FRONTEND-NOTICES.txt)
still apply; this is not a redistributable animation library.

The first character loads and verifies the pack. Characters share the source
motions, not their playback state. Retargeting, heading correction, climbing,
landing and prone calculations still run before movement is ready. Lazy actions
use their existing loaders unless the source is already in the pack (bunk
climbing and stepping down). The frontend excludes superseded animation-only
FBXs, but retains `Standing Idle.fbx` as the mannequin model.

After changing an eager source, its catalogue membership, the format or Three.js,
regenerate the pack and its digest first. Then regenerate the cover measurements
with the authorized character provider, comparing all numeric poses:

```powershell
npm run resources:motion
npm run resources:cover
npm run resources:motion:check
npm run resources:cover:check
npm run test:browser -- humanoid-motion.spec.js
```

The motion check compares the shipped bytes against regeneration. The
[browser comparison](../tests/browser/humanoid-motion.spec.js) checks every take, keyframe and rest hierarchy
against the original FBXs. A missing or mismatched pack fails character setup
and can be retried; it never substitutes an unanimated character.

## Hearthfold source refresh: 2026-12-10 (UTC)

All ten requested packs were downloaded from the owner's itch.io library as
**v2.0** into the Git-ignored `assets/Hearthfold bundles` folder. Every one of
their **6,622 ZIP entries** passed size and CRC verification. The
[source manifest](../assets/terrain/source-packs/hearthfold/SOURCE-PACK-MANIFEST.json)
records archive sizes, SHA-256 fingerprints, public source URLs, license
fingerprints and retained v1.0 archives. Private account and purchase links are
not part of the source records.

| Updated pack | Model files | Base assets | Animated GLBs | LOD GLBs | Collider GLBs |
| ------------ | ----------: | ----------: | ------------: | -------: | ------------: |
| Village | 673 | 80 | 16 | 160 | 80 |
| Market | 699 | 84 | 19 | 168 | 78 |
| Nature & Environment | 707 | 104 | 0 | 188 | 61 |
| Furniture & Interiors | 745 | 88 | 20 | 176 | 88 |
| Crafting Stations | 635 | 70 | 37 | 140 | 70 |
| Harbor & Coast | 673 | 80 | 16 | 160 | 80 |
| Temple, Shrine & Graveyard | 585 | 70 | 12 | 140 | 70 |
| Camps, Siege & Travel | 695 | 80 | 35 | 160 | 72 |
| Castle & Fortress | 505 | 92 | 21 | 56 | 83 |
| Modular Building | 591 | 93 | 9 | 106 | 87 |
| **Total** | **6,508** | **841** | **185** | **1,454** | **769** |

Model files count FBX and GLB exports separately, plus one Blender file per pack.
Animations, LODs and colliders are variants, not additional base assets. Not every
asset has LODs or a collider. These updates rebuild existing models; they are not
841 newly added designs. Nature replaces `HF_Nat_Tree_Willow_01` with
`HF_Nat_Tree_Chestnut_01`. The inventory retains the v1.0 willow separately because
the current renderer still uses it; `retainedSourceAssets` distinguishes that
legacy source from the catalog's latest-version `distinctAssets` count.

At that refresh, the [inventory](./ASSET-INVENTORY.csv) had **4,739 rows**, including Castle &
Fortress's 92 previously uncataloged base assets and the new chestnut source.
Updated rows contain v2.0 triangle/material statistics and available LOD counts.
Previous measured v1.0 dimensions and review context are retained in notes, not
presented as v2.0 measurements. Updated models are not marked visually reviewed.
The separately purchased **Interiors Pack** is not the **Furniture & Interiors
Pack** and was not part of this ten-pack refresh.

**Runtime is unchanged.** All 201 encrypted runtime models sourced from these
updated packs retain their v1.0 packages, fingerprints and stable IDs; the other
21 Hearthfold runtime models are also unchanged. Preserve the v1.0 archives:
v2.0 changes geometry, palettes, components and some animated exports, including
removal of the Village fountain's old animated version. New LODs, collision
meshes, wind weights, water parts and VFX markers are source candidates only,
not approved replacements for gameplay geometry or effects. The ten licenses
are unchanged byte-for-byte, and existing production-review gates still apply.

## Hearthfold source refresh: 2026-12-16 (UTC)

Five existing packs were updated to v2.0 at no additional cost. Their ZIPs in
`assets/Hearthfold bundles` are the current sources for the same pack identities;
the v1.0 ZIPs are retained for reproducibility. All 3,125 ZIP entries passed
CRC verification. The existing source manifest records both versions' archive
fingerprints. All five licenses are unchanged, and the 457 base GLB filenames
match v1.0.

| Updated pack | Model files | Base assets | Animated GLBs | LOD GLBs | Collider GLBs |
| ------------ | ----------: | ----------: | ------------: | -------: | ------------: |
| Mines, Caves & Ruins | 609 | 93 | 21 | 100 | 90 |
| Loot & Items | 243 | 104 | 17 | 0 | 0 |
| Weapons & Shields | 211 | 94 | 11 | 0 | 0 |
| Armor & Wearables | 201 | 84 | 16 | 0 | 0 |
| Dungeon | 215 | 82 | 25 | 0 | 0 |

Model files count FBX and GLB variants separately, plus the Blender source.
Mines adds optional LODs, colliders and cave pool water. Dungeon adds 82
icon designs and well water, and drops eight animated GLB variants whose
static models remain. Rebuilt fire pieces use `VFX_Fire` markers rather than
modeled flames. Loot and Weapons include updated inventory icons. Weapons and
Armor retain their grip and attachment pivots, not a guarantee of fit on the
current character rigs.

The [inventory](./ASSET-INVENTORY.csv) replaces Mines and Dungeon source metrics
in place and records the other three packs for the first time, as source-only.
**Runtime is unchanged.** Existing Mines and Dungeon models and saved IDs are
preserved. Validate mesh fit, lighting, animation, and delivery rights before
replacing any runtime derivative.

## Quaternius animation Source intake: 2026-12-11

The owner's two downloaded **Source** archives now reside beside their retained
Standard archives under
[animation source packs](../assets/animated-sprites/source-packs/animations/).
Each pack's new files are extracted into its own `contents/Source` directory;
neither the Standard contents nor existing runtime derivatives were replaced.
Both supplied archives explicitly include **CC0 1.0 Universal** notices.

| Pack | Extracted files | Main GLB entries | Motion clips | Reference poses | Added beyond Standard | Runtime clips at intake |
| ---- | --------------: | ---------------: | -----------: | --------------: | --------------------: | ---------------------: |
| Universal Animation Library | 12 | 120 | 119 | 1 | 77 | 6 |
| Universal Animation Library 2 | 16 | 134 | 133 | 1 | 91 | 3 |
| **Total** | **28** | **254** | **252** | **2** | **168** | **9** |

Counts come from the supplied GLB animation tables, not advertised totals.
In-place/root-motion exports, Unity exports and Blender authoring files are
variants of the same clips, not additional motions. Both libraries have an
`A_TPose` reference entry. The separate female mannequin has no motion library;
its GLB is byte-identical to the previously retained Standard mannequin.

Every ZIP entry passed CRC verification. Every extracted file was compared with
its archive entry by size and SHA-256 before the archives were moved out of
Downloads. The
[source manifest](../assets/animated-sprites/source-packs/SOURCE-PACK-MANIFEST.json)
records archive/file fingerprints, original licenses, variant paths, retained
Standard sources and all four unchanged combat/furniture runtime bundles.

The [animation inventory](./ANIMATION-INVENTORY.csv) contains one row per
pack/clip identity with exact source paths, measured duration/channel counts,
loop hints, Standard availability, current runtime keys and proposed
implementation task. Category and loop hints are planning metadata, not visual
approval. The [main asset inventory](./ASSET-INVENTORY.csv) reconciles existing
animation rows rather than duplicating variants, adding 168 motion entries.
At the first unarmed milestone, **24 of the 252 distinct motion names fed
runtime subsets** and **228 were not yet integrated**, including 65 previously
available Standard motions.
Nine motions were already used at intake; the first melee milestone below
added four, followed by six guard motions, two complete blade cycles and three
equipment-compatible unarmed strikes. Subsequent on-demand derivatives include
[21 named expressive motions](./proposals/quaternius-animation-rollout.md#named-expressive-subsets)
in six rig-only files. Their individual manifests record the source and output
fingerprints and exact track signatures; their corresponding inventory rows
identify the manual animation key and runtime file.

Raw archives, extracted GLBs/FBXs/Blender files and the optional Blender addons
remain Git-ignored and blocked by the local public-file resolver. No addon was
installed or run. Keeping these authoring files local is packaging policy, not a
CC0 restriction; approved animation-only runtime subsets need no asset-key
encryption. Character models keep their separate licenses and access controls.

Runtime was unchanged at intake. The first melee milestone below is now
implemented, but full-pack visual approval, every-appearance retargeting and
outcome-aware paired combat remain pending. Follow the
[rollout plan](./proposals/quaternius-animation-rollout.md) and the canonical
[Visual Features backlog](../TODO.md#visual-features) for implementation.

### First Source-derived melee runtime subset

[UAL2-Melee.glb](../assets/animated-sprites/UAL2-Melee.glb) contains three
one-handed cuts, including authored recoveries, in **749,036 bytes** without
textures or reference-character geometry. The A/B cuts concatenate their
matching `_Rec` sources; C already contains its recovery. The source-motion
inventory counts the five contributing clips once each, not the three composite
outputs as new source assets.

Regenerate or verify using
[prepare-melee.js](../tools/animations/prepare-melee.js), optionally with
`--check`. Its
[runtime manifest](../assets/animated-sprites/UAL2-Melee.manifest.json)
records exact provenance and timing. The original Standard combat/furniture
bundles remain unchanged. Actual-rig checks cover six unprotected appearances;
encrypted-rig verification remains outstanding. The user approved the current
sword/axe/dagger presentation on 2026-12-12, not the full libraries or every rig.
Shared variant selection changes no attack rolls, AC, damage/HP or movement.

## Protected Hearthfold sprite equipment

The private equipment pilot uses sixteen weapon silhouettes from **Weapons &
Shields v2.0** and the **Mines, Caves & Ruins v1.0** mining pick. The latter is a
visual proxy: its 0.921 m overall height and 0.602 m-wide asymmetrical head read as a pick, not a
dedicated historical war pick. No shield, rack, scattered equipment, projectile
or icon is packaged. The integration uses complete original GLBs, including
embedded materials and textures; the bow (`Draw`, `Release`), crossbow
(`Reload`, `Fire`) and flail (`Loop`) retain their actual authored child nodes
and animation clips. Other selections are static. Only the game presentation
frame changes, in memory. No plaintext fallback or production permission.

The 26 weapon families mapped to those models share appearances where appropriate.
The other 12 compendium families use [original game props](../src/scene/token-adapter/CompendiumWeaponModels.js),
including the same dart and trident silhouettes used for thrown projectiles.
They have no protected source assets and do not replace unavailable licensed art.
On Hearthfold humanoids, wrists and finger joints supply the grip and the
pelvis and upper spine supply the stow points. Native rigs without hands do not
display carried equipment.

**Loader contract.** Call `await cache.getModel('hearthfold-weapon-' + slug)`
on the account-bound `ModelAssetCache`, with `pick` as the war-pick slug. A
registered selection without access rejects. The result is a deep Object3D
clone with an identity root, in **metres**, not scenery-height units. Clone
shared geometry/materials before mutating them. No centering, grounding,
mirroring, terrain shading or rescaling is applied. The transformation from
source coordinates is `q * (point - pivot)` using `descriptor.sourceFrame`.
Read `cache.getModelDescriptor(id).equipment` for the grip-local data:

- `grip` is `(0,0,0)`. `handleAxis` is +Y (crossbow: +Z along the stock).
  `handleEnd` is the distance from that grip along `handleAxis` to the measured
  headward end of the handle wrap or grip component, **not** to the head.
  `gripRadius` is a number in metres: the maximum distance from `grip` to the
  handle/wrap surface in the plane through `grip` perpendicular to `handleAxis`,
  rounded to 0.00001 m. Use it as a radius, not a diameter. This measures the
  grip only, excluding the sabre's separate knuckle guard and the moving bow
  and crossbow parts. For example: sabre `0.01717`, bow `0.02946`, crossbow
  `0.03795`. Do not remeasure a section of the whole silhouette when fitting
  the model to a hand.
- `forward` is −X for the presented cutting/striking side (both edges of a
  symmetric blade remain intact), +Y for the spear, radial mace and staff,
  +Z for both ranged models. Hafts/blades extend toward +Y; limbs on the bow
  span Y. On the crossbow the rail points +Z, the string is on top (+Y), and
  the limbs span X. `restBounds.min/max` are normalized XYZ mesh extents to
  0.1 mm. Use the largest dimension rather than Y height for display sizing.
- `attachments` are rest-space points. On the bow the string ends are at
  `(0, ±0.677, −0.156)` and nock at `(0, 0, −0.156)`. The authored
  `HF_Wep_Bow_Iron_01_LimbUpper/Lower` pivots are at `(0, ±0.09, 0)`;
  their `StringUpper/Lower` children own the moving string ends. On the
  crossbow the nock is `(0, 0.039, 0.167)` and string ends are
  `(±0.293, 0.039, 0.386)`. Don't attach an arrow to a limb extremum or
  add a second string.

[Per-model frames and measurements](../src/config/assets/HearthfoldWeaponAssets.js)
come from the original mesh positions, grip/wrap components, node transforms
and rest strings. The [source inventory](./ASSET-INVENTORY.csv) uses the **raw**
source frame; its sizes are not already rotated. The
[fingerprint manifest](../assets/terrain/source-packs/hearthfold/ENCRYPTED-MODELS.json)
and [notice](../assets/terrain/source-packs/hearthfold/SOURCE-NOTICE.txt) pin
the member, archive, license and encrypted bytes. Packaging for private review
does not authorize distributing the pack or the key.

## Protected model delivery

This is an opt-in delivery mechanism, not permission to redistribute an asset.
Review the specific license and required notices before packaging any model.
Selected restricted models are included only as encrypted packages. Originals,
keys and hosted key services are not included. A browser necessarily receives
the key and plaintext needed to render; encryption discourages casual
extraction, not determined access.

1. Prepare a GLB with every texture and other resource embedded. External URIs
   are rejected. The encrypted file must be at most 64 MiB. Keep the original
   model, source archive and keyring outside the checkout and all public roots.
2. Create a private keyring in a directory with appropriate OS access controls.
   The following Windows PowerShell example creates one new 256-bit key without
   printing it. The parent directory must already exist and must not be served:

   ```powershell
   node -e 'const fs=require("node:fs");const c=require("node:crypto");fs.writeFileSync(process.argv[1],JSON.stringify({version:1,keys:{[process.argv[2]]:c.randomBytes(32).toString("base64")}}),{flag:"wx",mode:0o600});' 'C:\Private\model-keys.json' 'cave-pack-v1'
   ```

   Protect the file with the platform's permissions; Node's `mode` alone does
   not configure a Windows ACL. Never paste key contents into source, logs,
   chat, frontend configuration or deployment command arguments.

3. Package an approved model using that private keyring:

   ```powershell
   node tools\cloud\protected-assets.js --input 'C:\Private\model.glb' --keyring-file 'C:\Private\model-keys.json' --key-id cave-pack-v1 --asset-id source-cave-stalagmite --output 'assets\protected\stalagmite-v1.ttasset'
   ```

   The command refuses existing output, input or keys inside the checkout,
   malformed GLBs and externally referenced textures. AES-256-GCM uses a fresh
   random nonce and authenticates both the key ID and the stable asset ID.

4. Register the matching literal path, `format: 'GLB'` and
   `protectedKeyId: 'cave-pack-v1'` under the same asset ID in
   [ModelAssetCache.js](../src/core/ModelAssetCache.js), then complete the normal
   material, scale, gameplay, notices and visual reviews. Only referenced
   `.ttasset` envelopes are included by the frontend packager. Its structural
   envelope check is not a cryptographic proof that a file was encrypted; use
   the packaging command and inspect the release before any publication.
5. After separate deployment approval, place the same keyring in a managed
   secret store, grant only the cloud service identity permission to read it,
   and mount it outside the application tree. Configure the API process with
   `TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE` pointing to that mounted file. For
   example, a Cloud Run Secret Manager volume can expose
   `/var/run/secrets/taverntable/model-keys.json`. No secret contents belong in
   the environment variable. Missing or invalid configured secrets fail startup;
   an unconfigured service refuses protected-model requests.

The backend returns keys only over its authenticated cloud API after checking
the current campaign owner/member and access generation. An accepted member is
removed using **Remove player access**; revoking an unused invitation does not
remove an accepted member. Keys already delivered cannot be recalled. Use
HTTPS (or loopback for development); local-host cookies cannot authenticate to
the cloud API. Existing unprotected models continue to work normally. A local
development host may explicitly load a private keyring using
`TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE`; its authenticated key endpoint accepts
direct loopback requests only, not forwarded or public-origin requests. This is
for local development, not a substitute for the central online key service.
Without a configured keyring the built-in scenery remains available, protected
scenery and protected character appearances are unavailable, and no plaintext
fallback is used. Each character pack requires its own configured key. Local servers already
running before this change must be restarted to load keys and enforce the latest
static-file restrictions.

For connected-room sight, the host also decrypts authorized models in memory
to calculate visible surfaces. The cloud image includes encrypted envelopes and
the permitted built-in scenery files; it does not include keys or source packs.
Player snapshots contain visibility masks, not raw protected model geometry.

For example, start a separate local development host from PowerShell:

```powershell
$env:TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE = 'C:\Private\model-keys.json'
npm start
```

The value is a private file path, not the key itself. The key service must be
configured separately for cloud campaigns and remote players.

Tests using the real encrypted humanoid rigs require the same environment
variable. Without it, the focused rig suites exercise unprotected models and
synthetic protected-access checks, but skip the six encrypted source rigs.

Use a new key ID when rotating a key, retain older IDs while their frontend
releases remain usable, and re-encrypt under the new ID. Keyrings are read once
at host startup: restart all API instances after an update before publishing
models that use it. Removing an old key and restarting prevents new loads from
releases that reference it. Keep a secure backup of the private keyring outside
the checkout; losing a key makes its encrypted models unavailable. Treat actual Secret Manager creation, service IAM,
public signup, budgeting and deployment as separate approval-gated operations.

## 2. Model preparation

For each approved model:

1. Prefer one stable ID; never derive save identity from a filename.
2. Preserve source transforms initially.
3. Record format, source path, texture/resource path and required materials.
4. Calibrate model support bounds and target scale.
5. Measure footprint in feet, rotation policy and minimum spacing.
6. Decide collision, cover, sight blocking, shadow and cutaway behavior.
7. Preview from exterior, top-down, close zoom and player viewpoints.
8. Verify save/reload identity and replacement fallback.

Derived modular pieces can apply `meshOffsetZ`, `meshScaleZ` and `meshRotationY`
after component selection, in that order. Calibrate these intrinsic corrections
against the actual model's pane or mounting plane, rather than changing logical
door/window directions. Support and sight bounds follow the same correction.
Authored instances retain uniform saved scale; shallow interior trim is prepared
in the asset geometry rather than by distorting individual placements.
The chapel's extracted arched pane also needs a matching physical wall surround.
Its measured glass arch is transformed with the saved pane scale and elevation.
Generated masonry fills the rectangular opening outside that outline while
retaining the existing centred climbing-body reveal beneath the stone frame.
Climbing approaches align to that centre when the interior arch is narrower
than its exterior aperture; rectangular mapped windows retain their existing
approach behavior.
Do not seal those gaps with non-colliding decorative patches or alter exterior
travel dimensions to compensate for the interior representation.

## 3. Pack-to-use catalog

Every downloaded pack must declare:

- Exact biome or variant IDs
- Role in that context
- Intended generation/consumer module
- What the pack contributes visually or physically
- Source-only, runtime-approved and production-approved state

The repository catalog currently identifies these representative paths:

| Pack                   | Intended use                                                  |
| ---------------------- | ------------------------------------------------------------- |
| Low Poly Mining/Cave   | Terrain-integrated entrances; mine/cavern props               |
| Pure Poly Mining/Cave  | Candidate cave formations, mining sites and blacksmith props  |
| Free Mine Assets       | Selected CC0 mine frame and stalagmite-cluster derivatives    |
| Low Poly Cave Assets   | Selected CC0 stone-column derivative                          |
| Modular Dungeon        | Dungeon walls, corridors, rooms, stairs, doors and cells      |
| Fantasy Props          | Village/city/castle/dungeon furnishing and cover              |
| Fantasy Tavern         | Town/castle interiors and ruin dressing                       |
| Medieval Village       | Houses, civic structures, roads, markets and settlement props |
| Castle Wall Kit        | Castle walls, gates, towers, roofs and details                |
| Jampot Chests          | Source-only loot candidates; not distributed at runtime       |
| Weapon/equipment packs | Armories, racks, loot and character props                     |
| Kenney Retro Fantasy   | Low-poly fallback/testing kit, equipment and props            |

These entries are pack planning assignments. Nine previously reviewed representatives
and 197 selected Pure Poly derivatives are runtime placeables; whole packs remain
source-only. Town generation uses
four other Village wall, roof, gable and balcony models. The Village door-wall
ID is a generation marker and manual placeable, not the door leaf used in a
generated town; two window models are registered but not used by that renderer.
The modular Dungeon wall and CC0 torch are generated and manually placeable.
The decorative mine frame and Quaternius chest representatives remain manual-only.
Cavern uses the CC0 stalagmite and column derivatives; Crystal Spires uses
tinted clusters. Their stable saved IDs are unchanged. The previous dglopez
cave models and Jampot chest are local-only and excluded from public packaging.
The frame does not create a terrain opening.
Fungal Grove uses Asset Quest's purple mushroom cluster and giant fly agaric,
with their CC0 notice and source fingerprints included alongside runtime copies.

## Asset audit: 2026-11-21

The [asset inventory](./ASSET-INVENTORY.csv) records 4,332 entries across
downloaded packs and legacy models, including individual castle-kit nodes,
animation clips and dice. The original 1,125-entry audit groups alternate file
formats and tavern LODs. The 2,597 Pure Poly entries each represent one
downloaded FBX file, including named color or material variants; the total is
therefore not a count of unique models. Roles and candidate biome variants are
planning classifications, **not** permission to place or generate an asset.
Runtime status, the allowed biomes of manual placeables and current generation
variants are listed separately. Update the inventory when an asset's
registration or suitability changes. Inventory eligibility includes temporarily
hidden variants whose generation code is retained; the biome coverage list
identifies which of those variants are not currently selectable.

The original nine downloaded terrain packs contain 1,559 model files but 685
distinct models or addressable modules. Ten of those models are now
runtime-registered; 675 remain source-only. Three additional runtime derivatives
from two CC0 sources are cataloged separately. Source-only is often intentional
staging, not proof that each asset was accidentally omitted.

| Terrain pack         | Model files | Distinct assets | Runtime models |
| -------------------- | ----------: | --------------: | -------------: |
| Mining/Cave          |          90 |              30 |              0 |
| Modular Dungeon      |         144 |              48 |              3 |
| Fantasy Props        |         282 |              94 |              0 |
| Fantasy Tavern       |         180 |             104 |              0 |
| Medieval Village     |         528 |             176 |              7 |
| Castle Wall Kit      |           3 |             116 |              0 |
| Fantasy Weapons      |           7 |               7 |              0 |
| Kenney Retro Fantasy |         315 |             105 |              0 |
| Jampot Chests        |          10 |               5 |              0 |

The two additional CC0 catalog entries count only their three selected runtime
derivatives, not the complete upstream packs. The cave formations embed a
tone-adjusted CC0 stone texture; original and derivative fingerprints and
material changes are recorded beside the runtime models.

The Castle Wall Kit's FBX and glTF each contain the same 116 named mesh nodes;
the third file is a Blender preview. Fantasy Tavern includes 76 LOD files for
38 of its 104 props. The prior source catalog omitted six registered Village
models and listed five packs' available formats incorrectly; both are corrected.
The 134 entries in the existing placeable catalog are placeable definitions,
not a count of unique source models.

Additional findings:

- The existing Asset Quest forest kit contains 118 FBX models, including fungi,
  foliage, birds and mossy rocks. Two color-atlas mushroom models are registered
  for Fungal Grove; other models and foliage-alpha setup remain source-only.
- Of 116 Stylized Nature OBJ models, 78 have placeable definitions and 57 are
  referenced by biome profiles; 12 more are registered models without a
  placeable and 26 have no model registration. The Tropical FBX contains 16
  named mesh nodes, including a helper; nine nodes are registered. The six
  other non-helper nodes still need individual usability review. Its license
  remains unverified beyond the existing owner-approved private pilot.
- The audit found four intended flora IDs without placeable definitions and a
  weighted `family-spectral` selector that could not render directly. The rock
  and mushroom models are now registered, and spectral weights expand to
  concrete variants. `assetCatalogCoverage()` reports unavailable weighted
  assets, and generation warns if future weights are discarded.
- The two animation libraries contain 43 named clips each, with in-place and
  root-motion exports. FBX clip names add an `Armature|` prefix; Three.js
  reports trimming skin weights beyond four during import. Retargeting and
  animation behavior are not approved by this audit.
- The 14 packs in the original audit have local notices and recorded license files.
  Some licenses prohibit standalone redistribution. Confirm the deployment
  terms for each selected asset before adding it to a publicly served build;
  local availability is not blanket distribution approval.

Geometry, source bounds and material names were measured for 1,011 terrain
models/LOD exports and 13 character/dice models. The inventory stores source
units and bounding-box minima, **not** calibrated game feet, collision shapes or
verified support points. Textures were disabled during the bulk measurements.
Fifty-five selected assets were also rendered locally for visual inspection;
some FBX materials require relinking or source-specific import treatment. These
checks do not replace per-asset in-game, player-view or licensing approval.

## Purchased Pure Poly FBX audit: 2026-11-22

The purchased [Low Poly Mining, Cave & Blacksmith Pack](https://www.fab.com/listings/626d3388-33d2-4012-a944-cb512baf83b4)
is recorded as `pure-poly-mining-cave-blacksmith`. Its downloaded individual
archive contains **2,597 FBX files**, each listed by its exact filename stem in
the inventory; append `.fbx` to recover the source filename. The filename index
fingerprint and archive provenance are in its
[source notice](../assets/terrain/source-packs/biome-caves/pure-poly-mining-cave-blacksmith/SOURCE-NOTICE.txt).
Original archives, models, textures and keys remain outside the repository.

Removing the seven named color/material suffixes yields 1,110 filename groups;
249 groups contain multiple such variants. This is a naming analysis, not a
verified count of unique geometry. The publisher advertises 1,156 unique assets
and 2,649 including variations; those totals have not been independently
reconciled with the downloaded files. The separately downloaded demo archive
contains two composite FBX scenes, one duplicated by the standalone demo-list
file. The listing describes 52 Unity particle effects, matching the numerical
difference from the 2,597 downloaded FBXs. The Unity package was not downloaded,
so it is not verified whether those effects explain the publisher's total; they
are not represented as inventoried models.

| Candidate category                             | FBX files |
| ---------------------------------------------- | --------: |
| Tools and weapons                              |       632 |
| Crystals and gemstones                         |       420 |
| Treasure and resources                         |       226 |
| Construction and settlement props              |       210 |
| Ore and crystal stones                         |       180 |
| Cave walls, including veined variants          |       184 |
| Rock formations                                |       126 |
| Pebble clusters                                |        11 |
| Forge apparatus and tools                      |       108 |
| Light fixtures                                 |        72 |
| Rails and transport                            |        58 |
| Trees                                          |        39 |
| Exposed tree roots                             |        10 |
| Tree stumps                                    |         2 |
| Stalactites, stalagmites and connected columns |        26 |
| Cave tunnel shells                             |        20 |
| Water and lake surfaces                        |        18 |

These are filename-based planning categories, not gameplay assignments. In
particular, human-made mining props and light fixtures are candidates for
deliberate occupied sites, **not** automatic scenery in a natural cavern.
Entrances, tunnel shells and water still require independent physical and
gameplay validation. One hundred and ninety-seven selected formations, rocks, pebbles, crystal
clusters, trees, grass, cacti, fungi, ore, treasure and deliberate-site props have encrypted
derivatives registered as manual placeables. One hundred and six natural models are also available
through the **Pure Poly scenery** generation choice for appropriate biomes.
When the current account can obtain a working key and decrypt a selected model,
new supported biome choices default to Pure Poly; built-in scenery remains
selectable. Saved generation choices remain unchanged, and failed key checks are
shown before offering built-in scenery. Access is checked again before replacing
a map; a failed check leaves it unchanged. Existing maps are not regenerated.
Ore, treasure, mine, forge, storage, furnishing and lighting props are manual-only,
not randomly scattered in natural caves.
The protected Scree Slope profile uses stone ground cover rather than woodland trees.
Gray rock outcrops generate in Cavern; brown rocks suit dry biomes and mountains,
while mossy rocks are limited to forests and hills.
The brighter mushroom clusters generate in fungal groves and temperate forests,
but not automatically in natural Cavern.
New Dead Forests use leafless legacy trees with a small chance of green survivors.
The protected profile also mixes in six reviewed leafless Pure Poly shapes.
The previously dominant legacy “bare” model has a crimson canopy and is no longer
generated in Dead Forest. Petrified Forest is no longer available for new
generation. Existing placements are unchanged.
The other 2,400 variants remain source-only candidates. Production distribution
and user visual acceptance remain open.

| Selected family                           | Models | Remaining review                                                                  |
| ----------------------------------------- | -----: | --------------------------------------------------------------------------------- |
| Stalagmites, rock columns and rocks       |     33 | Ceiling-attached formations require actual ceiling support.                       |
| Crystal clusters                          |     42 | Six shapes and seven colors; metallic colors are manual-only.                     |
| Trees, cacti and fungi                    |     41 | Review additional vegetation and biome-specific colors.                           |
| Grass                                     |      6 | Small ground cover is passable and does not obstruct sight.                       |
| Pebble clusters                           |      8 | Small ground cover is passable and does not obstruct sight.                       |
| Mine, forge, storage and furnishing props |     28 | Chests are decorative; rails and equipment need interaction review.               |
| Small treasure decorations                |     17 | Bags and ingots are passable; they are not inventory or loot.                     |
| Ore stones                                |     21 | Three shapes and seven colors are manual-only; mined states need gameplay review. |
| Lantern                                   |      1 | Additional fixtures are for deliberate built sites only.                          |

Wall fungi, stalactites, tunnel shells and entrances remain source-only until
their attachment and passage behavior is supported. Rails, structural modules,
tools and weapons also need appropriate placement or interaction; additional
standalone crystals, gemstones, ore and treasure remain candidates for future review.
All 42 crystal-cluster variants were compared with their conversions. Blue shapes
generate in Crystal Fields and Crystal Spires, green and red shapes only in
Crystal Fields; copper, gold, iron and silver are manual-only. All 11
leafless tree shapes were compared with their conversions; five additional shapes
were selected for variety, while similar or higher-cost shapes remain source-only.
The review also compared all 23 cacti, 11 pebble clusters, 21 dark ground mushrooms
and ten single grass blades. Six additional cacti, two pebble clusters and four
dark mushroom groups were selected; similar or higher-cost variants remain
source-only. Individual grass blades need ground-cover density review before use.
Eighty brown, mossy, piled, standing-stone and plateau rocks were also compared.
Three cave outcrops, three brown rocks and seven mossy rocks were selected;
flat-topped plateaus remain source-only until their walkable-surface behavior
is defined.
All 28 chest variants were compared. Twenty are available only as deliberately
placed decorations, including lower-polygon alternatives and seven trim colors;
they do not implement opening, storage or loot. Similar higher-cost alternatives
remain source-only.
The loose-treasure review compared seven ingot colors, 16 bags and 25 representative
gold coins. Ten bags and seven ingots are manual-only, passable decorations;
individual coins remain candidates for item displays or grouped placement.

Generated cavern routes and scenery intersections are checked against rendered
model bounds. Movement still uses the existing grid-cell obstacle policy for
trees, cacti and rocks; true size-aware physical formation and cluster collision
remains an open task and must not be inferred from those visual clearance checks.

The inventory includes measured triangle counts, bounds and material names for
each downloaded FBX variant. Pure Poly bounds use the application's Three.js
FBXLoader source coordinates, rounded to four decimal places. Blender imported
the same bounds at 1/100 of that scale; triangle counts matched across all
2,597 files. Source coordinates are not game feet or approved collision
geometry. The downloaded set includes 107 files with multiple mesh objects,
14 using a transparent material and two essentially flat water surfaces; review their
rendering and behavior before use.

Selected derivatives were exported as GLB with the original palette embedded.
The FBX import's green emission was removed from those derivatives; original
archives and textures were not changed. The encrypted-model manifest records
each selected source filename, runtime ID and ciphertext fingerprint.

### Implications for upcoming work

- **Village:** the approved assembly currently uses a small subset of 176
  Village modules. Inspected alternatives include stone walls, wood-grid walls,
  dormers, roof sizes, shutters, doors, overhangs, chimneys and different
  balcony rails. Use them to evaluate genuinely varied buildings without
  automatically replacing the approved baseline or its physical openings.
  Costs vary: the current 6x8 tile roof has 3,796 triangles; one round door
  has 6,188. Instancing reduces draw calls, not per-instance triangle work.
- **Castle:** the 116-node Castle Wall Kit includes walls, openings, stairs,
  battlements and bartizans. Its glTF does not bind the supplied textures, and
  several parts are thin surfaces or decorative door/window decals, not
  authoritative physical geometry. Relink materials and fit them to actual
  walls, openings and navigation before using them.
- **Cavern and crystals:** CC0 stalagmite clusters and a stone column now
  generate in Cavern, and tinted clusters appear in Crystal Spires.
  The Tavern pack also contains actual Crystal Cluster and Crystal Small models,
  measured at 296 and 162 triangles respectively.
  They are candidates for Crystal Spires, subject to tint, scale, support and
  licensing review, rather than assuming ordinary rocks are the only option.
  Their geometry does not itself provide in-game light.
- **Dungeon and lighting:** the Dungeon pack includes stairs, doors, traps and
  a torch; the Props and Tavern packs contain additional light fixtures. Every
  measured Dungeon FBX has at least one material imported at zero opacity.
  The selected CC0 torch uses an opaque import and emissive flame; other
  unreviewed materials still require individual review.
- **Rendering budget:** Tavern's full hut and castle models measure 21,326 and
  24,396 triangles respectively, with smaller LOD alternatives. They need
  interior/opening and style evaluation before being considered as building
  replacements; they must not be blindly overlaid on existing structures.

## 4. Biome suitability

Assign one primary category:

- Tree
- Bush
- Tropical plant
- Flower
- Grass
- Mushroom
- Pebble
- Rock
- Prop

Review the asset against the 13 generation families and their variants. A family
allow-list is not an automatic promise that every biome in that family accepts
the asset: generation profiles remain the final placement authority.
Runtime suitability requires a registered placeable ID and uses its cataloged
category, not a caller-supplied category. Existing registered legacy assets
retain their prior eligibility. Source-only candidates are ineligible until
registered and must be individually reviewed before registration.

Current hard exceptions:

- Ordinary Cavern, Fungal Grove, Crystal Fields and Crystal Spires do not accept
  trees.
- Eldritch Rift may accept unusual or magical trees.
- Dungeon gets constructed furnishings and props, not natural cave-tree fill.
- Surface packs cannot introduce shell-like cave entrances on their own.

## 5. Generation integration

An asset is not integrated merely because it renders in the placeable menu.
Confirm:

- Allowed biome/variant IDs
- Density multiplier behavior
- Minimum spacing and collision footprint
- Elevation and support requirements
- Cave/roof/overhang constraints
- Generated versus manually authored placement
- Player-view privacy and physical sight impact
- Exact save identifier and migration fallback

## 6. Validation gates

Do not mark an ingest complete until:

- Asset catalog and biome suitability tests pass
- Source notices are included in `FRONTEND-NOTICES.txt`
- Frontend package tracing includes every required model and texture
- A generated biome and a manual placement are tested
- Save/reopen and player projection are tested
- Missing or deleted model fallback is explicit
- No asset path, token, credential or private campaign data is exposed in docs

## 7. Pack-specific rollout

Integrate one representative asset before a full pack:

1. Catalog/provenance
2. Runtime model descriptor
3. Manual placement
4. Generated placement
5. Player-view behavior
6. Save/reopen
7. Full pack expansion

Intact Village / Town buildings use the Medieval Village kit without changing
their physical shell, topology, openings, or sight. The wall panels share one
plaster plane and use fitted sections around each actual door and window.
Gable frames sit on the end walls under the tiled overhang; the source timber
is retained. Modeled rails sit on the existing balcony deck and replace only
the rendering of the corresponding solid rails. The renderer swaps the whole
assembled kit at once and keeps the equivalent procedural exterior if a model
is unavailable. Repeated pieces use instanced draws. Hipped roofs still use
their existing visuals.

For visual review, inspect a rotated multi-storey inn and multiple single-storey
houses from the front, rear, and near eave height. Check both gable ends,
continuous wall corners and fascia, real openings rather than blind recesses,
and all three rails contacting the deck. Bounding boxes alone do not verify
these joints.

The Dungeon generator fills the chosen grid with seeded rectangular rooms and
straight, T-shaped or cross corridors. It creates physical openings and torch
placeables, but not interactive doors or other furnishings.
The reviewed wall model repeats at up to 10-foot intervals, replacing only the
DM wall rendering while retaining the original collision and sight geometry.
Its source FBX masonry materials require an explicit opaque-material import
override. Missing models fall back to procedural walls; player projections
currently retain those procedural walls and still need modeled-wall validation.
Generation with structures requires at least a 12 x 12-square board.

Dice assets use the same provenance and scale process, but remain a separate
physical-dice workflow because collider geometry and settling differ from
terrain placeables.
