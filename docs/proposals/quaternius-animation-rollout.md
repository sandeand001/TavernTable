# Quaternius animation rollout

Date: 2026-12-11. Blade variation, uncontested melee outcomes, measured paired
hits, map-wide combat guards and equipped-hand grips implemented. Authored
combat-entry/exit sequences, defensive decisions and dodge/block playback remain planned.
Task status belongs in [TODO.md](../../TODO.md#visual-features), not a second
checklist here.

Current acceptance: the user approved the reviewed sword/axe/dagger
presentation on **2026-12-12**, including attack variety, guards, grips, contact
and dagger recovery. Other appearances, protected rigs and future dodge/block
choreography retain their separate review gates.

The following implementation increment adds explicit Shield/Pass decisions for
pending single-blade attacks. It has separate technical/visual acceptance from
the approved attacker presentation.

## Recommendation

Make all **252 distinct motion clips** inspectable in an isolated animation
preview, then expose suitable clips through the existing Actions, combat,
movement, furniture and NPC presentation seams. Do not put hundreds of commands
in the radial menu, load both complete libraries at startup, or invent gameplay
abilities because an animation exists.

There are **217 ordinary tabletop/creature/work candidates** and **35
setting-specific or advanced cinematic candidates**. These are review groups,
not promises that every clip fits every rig or gameplay state. New shared-board
actions require per-clip approval; advanced travel remains preview-only until
the corresponding physical route and rules exist.

## What is available

The usage counts in this table are the first unarmed-milestone snapshot,
before the later combat, locomotion and [expressive subsets](#named-expressive-subsets).

| Library | Named entries | Motion clips | Source motions used by runtime | Not yet used | Newly available beyond Standard |
| ------- | ------------: | -----------: | -----------------: | -----------------: | ------------------------------: |
| UAL1 Source | 120 | 119 | 14 | 105 | 77 |
| UAL2 Source | 134 | 133 | 10 | 123 | 91 |
| **Total** | **254** | **252** | **24** | **228** | **168** |

The other two entries are `A_TPose` references, one per library. Root-motion,
in-place, FBX and Blender variants do not multiply these counts. There were also
65 previously cataloged Standard motion clips that had not been integrated at that milestone.
The separate female mannequin is an unanimated reference/retargeting target,
not another collection of animations.

- [Clip inventory](../ANIMATION-INVENTORY.csv): exact names, paths, duration,
  channel counts, suggested loop/category/task, prior Standard availability and
  current runtime use. Loop suggestions are inferred from names, not approved
  playback settings.
- [Main inventory](../ASSET-INVENTORY.csv): reconciled project-wide asset rows.
- [Source manifest](../../assets/animated-sprites/source-packs/SOURCE-PACK-MANIFEST.json):
  archive and extracted-file SHA-256, license notices and retained provenance.
- [Ingestion record](../ASSET-INGESTION.md#quaternius-animation-source-intake-2026-12-11):
  location, verification and distribution boundaries.

Both supplied packs are CC0. Keep animation delivery separate from the
Mixamo/QAL or other licenses of character models and equipment.

## Preserve the existing foundation

Before the first variation milestone, the app used these nine source motions:

- UAL1 combat: `Pistol_Shoot`, `Spell_Simple_Shoot`.
- UAL1 furniture: `Sitting_Enter`, `Sitting_Exit`, `Sitting_Idle_Loop`,
  `Crouch_Fwd_Loop`.
- UAL2 combat: `Sword_Regular_A`, `Sword_Heavy_Combo`.
- UAL2 furniture: `LayToIdle`.

Those four runtime bundles remain byte-for-byte unchanged and retain their
Standard provenance. The new Source-derived subset supplements them rather
than replacing the full exports or changing the existing manual previews.

## First blade-variation milestone

Historical first increment: the fragment pool below has since been superseded
for automatic playback by the complete-cycle correction described next.

The first implementation delivers three complete, one-handed regular cuts.
`Sword_Regular_A` and `Sword_Regular_B` include their respective authored
`_Rec` clips; `Sword_Regular_C` includes its own recovery. These five source
motions produce three prepared runtime clips in
[UAL2-Melee.glb](../../assets/animated-sprites/UAL2-Melee.glb), **749,036 bytes**,
with no textures or character geometry. Four of the five source motions were
previously unused; `Sword_Regular_A` also remains in the unchanged legacy bundle.
Composite playback clips do not become extra source-inventory entries.

Compatible one-handed sword/axe/dagger visual families share a pseudo-random
pool. Selection occurs inside the committed action, excludes the preceding
variant where alternatives exist, and is retained in history for save/reopen,
receipts, shared presentations and idempotent retries. Both 2014 and 2024 weapon
identifiers are recognized. Two-handed, unsupported and non-bladed weapons keep
their existing presentation; thrown modes cannot select a melee cut. The
automatic variants are registered but do not clutter the manual action menu.

Reproduce or verify the source derivative from the project root, with the
retained Source contents available:

```powershell
node tools\animations\prepare-melee.js
node tools\animations\prepare-melee.js --check
```

The [runtime manifest](../../assets/animated-sprites/UAL2-Melee.manifest.json)
records source/output fingerprints, original clip names and measured timings.
The exporter retains the rest hierarchy and joint metadata, rejects mismatched
recovery seams and preserves authored playback speed. Source files are unchanged.

Verification: **125 focused Jest cases and ten packaging cases pass**, along
with scoped lint/layering, contract type-checks and real Chrome playback of the
compact asset. Six unprotected humanoid appearances were exercised; encrypted
appearances need an authorized key before their real-rig checks can run.
User visual acceptance remains pending. Local command checks used the installed
Node 24.4.1; this is not certification of the declared Node 24.15+ release engine.

That first milestone covered attacker variation only. The following increment
adds uncontested blade outcomes and paired hit contact, not the complete
defensive-decision or dodge/block system.

## Complete-cycle and physical-grip correction

User review exposed two gaps in the earlier checks. Preserving source frames
did not establish a coherent guard-to-guard cycle: the UAL2 cuts began roughly
36-145 degrees away from `Sword_Idle`, versus about 5 degrees for UAL1
`Sword_Attack` and `Sword_Attack_Standing`. Closing the fingers also did not
establish a grasp: all three tested handles still passed through the palm.

Automatic blade selection now uses those two complete UAL1 cycles in
`UAL1-BladeCycles.glb` (483,128 bytes), with the descending strike at frame
13/30 and complete authored wind-up/recovery. The generic Sword Strike preview
uses the standing cycle too. New command IDs preserve old saved variant
decoding without continuing to select the fragments. `Sword_Attack_RM` is
the root-motion export of the same motion, not another distinct clip.
Regenerate/check with `node tools\animations\prepare-blade-cycles.js [--check]`.

Grip fitting now derives a cavity from the posed finger curves and actual
skinned surfaces. It rejects palm volume, fits multiple shaft stations, and
requires opposing contact rather than merely maximizing empty clearance.
Surface winding avoids direction-dependent parity at open clothing cuffs.
The mesh's actual handle section is centred in that socket; handle girth is
independent of blade length, so a dagger does not inherit a toy-sized shaft.
Bounded grip relaxation is allowed only when needed to obtain a measured
clear grasp on a differently proportioned rig.

Saved dagger history also confirmed repeated unintended **thrown** attacks,
which used the generic pistol/ranged placeholder. Mode choice now follows
configured preference across all viable candidates, rather than the first
distant candidate. Nearby dagger attacks default to melee; explicit throwing
remains selectable and uses the dedicated thrown-weapon presentation.

Validation includes complete-cycle guard boundaries, raised anticipation,
substantial hand travel and recovery; six actual-rig shaft-volume/contact
cases; guarded hit contact; mode selection and host/player compatibility.
179 focused Jest cases and ten packaging cases pass, with scoped lint, types,
layering and deterministic asset checks. Native playback exercised both sword
cycles plus axe and dagger attacks, automatically selected melee for the dagger,
showed 0.32-0.38 tile of pre-impact hand rise, connected within 0.002 tile and
returned to guard with unchanged HP/positions. Native grip close-ups were
inspected. User visual acceptance and protected-rig checks remain pending.

## Uncontested melee contact milestone

### Live presentation follow-up

Further user review caught three independent presentation defects. Active
target rings and range outlines bypassed depth testing. They now use the same
under-creature, depth-tested indicator grouping as persistent effects, without
changing air/ground projection heights.

The old lunge interpolated from time zero while both feet were planted.
Complete-cycle alignment now waits until frame 8, reaches contact at frame 13,
holds until frame 24 and returns with the recovery footwork. Daggers/handaxes
select the stepping cycle; standing cuts are no longer in their automatic pool.
This intentionally permits repeats when only one compatible short-blade cycle
is available rather than adding an inappropriate stationary variant.

The axe was still equipped and its mesh existed, but global grip-girth scaling
collapsed the axe head as well as the handle. Handle fitting is now local to
the authored handle region, leaving head/blade proportions intact. A meaningful
minimum shaft radius prevents fitting a near-invisible needle into a mesh gap;
the grip can relax only as needed for a clear, supported grasp.

191 focused Jest cases and ten packaging cases pass, including original head
width, physical handle clearance, planted wind-up/recovery, visible axe lifetime,
selector behavior and the authoritative player dagger step. Native screenshots
show target rings behind both creatures and the restored axe head. Native
dagger playback measured zero pre-step translation, zero planted-hold drift,
0.248 tile of step travel and 0.0012 tile blade/skin gap; HP and canonical
positions stayed unchanged. Axe playback retained its model and hit reaction.
User visual acceptance remains pending.

### Recovery and variety follow-up

The retreat issue was not just easing: the original lower-body recovery
travelled forward while the model was translated backward. Runtime playback
now retraces the accepted approach with the lower body during retreat, while
upper-body recovery tracks continue forward. The original source GLBs are
unchanged. A regression compares both feet's return trajectory with their
approach rather than incorrectly requiring one stepping toe to stay fixed.

The automatic sword/axe pool again has four reviewed choices: both complete
UAL1 cycles and distinct prepared UAL2 B/C cuts. Modular opening-pose fades
finish before their strike clocks advance, so anticipation is visible rather
than lost during blending. A remains compatibility-only because its alignment
is unsuitable for the reviewed placements. Short blades retain the stepping
cycle until more compatible short-blade footwork is reviewed.

The sword dummy's two latest saved uses were natural-1 misses against AC 0,
so no reaction was correct. No hit/AC exceptions were changed. Native testing
then observed three ordinary sword hits with three reactions and a natural-1
miss without a reaction; three distinct attacks appeared in four uses.
Preparation held the authored clock for 35 rendered frames. Dagger return feet
matched the approach within 0.015 tile, with unchanged canonical position.
208 focused Jest cases and ten packaging cases pass, including preparation
cancellation/replay, both editions' selection and actual host/player commands.
The new isolated acceptance campaign is **Combat Recovery and Variety (2024)**.
The user approved this presentation on 2026-12-12.

The kept natural d20 is now structured and validated for normal, advantage and
disadvantage rolls. Single-target, single-strike blade attacks compare the final
total with the existing rules owner's current effective AC: ties hit, natural
1 misses even against AC 0, and natural 20 hits. Available non-weapon reactions
or a declared readied reaction leave resolution pending. Closing those decision
windows and finalizing after defensive changes still needs its own UX.

For supported adjacent, standing, grounded hits,
[MeleeContact.js](../../src/scene/token-adapter/MeleeContact.js) samples the
retargeted cut's real cutting vertices and the defender's posed skin. A
clearance-checked lunge of at most 0.6 tile and a visual turn align the strike.
The original UAL2 A/B markers were 8/30 seconds and C was 20/30 seconds;
current complete UAL1 cycles use 13/30 seconds. A frame that crosses
the marker first renders that exact pose, preventing variable frame rates from
skipping contact. The defender holds its sampled pose until then and starts a
trimmed version of the existing hit reaction. No additional Quaternius source
motion is consumed, so the inventory counts above are unchanged.

Both participants are reserved during contact playback. Movement, removal,
incompatible poses or changed geometry/appearance cancel it safely. Canonical
placement/facing, reach, movement, Reaction resources and HP are unchanged;
damage/HP stays manual. Saved/shared visuals carry only the target snapshot and
hit/miss/pending presentation metadata, not private AC. Hidden or stale targets
do not receive paired playback.

Verification includes 22 actual-rig geometry/lifecycle cases: 15 weapon/cut/rig
combinations, three uneven-frame regressions and interruption/save cases. The
regressions require real cutting-edge/skin contact within 0.015 tile when the
reaction begins, not overlap with a bounding box. Native sword, axe and dagger
attacks against actual AC-0 training targets also verified contact/flinches,
structured rolls, unchanged canonical positions and manual HP. Broader focused
domain, protocol, physical-roll, host and packaging checks pass. Protected rigs
still require authorized keys; the local Node release caveat above still applies.

### First supported defensive decisions

The defender now receives an **Incoming melee attack: React or Pass** panel for
an available Shield spell or unresolved custom/readied defence. The original
strike does not play while that decision is pending. Shield is an explicit
choice, never automatically cast: normal Reaction and spell-slot/resource costs
are committed with its non-stacking +5 AC effect and the final attack outcome.
The AC bonus is separate from the character's manual adjustment, appears in the
sheet, survives reopening and expires at the start of the caster's next turn.
Higher slots still add only +5. Early ending does not refund resources.

Passing spends no Reaction or movement. Unsupported defensive effects remain
manual before passing; unrelated reaction spells do not delay weapon attacks.
Finalization reuses the kept roll and original variant, preserves natural-1/20
exceptions and ties, and publishes one final attacker presentation through the
existing authority/receipt path. Duplicate requests do not spend or play again.
Pending exchanges prevent turn/movement advancement and nested attacks.
Finalized decisions lock the corresponding action Undo; later DM corrections
remain explicit rather than replaying an already-seen exchange.

The isolated **Defensive Decisions and Shield (2024)** campaign retains the
approved six-actor board, with Shield on Sword Target (AC 10, or 15 with Shield).
Native testing observed an attack totaling 11 stay unplayed, then become a miss
after Shield, costing one slot and Reaction while HP stayed 100. A separate
natural-twenty hit waited for Pass, then played its original variant once and
produced the timed flinch without spending the defender's Reaction. Independent
saved-state loading retained AC 15 and the miss; starting the next defender turn
restored AC 10. Separate assigned-player host tests cover both editions.
User acceptance of this new decision UI remains pending.
Verification: 250 focused Jest cases plus ten frontend-packaging cases pass,
with scoped formatting/lint, contracts, layering and whitespace checks.
Regressions also cover pending save/reopen, higher-slot costs, non-stacking,
incapacitated Pass, irrelevant reactions, removal cancellation, immutable saved
outcomes, actor authority and duplicate receipts.

### Owner popouts and equipment-aware unarmed strikes

Pending decisions now open an attention-catching, focused popout for the
assigned target owner and the DM, including player-owned targets. The owner
receives only their target and eligible decisions, not the attacker's private
records. A different currently observed creature does not hide the notice:
after explicit confirmation, control switches through normal observer
authorization before using the existing action command. No new control bypass
or reaction cost path is introduced. Later/Escape snoozes the dialog without
passing, and a pending-reaction button reopens it. Another controller resolving
the decision closes the stale dialog.

The old unarmed mapping always used the same right-hand Mixamo punch while
leaving the equipped weapon attached. The initial correction selected a free
hand, or a kick for occupied hands; the current weapon-equipped kick policy
below supersedes that selection.
`UAL1-Unarmed.glb` contains Source `Punch_Jab`, `Punch_Cross` and `Kick` in
546,224 bytes, without geometry/textures. Rebuild/check with
`node tools\animations\prepare-unarmed.js [--check]`. Both inventories and source
notices retain the contributing motions' provenance.

Limb names were not sufficient: full-cycle tests caught the occupied sword hand
travelling 0.258 tile during the new punch's preparation. Each token's retargeted
clip now keeps non-striking arms in their entering guard through the blend;
shared source/cache clips remain unchanged. Actual-rig tests measure world-tile
limb travel through preparation/strike/recovery, visible equipment and return
to guard on knight, mutant and female archer.

Native UI playback committed `attack:unarmed` as a left-hand strike with the
sword held (0.249 tile fist travel, 0.00383 tile sword-hand travel), then a real
kick after equipping a shield (0.737 tile foot travel, hands below 0.0011).
Neither attack changed equipment. Native DM and authenticated owner popouts
appeared without opening the defender sheet; owner Shield finalized a total-14
attack as a miss at AC 15, with one spell slot and Reaction spent.
359 focused Jest cases and ten frontend-packaging cases pass, with scoped
JS/CSS lint, contract types, layering, deterministic generation and inventory
checks. Real host tests cover both editions, off-view owner notices, foreign
filtering, late/duplicate decisions and persisted unarmed choices.
The isolated review campaign is **Owner Reactions and Unarmed (2024)**.
That first increment supplied limb choice, not contact acceptance. User review
then caught the short punch and absent target reaction; the correction follows.

### Measured unarmed contact correction

Any equipped weapon means an unarmed kick. Weaponless combatants alternate
between the authored hook and the measured kick. The lower straight cross
was removed from new selections after visual review. It and the earlier
left-hand punch remain readable in committed visuals. Unequipped equipment
does not change the pool. Attack rolls, costs and damage are unchanged.

The saved reported punch kept natural 17 / total 22 but had no outcome/contact:
unarmed commands had not entered the paired-hit pipeline. They now use the same
effective-AC/natural-d20 resolution and Shield/Pass finalization as blades.
Public contacts identify a reviewed striking limb instead of pretending the
equipped sword is the attacking surface.

The contact planner samples actual skinned knuckles/foot vertices and posed
target triangles. Punches and kicks use a lower-body step with alternating
foot plants on approach and retreat. Root travel ends before the strike,
and the authored strike and recovery play from the reached stance. Only
footwork is borrowed; no extra sword swing or attack is played. Source GLBs
and inventory motion counts remain unchanged. In-place
miss/standalone variants preserve the previous no-lunge behavior. Striking-limb
markers are measured at full extension and pinned even with uneven frames.
The existing trimmed defender reaction starts only at confirmed contact.

Before/after native screenshots were inspected at full strike weight. A fresh
left-hand hit (natural 6 / total 11 against AC 0) connected within 0.0019 tile
(about 3 mm), triggered one visible recoil and returned to guard; HP stayed 100
and both canonical positions were unchanged. Native right-hand punches and
full-hands kicks also connected and triggered reactions. Actual-rig regression
checks cover leading striking skin, natural approach/retreat, misses without
fake reactions, and preserved weapon grips. The isolated review campaign is
**Measured Unarmed Contact (2024)**. On 2026-12-12 the user accepted the current
tested stage as good enough for now; further polish is non-blocking. Other
appearances and broader attack families retain their separate review gates.
Verification: 386 focused Jest cases and ten frontend-packaging cases pass,
plus scoped lint, contract types, layering and unchanged derivative-bundle
checks. Regressions require actual leading-skin contact when the reaction starts,
measured extension markers, mirrored approach/retreat, and misses without a fake
lunge or hit reaction. These checks replace limb choice alone as the acceptance
signal for connected unarmed hits.

Remaining work includes broader defensive automation, attributed misses
and measured dodge/block choreography, unarmed/ranged/spell attack outcomes,
and broader shared-client timing/visual acceptance.

## Combat guards and equipped-hand grips

The original attack frames were intact. The missing readiness came from
blending relaxed standing directly into an advancing attack, then returning
to relaxed standing. Combat now selects a persistent guard for every eligible
map actor, not just the active turn. Selected equipment takes precedence over
the empty-handed class fallback. Ending a turn keeps the guard; ending combat
returns to relaxed idle. Movement, active actions, prone recovery, furniture
and flight retain their existing handling.

### Draw and stow

The sheet's Draw/Stow buttons control the exact equipped weapon shown on
the sprite, without changing inventory or turn budgets. The local and
hosted command paths enforce the same readiness rule. Viewers receive
the visible weapon style and whether it is drawn, not the underlying
item ID. Reload restores the final mount without replaying the animation.

Swords and axes use `Sword_Enter` and `Sword_Exit` when a sampled transfer
fits the rig. Daggers use an instant hip transfer. An unsupported handoff
uses the final mount without the motion. One prop transfers between mounts,
and the finger override only applies while the weapon is held. A released
attack sequence keeps the prop in hand until playback finishes. Bows stay
in the left hand; pulling the bowstring remains part of the shot, not a
separate weapon draw.

The two new rig-only bundles contain six source motions:

- `UAL1-CombatStances.glb`, 736,172 bytes: `Sword_Idle`, `PunchKick_Enter`,
  `Idle_Loop`.
- `UAL2-CombatStances.glb`, 824,368 bytes: `Sword_Heavy_A`, `Bow_Aim_Neutral`,
  `Idle_Shield_Loop`.

Melee, caster ready, ranged and shield profiles use authored loops. The caster
ready stance keeps the hands lowered; the removed `Spell_Simple_Idle_Loop`
remains in the source library for active casting, not a held combat idle. The
committed quick spell still plays `Spell_Simple_Shoot`. Unarmed guard
holds the entry endpoint, and heavy guard holds the attack opening; neither
plays an extra attack or claims an absent idle loop. The original attack GLB
remains byte-identical. Reproduce/check with
`node tools\animations\prepare-combat-stances.js [--check]`; matching manifests
record fingerprints and timings. Draw and stow are distinct transitions,
not repeated before each strike.

Weapon attachment alone did not close the fingers. Equipped-hand presentation
samples the authored `Sword_Idle` finger grip, retargeted to each actual
rig, while leaving the wrist and weapon attachment unchanged. The source pose
is restored before every mixer evaluation, including zero-time resampling,
and the grip is reapplied afterward. This avoids constant-track caching
leaving a clenched hand after unequip. Empty/casting hands keep their own
animation. Reduced-finger and split-skin rigs are measured using rendered skin,
not an assumed three-joint finger chain.

Player snapshots carry only a reviewed combat-stance family, not private
class, equipment, AC or spell data. Hidden actors remain filtered; connected
room projections receive the same presentation intent. Stances add no action,
AC, resource cost or canonical movement, and do not add missing weapon models.

Verification: 174 focused Jest cases and ten packaging cases pass, including
the current `de19174` target-selector tests, six unprotected grip rigs, all six
guard profiles, guarded contact, late-load cancellation, player publication and
prone/stand-up recovery. Native attacks verified sword/axe/dagger contact within
0.002 tile, unchanged HP/positions, and return to guard. All seven demonstration
actors changed to guards together and relaxed on End Combat. Protected-rig
checks and user visual acceptance remain pending; the earlier Node release
caveat still applies.

Extend these existing owners rather than creating a parallel animation system:

| Owner | Existing responsibility / implementation seam |
| ----- | ---------------------------------------------- |
| [HumanoidActionCatalog.js](../../src/config/HumanoidActionCatalog.js) | Shared animation descriptors and manual actions; GLB descriptors already support named Quaternius clips, lazy loading and retargeting. |
| [AnimationController.js](../../src/scene/token-adapter/AnimationController.js) | Source/clip caching, mixers, retargeting, lazy first use and manual-action lifetime. |
| [HumanoidRig.js](../../src/scene/token-adapter/HumanoidRig.js) | Maps the supplied pelvis/spine/limb naming scheme onto the shared humanoid rig. Matching names alone are not visual compatibility proof. |
| [MannequinConfig.js](../../src/config/token-adapter/MannequinConfig.js) | Shared movement profiles; do not make a separate movement implementation per appearance. |
| [CharacterLibrary.js](../../src/entities/characters/CharacterLibrary.js) | Existing derived AC owner; extend its structured contributor metadata rather than calculating a second AC in the renderer. |
| [CombatSession.js](../../src/entities/characters/CombatSession.js) | Committed actions and per-target roll records; the choreography expansion needs finalized per-strike outcomes, not just roll text. |
| [ActionVisuals.js](../../src/entities/characters/combat/ActionVisuals.js) | Currently chooses a generic attacker presentation; extend selection to outcome-aware attack/defence pairs. |
| [WeaponVisuals.js](../../src/scene/token-adapter/WeaponVisuals.js) | Attaches the selected equipped weapon; animation selection must not invent equipment. |
| [FurnitureTransitions.js](../../src/scene/token-adapter/FurnitureTransitions.js) | Existing chair/bed transition and contact alignment. |
| [TokenCommandConfig.js](../../src/config/TokenCommandConfig.js), [PlayerPublicProtocol.js](../../src/campaigns/PlayerPublicProtocol.js) and [movement-presentations.js](../../tools/movement-presentations.js) | Canonical command IDs, validated shared presentations and visibility filtering. |

## Sequence and coverage

UAL-01 precedes every runtime expansion. UAL-02 follows UAL-01. UAL-03 through
UAL-06 can then be delivered independently, reusing UAL-02's inspection and
manual-preview path. UAL-07 is the cross-phase acceptance gate.
The first narrow UAL-01/UAL-03 variation milestone uses focused actual-rig
fixtures and an isolated browser preview before the broader UAL-02 catalog
browser; it does not remove that browser from the remaining rollout.

| Task | Primary clip coverage | Motion count |
| ---- | --------------------- | -----------: |
| UAL-01 | Runtime subset preparation and compatibility foundation | Cross-cutting |
| UAL-02 | Emotes and idle variations | 19 |
| UAL-03 | Melee/shield 46, archery 6, spellcasting 8, reactions/death 8 | 68 |
| UAL-04 | Locomotion 47 and physical traversal 22 | 69 |
| UAL-05 | Furniture 12 and world/work interactions 29 | 41 |
| UAL-06 | Zombie 20, advanced cinematic 27, modern optional 8 | 55 |
| UAL-07 | Shared-play, performance and coverage acceptance | Cross-cutting |
| **Total primary coverage** | Every motion has exactly one proposed owner | **252** |

### UAL-01: small runtime bundles and compatibility

Prepare deterministic, animation-only GLB subsets from the verified sources;
preserve the complete required rig hierarchy, rest transforms and authored
timing. Reuse the current texture-free subset approach. Group by actual use
(core movement, combat family, interactions, emotes and optional profiles),
measure the output, and lazy-load nonessential groups. A direct load of both
in-place source GLBs alone would fetch **42,096,356 bytes** before any root-motion
variants, so the complete authoring exports are not appropriate runtime imports.

Keep exact source clip names, pack-qualified catalog identities, fingerprints
and retained-source attribution. Existing action keys/save IDs stay stable.
Use explicit named-clip descriptors, `format: 'GLB'`, `rig: 'quaternius'` and
the established retarget path; do not expose arbitrary source URLs to clients.
Test the source rig, all currently registered Mixamo appearances and authorized
protected appearances. Record unavailable protected-rig tests as unverified.

Compare in-place and root-motion versions deliberately. Root motion may drive
an approved visual transition but must never become a second source of token
position, route cost or collision truth. Keep the existing working clip until a
replacement passes actual-rig, transition and visual review.

### UAL-02: broad access without menu overload

Add a searchable, categorized animation browser with an isolated preview stage,
loop/stop controls and clip/source details. The inspection target is all 252
motions; keep both reference poses out of player action lists. Shared-board
playback is a separately approved subset, not a switch that exposes everything.

Add useful idle/emote choices first: talking, looking around, tired, celebration,
crying, folded arms, nodding, yes/no and surprise. Reuse existing action IDs when
replacing a preview, with favorites/quick actions in the radial menu and the full
catalog in a secondary browser. Do not add a competing command registry.
Except for the explicitly mimed selections below, idle variants named for a
prop require that prop or remain preview-only.
New visual actions must stop/cancel cleanly and must not spend resources, modify
conditions, move the canonical actor or interrupt protected traversal states.

#### Named expressive subsets

The expressive picker keeps Wave, Rumba Dance, Fancy Pose, Dynamic Pose and
Defeated first, followed by 21 named motions from the in-place CC0 Source GLBs.
`RADIAL_EMOTES` references the actual `MANUAL_ACTIONS` objects. Random Idle and
the historical `emote-jump` alias for Rumba remain valid legacy actions, not
extra picker entries. The separate Jump action and combat descriptors are unchanged.

| On-demand GLB | Takes | Bytes |
| --- | ---: | ---: |
| UAL1-Emotions | 3 | 917,064 |
| UAL1-HandSigns | 3 | 464,200 |
| UAL1-SocialIdles | 3 | 917,188 |
| UAL1-MimedScenes | 4 | 966,012 |
| UAL2-Reactions | 4 | 938,300 |
| UAL2-MimedScenes | 4 | 950,804 |

The six GLBs are not loaded at character startup. Selecting a take loads its group;
the other takes in the same file reuse that download. `_Loop` takes repeat until
interrupted; one-shots return to idle. The cup, torch, lantern, phone, rail and
seat exist only in the gesture. Nothing is placed, consumed, lit, equipped or
occupied. Rock, paper and scissors are hand signs, not items or game results.

From the project root, build and compare the derivatives without copying raw
assets into this checkout (omit `--source-dir` if the private source folder is local):

```powershell
$sources = '..\Taverntable\assets\animated-sprites\source-packs\animations'
node tools\animations\prepare-emotes.js --source-dir $sources
node tools\animations\prepare-emotes.js --source-dir $sources --check
```

The [builder](../../tools/animations/prepare-emotes.js) verifies the source
file's pinned SHA-256, strips geometry, and checks every take with Three.js:
name, duration, channel count, track bindings, interpolation, key times and
values. Each sibling `.manifest.json` records those signatures and the output
fingerprint. The 21 source rows in each inventory retain their original
pack/clip identities; neither alternate exports nor existing Mixamo actions count as new takes.

Playback checks live in `HumanoidContracts.test.js` and `ManualActionMotion.test.js`.
They exercise the named takes on real rigs, interrupt a loop with movement,
and compare position, equipment and conditions before and after playback.
`FrontendPackage.test.js` checks the real catalog and derivative bytes against
the packaged files and excludes the original GLBs. These are isolated fixtures,
not changes to a campaign or a deployment.

Verification on Node 24.15.0: the six unprotected humanoid rigs passed **162
emote playback cases** (21 new plus six legacy commands per rig). The equipped
rig, picker identity/order, existing menu metadata and combat-practice checks
also passed. Byte regeneration matched all six GLBs and manifests, with 195
channels per source take. The real local frontend build included exactly
5,153,568 bytes of expressive GLBs and no source packs; no allowlist change
was needed. This verification does not certify protected rigs or visual acceptance.

### UAL-03: equipment-aware combat and committed reactions

The following choreography requirements were clarified and confirmed with the
user on 2026-12-11. Attacker variation, uncontested blade hits and the first
Shield/Pass finalization increment above are implemented, as are stationary
responses to reviewed blade misses. Other attack families and defence
presentations remain pending. Coverage is all
attack rolls, delivered as melee/unarmed first, then
ranged weapons and spell attacks. Saving-throw spells need separate presentation
rules and must not be resolved against AC.

Extend the existing **Integrate weapons and combat animations** task rather
than opening another combat implementation. Add proper bow draw/aim/shoot,
unarmed jab/cross/hook/knee/kick, regular/light/heavy sword families, shield poses
and simple/double spellcasting. Preserve the existing generic fallback while
reviewing proper archery; do not present `Pistol_Shoot` as an authored bow shot.

#### Weapon-compatible variation

`Sword` is a source-clip label, not a sword-only restriction. Reuse reviewed
motions for other compatible bladed weapons, including appropriate axe,
dagger and polearm attacks. Build eligible pools by slash/thrust trajectory,
grip/handedness, weapon size/reach, stance and the actual equipped visual model;
do not give every bladed weapon every sword animation or use a cutting motion
indiscriminately for non-bladed weapons.

Current and next candidate batches:

- **UAL2 light cuts (implemented; user visual review pending):**
  `Sword_Light_A`, `_B` and `_C` join their corresponding `_Rec` clips in
  the independently lazy-loaded `UAL2-SwordLight.glb` (593,600 bytes).
  They join the existing committed pool only when both the one-handed melee
  weapon and its displayed appearance are swords. The existing regular cuts
  and complete UAL1 cycles stay available; axe and dagger pools are unchanged.
  The added cuts use measured impact markers at 0.250 s, 0.242 s and
  0.467 s in their authored clips. Actual-rig tests confirm blade contact,
  return to guard and safe stationary misses at unchanged placements.
  The expanded slice passed 193 focused rig/rules/UI cases, 11 actual-host
  cases and three frontend-packaging cases. `Sword_Light_D` remains a
  separate candidate.
- **UAL2 heavy cuts (ready for review):** A, B and C join their authored
  recoveries and retain their authored one-handed motion. Greatswords and
  greataxes use the heavy pool; battleaxes use it only via the explicit
  two-handed option with a hand free. Those grip requirements still apply to
  the rules, regardless of the interim visual. Heavy D is practice only.
- **UAL2 close strikes:** the weaponless hook joins the measured kick in
  the committed unarmed pool. Uppercut, knee and the authored combo are independent
  previews; they do not replace the equipped-weapon kick or add attacks.
- **UAL2 archery:** the bow follows the left hand and the arrow follows the
  draw hand through the nock and release. Aiming high/low and rapid fire
  are practice previews; a single committed shot cannot produce a burst.
  Thrown attacks have a distinct overhand release rather than a bow shot.
- **UAL1 spellcasting:** authored simple and double preparation, release
  and exit replace the generic cast while keeping the neutral idle.
  The printed level selects the casting family; raising the slot level
  does not add releases or change a saving-throw spell into an attack.

Choose pseudo-randomly within the eligible pool, avoiding immediate repetition
when suitable alternatives exist. Select once per committed strike/projectile
under the session authority and retain that selection across clients and
retries. Presentation randomness never changes dice, hit probability or damage.
Split attacks/recoveries may form sequences, but one attack roll must not become
several damaging contacts or grant extra attacks.

#### Resolve the outcome before choosing the paired response

Use the final structured attack roll and the target's **current total effective
AC**, not base AC alone. Include applicable armor, shield, Dexterity,
equipment/custom bonuses, temporary effects and attack-specific modifiers such
as cover through the existing rules/stat owners. Retain the selected d20 and
normal critical-hit/miss and edition-specific exceptions; ordinary attack totals
equal to AC hit. Never parse displayed roll text or duplicate the AC formula in
animation code.

Finalize a distinct outcome for each selected target and attack projectile.
When an applicable defensive reaction or DM decision can change the result,
wait for it before the final contact/miss presentation. For example, a real
Shield spell spends its normal resources and changes effective AC before the
result is finalized; do not cast it automatically or require DM confirmation
for every uncontested attack. Missing/unresolved inputs remain explicitly
pending rather than producing an invented hit or miss.

Hit/miss determination becomes automatic, but damage rolls and damage/HP
application retain their existing manual workflow. A confirmed hit must visibly
connect; a confirmed miss must avoid damaging body contact or show a convincing
block/deflection. A cosmetic defensive motion cannot turn a finalized hit into
a miss. Death, knockback, prone and other condition presentations still require
their own authoritative outcomes.

#### AC-aware defence attribution

**Stationary blade evasion and caster idle accepted for this slice (2026-12-13).**
The first travelling dodge/walk-back slice was rejected in visual review.
The existing character-stat owner now exposes the contributions already used by
its AC calculation. A supported ordinary miss below the lesser of base total AC
and `10 + applicable Dexterity` may commit stationary evasion; unknown statblock
AC, natural ones and incapable/immobile defenders do not acquire an invented dodge.
Supported standing cases without active evasion use a collision-checked attacker
whiff. Physical armor/shield/magic presentations remain separate future work.

The reviewed automatic blade variants use directional sways or an in-place hop,
selected deterministically from the actual threat height, target proportions and
complete weapon path. The sway measures the incoming blade motion before
impact, then biases the lean and torso turn away from that side. The hips
lower slightly and the knees absorb the shift while the feet and horizontal
root stay planted. Hops use coordinated
whole-body takeoff, tuck and landing poses from the existing `Jumping` clip.
The arms and torso leave the entering guard during the hop. The arms return
toward guard as the knees absorb the landing. A bounded vertical flight curve
replaces authored horizontal root movement; there is no walk-back, flight
activation or paid movement action.
The nominal trajectory profile is committed with the miss; fitting the rendered
response does not introduce another defensive roll or client-side randomness.
Actual weapon geometry and posed defender skin are checked through the complete
approach, strike and recovery with conservative swept volumes and adaptive
refinement, retaining at least 0.02 tile of clearance. Bounds refit to the posed
skin cull distant triangle groups during aim fitting and swept tests without
changing the triangles, the exact intersection test or the margin. The planner
checks the high-risk impact and landing intervals first to reject bad candidates,
but certifies the entire path before starting playback. It reuses map clearance
queries during fitting, then rechecks the chosen path and defender envelope
against the current scene. Miss aiming is a close near-miss rather than a forced
damaging contact at the old body location.
Headroom and supported stationary space are checked without moving either
canonical actor. Both actors return through the original attack timeline.
No extra AC, Reaction, Dodge action, movement cost or automatic damage/HP is added.

The missing-hit regression also covers all four variants from either side of
the target after real-map relocation and guard changes: skinned snapshots must
update bind inverses as well as bone world matrices. Pose copies preserve
individual bone identity because imported rigs can contain duplicate bone names.

The initial stationary correction passed 438 focused rule/UI/actual-rig/host
cases and three frontend-packaging cases. The whole-body follow-up was
previewed in the same AC-20 review campaign: the target rose 0.35 tile without
horizontal travel, moved both wrists relative to its hips, and returned to the
same space and original guard. Preparation for four sword variants measured
0.40–1.86 seconds, down from a prior 14.17-second preview of the stepping variant
on the same map. These were cosmetic previews, not committed rolls or changes
to resources. Polish verification passed 56 final actual-rig cases, 11
actual-host cases, 205 related guard/rules/UI cases and three packaging cases.
The user accepted the subsequent directional-sway and caster-idle polish.
This does not approve any of the unimplemented block or attack families.

The directional-sway and caster-idle follow-up passed 263 combat cases and 11
actual-host cases. All 14 affected paired-miss cases passed again after slightly
shortening the miss approach to preserve clearance through recovery against the
neutral caster. The native review measured a 0.034-tile hip dip, roughly
15 degrees of torso turn, and no perceptible foot movement. Four sword
previews prepared in 0.47–1.94 seconds. The caster waited with lowered hands and
returned to the same guard, without committing rolls or changing resources.

The new Source-library rolling dodges and their ending crouches were measured,
not enabled by name: full rolls exceed this cosmetic range, and the proposed
planted-foot crouch did not clear the reviewed blade arcs. The discarded runtime
prototype was removed. Source coverage counts are unchanged by this increment.
The expanded grounded review adds measured unarmed responses, physical shield
blocks and Shield spell wards. For a confirmed block, the weapon stops at the
intercept and recoils instead of playing its old through-swing. Armor-only and
unknown contributions remain checked whiffs, not invented blocks. Shove was
added last as a grounded attempt; its result is still manual.

The shield's rear grip stays in the supporting hand while the plate faces
forward in guard or meets the incoming attack on a block. The heavy cuts
follow `Sword_Heavy_A`, `Sword_Heavy_B` and `Sword_Heavy_C` with the weapon in
the lead hand. The free arm, weapon path, weight shift and steps come from
the source rather than a two-handed pose solver. Grounding seats the feet
with a vertical correction only. B and C get a short transition from guard
into their authored combo entry; all source attack and recovery frames
then play before the blend back to guard. A sampled edge rotation turns the
blade around its handle without changing the wrist or the shaft's path.
Target alignment happens during preparation, not in the middle of the swing.
Hit, block and dodge checks sample the same pose that is rendered, including
the recoil from a shield or ward interception.
Misses keep the defender's square and are checked through the wind-up, carry
and return, not just at impact. Heavy wind-up preparation does not translate
the attacker; a matched dodge does not pull the attacker backwards. A
confirmed shield or ward stop is the exception to the through-cut: the
weapon recoils at contact. The greatsword's lead hand stays close to the
crossguard, with room for broader knuckles. The ordinary one-handed attack
pools and all weapon requirements and damage remain unchanged. A genuine
two-handed heavy animation is still pending.

Single-target archery, throws and ranged spell attacks carry the same kept-roll
result through the presentation. Ordinary target previews turn the
caster or attacker without saving a new facing. During queued attack rolls,
the preview faces only the first target in the pending queue. After the
rolls settle, that heading carries straight into playback rather than
returning to the previous guard. Later targets are faced during the
attacks. The bow is lowered in guard and follows the rendered actor
rather than its saved direction. Its handle is seated in the left hand
using the authored archery grasp. Thrown gear uses its own projectile: handaxes and hammers tumble
forward, while javelins and other shaft weapons fly point-first. A handaxe
stops briefly at its cutting edge on contact and continues past the target
on a clean miss. Checked Dexterity misses can produce an in-place sway;
a natural 1 remains a whiff. Ranged spell bolts begin at the casting hand and
use the color of a known damage type, with a neutral color when no single
type is known.
Touch spells measure contact with the left hand that extends in `Cast_Simple`.
The caster takes short, planted steps into touch range and back to its
saved square instead of sliding the standing pose. This does not spend
movement. Ranged casts keep their separate release and recovery.
Existing touch attack receipts still replay with their original target and
outcome. Standalone hit playback waits for the defender's recoil to blend
out before the next queued visual plans its contact. Saving throws and
multi-target or multi-projectile sequences retain their authored cast visuals
without inventing a paired attack outcome. The one-handed melee guard
keeps the original `Sword_Idle` breathing motion and plants both feet;
the authored feet no longer slide under the stationary hips.
All 68 cataloged UAL-03 combat sources have runtime test routes. The separate
Combat practice and Combat poses menus expose draw/stow, aim changes,
sustained-fire drills, source combos and dashes, bounded cast holds, additional
reactions and collapses. These one-shot in-place previews do not activate
movement, death, extra attacks or damage. Participant previews use the same
grounded-action authorization and shared playback as the existing emotes.

Use the regular attack and target picker during a tracked turn. The queue
lists its attack rolls in order, even after an earlier batch has played
that turn. Each entry shows the attack and target, the modified total,
and the outcome. Hover over the total or give it keyboard focus to see
the dice and modifiers. Each roll settles any Shield/Pass decision. **Finish & Play
Attacks** gives focus to the board, shows when it is checking the sequence,
and plays the resolved attacks with the popout still open. It doesn't
spend unused attacks or end the turn. **End Turn** also releases resolved
attacks; it cannot pass an unresolved defense on behalf of the defender.

#### Queued strike choreography and source inventory

The renderer checks melee bursts before playback. One strike keeps its
standalone cycle. On a single target, the existing two- and three-strike
blade bursts and up-to-five-strike unarmed strings are unchanged. A queue
with one target change gets a checked window of up to five beats across
that change. Longer queues still play in order outside that window.
These are limits on choreography, not attack or Flurry budgets.

| Source motion reviewed | Use for a resolved queue |
| ---------------------- | ------------------------ |
| UAL2 `Sword_Regular_Combo` (90 source frames) | The checked opening pair for one-handed sword, axe and war-pick hits, only where the actual edge or pick point reaches. Do not copy the extra strikes from the source. |
| UAL2 `Sword_Light_Combo` (102 frames); Light A/B/C and recoveries | Checked sword, axe, dagger and handaxe bursts use the authored opening cuts where the shorter reach and edge still fit, with impact markers near frames 7.5, 19.2 and 40. Stop before any unrolled cut. Light A/B/C supply single strikes and checked fallbacks. |
| UAL2 `Sword_Heavy_Combo` (130 frames); Heavy A/B/C and recoveries, Heavy D | Checked two- and three-cut heavy bursts use the authored opening cuts, with impact markers near frames 14.5, 34 and 54. Keep the one-handed source pose and leave time for each defender response. Heavy A/B/C remain available for singles and checked fallbacks; D and the full four-strike source stay in practice. |
| UAL1 `Sword_Attack` / `Sword_Attack_Standing`, UAL2 Regular A/B/C | Checked standalone cuts supply regular sword, axe and short-blade links where the actual grip and striking surface fit. |
| UAL2 `Melee_Combo` (68 frames); UAL2 `Melee_Hook` / `_Rec`; UAL1 `Kick` (33 frames) | An empty-handed string uses the source right knee, low right cross and left uppercut around frames 17, 34 and 44, then links checked hooks or kicks for the remaining rolls. A short planted gather after a kick leaves room for the next dodge. Hands carrying equipment and explicit repeat kicks keep the existing checked links. Standalone jab/cross receipts remain readable. |
| UAL1 `Hit_Chest`, `Hit_Head`, `Hit_Stomach`, `Hit_Shoulder_L/R`; UAL2 shield/parry and existing stationary evasion | Linked hits select recoil by measured contact region. Blade hits absorb contact through the hips, shoulders and head without moving either foot; the recoil starts after impact. Wide misses keep their checked planted sway when the participants can move. Shield or ward interceptions still stop the burst. |
| UAL2 bow notch/shoot/aim and `OverhandThrow`; UAL1 simple/double casting | Keep individual wind-up, release, travel and recovery. No melee links. |

##### One target change

Let `A` be the first target and `B` the next. The supported shapes are
`AB`; `ABB`, `AAB`; `ABBB`, `AABB`, `AAAB`; and `ABBBB`, `AABBB`,
`AAABB`, `AAAAB`. The handoff is independent of which side each target
is on. Longer queues keep all their strikes and reserve a window of up
to five around the switch. A third target or a switch back starts a
fresh window rather than requiring dedicated choreography.

| Fighting style | Candidate motion recipe |
| --- | --- |
| Light sword, regular sword, sword and shield | In the light sword `AAB`, play two distinct authored cuts on A and use the third cut's measured hip rotation to turn into B. In `ABB`, start with the second cut on A and use the same second-to-third turning motion. A late entry and short follow-through on B link into the first cut without a second turn or a return to guard. `AABB` can bridge into the compact second cut. Clean regular pairs can use the regular opening; compatible standalone cuts can also be joined. |
| Battleaxe and war pick | Check light and regular openings against the axe edge or pick point, not the sword reach or handle. Try a compact standalone blade cut if those joins cannot clear. |
| Dagger and handaxe | Check light opening slices and short blade cycles with the actual shorter reach. A ready step that fits a longsword may need to be replaced or split. |
| Greatsword, greataxe, heavy battleaxe use | Use checked heavy cuts 1-3. The compact second cut can link a wide `ABB` miss without replaying the long turn from the opening. Heavy A/B/C remain alternatives. Keep the authored one-handed grip and measure the blade arc. The fourth authored cut is still preview-only. |
| Empty hands and Flurry | Use the measured knee, cross and uppercut opening where eligible, followed by hooks or kicks. On a wide turn, step around the pivot in two stages rather than switching both feet across the center. Otherwise join the committed standalone motions. |
| Armed kicks | Use the checked kick links and keep the occupied hands in their grip. Do not substitute the empty-handed opening. |

For example, `AABBB` can continue the cut order across the switch, or
gather after two on A and use the three-cut opening on B. `AAABB` can
carry the third cut into a pivot and a checked two-cut finish. `AAAAB`
can join a fourth strike on A without inserting an extra hit from a
source clip. The renderer samples the real reach, actual striking
surface, planted turn, other target's body, and each recorded defender
response. Across melee styles, the fitted turn accounts for the rotation
already in the opening pose and strike instead of adding a second spin.
The direction depends on the targets and motion, not one clockwise or
counterclockwise rule. A compact entry lets the pivot supply the wind-up.
The renderer checks the hip, chest and cutting-edge paths through contact
and steps the feet around a wide turn in the body's direction. Swords
can pivot around one forefoot; other styles can step through the turn.
Clearance checks and playback use the same fitted blend. If a cut winds
back against the turn, the planner can try another cut before breaking
the link.
If the full recipe cannot fit, the planner prefers the fewest breaks
among the checked options and preserves the switch when two options
need the same number of breaks. Credited shield and ward blocks remain
interruptions; no failed link changes the roll, resources, HP or saved
square and facing. A switched sequence returns to its square but keeps
the last target's visible heading. A move, an explicit rotation, or a
fresh view clears that visual heading without changing saved orientation.
Bows, throws, and casts keep individual releases.

The real-rig matrix passed all 120 cases: ten patterns for each of the
twelve style setups above, with side and opposite turns and selected
hit/miss mixtures. It does not cover every possible placement or result
sequence. Six read-only browser replays ran without a guard reset,
including Light Sword `AAAAB`, Greatsword `AAABB`, and Battleaxe and
Unarmed `AABBB`. The short gather kept the Greatsword and Battleaxe
replays linked through the turn.

Read-only replays of the follow-up review kept Light Sword `AAB`, `AABB`,
`ABBB` and `AAAAB`, Greatsword `ABB` and `AAB`, and Unarmed `AABB` and
`ABBBB` linked without an idle reset. The updated 120-case rig matrix
also passed, including measured pivot angles and unarmed foot spacing.
The first strike in the previously
slow Light Sword `AABB` and `ABBB` and Greatsword `ABB` replays started in
about one second of local fit preparation. Layouts that need additional
clearance attempts can still take longer.

Open **Combat Lab - Multiple Targets** on the reusable local host (port
55172) for target-switch testing. Start a turn on a tester, select its
weapon or unarmed strike once, and queue A, A, then B before choosing
**Finish & Play Attacks**. Try `AABBB`, `AAABB`, and `AAAAB` next.
If a tester has three attacks, use Action Surge before selecting strikes
to make a five-strike review possible without changing the saved tester.
The unarmed tester already has five. A is AC 0 and B is AC 20; Light Sword
also has a shield target. Bow and Thrown Handaxe share the distant
targets. The Spellcaster can choose between two adjacent Shocking Grasp
targets or use Fire Bolt at range; cast once per action, as usual.

For a five-strike review, the **Unarmed Tester** in **Punches, Kicks and
Shove** has a lab-only five-attack override. Target **Punching Dummy -
AC 0** to review confirmed hits; a natural 1 still misses. Earned attacks
and Flurry limits are unchanged in ordinary campaigns. Unfitted melee
props such as maces and polearms still use their existing generic
visuals rather than pretending to have a checked striking surface.

The authored unarmed opening now keeps the hip travel between impacts.
The lead foot steps and plants during the knee drive; the attacker
recoils out of the knee and shifts weight through the cross and uppercut.
The measured impact positions and final return to the saved square stay
fixed. The renderer checks this additional view-only path against the
room and nearby creatures before playing it, and uses the planted
in-place version if the extra travel does not fit.

Linked unarmed hits read differently from dodges. The knee and low
cross buckle the defender down into the hit instead of swaying away;
the uppercut snaps the head back, the hook twists the shoulders, and
the kick drives a short planted recoil. The defender holds its pose
through contact; then free hands drop and open to the sides rather than
bracing into the blow. Playback presents this recoil within the first
1/30 second of animation after contact, even when a frame would skip
past it. Feet and the saved square stay fixed. Misses still use their
checked dodge or block.

Native lab playback checked two- and three-hit light sword and greatsword
bursts, a shield interruption, a greatsword dodge followed by a hit, and a
greatsword hit followed by a dodge that required a reset. The unarmed
tester completed a replay of five saved hits against the AC 0 dummy and
a separate five-beat run with alternating hits and misses. The hit
recoils followed contact; the dodges began before it, and the final
dodge played without a guard reset.
The existing kick-to-kick link remains available. In the authored clips,
the Greatsword Tester's three misses played as hop, sway, hop, about
0.65-0.67 seconds apart. The Light Sword tester's wide miss still showed
a planted sway. Light blade approach and recovery use the planted-foot
step without replacing the authored upper-body swing. Confirmed body hits
can still clip through a shield that did not stop the attack; finding a
visual opening around that guard remains separate from attack resolution.

With a popped-out sheet, using an attack opens the normal target picker
in a separate window that follows the sheet's live appearance settings.
For repeated uses of the same Attack-action or Flurry strike, click
in-range targets in the order you want to attack them. Repeated clicks
add separate strikes, up to the remaining budget for the selected mode.
Roll all or only the selected subset. Each strike still uses the normal
single-target roll and validation; if a defender needs to React or Pass,
roll the remaining selections from the same window afterward.
**Finish & Play Attacks** only plays resolved rolls.
After playback, that window shows damage for
confirmed hits instead of putting roll buttons in the sheet log. It
suggests known effects such as Sneak Attack, applicable smites with
available slots, and active marks; players can add other named damage
rolls. Confirm eligibility and spend additional resources manually, and
apply HP changes manually. Free-play and off-turn reactions keep their
existing flow.

The [reusable review host](http://127.0.0.1:55172/) offers **Blades and Shields**,
**Punches, Kicks and Shove**, **Bow, Throws and Spells**, and
**Touch Spells and Reactions** in the campaign picker. Use the character sheet
actions to test real committed rolls, or the radial practice menus to preview
individual clips.

Use known AC contributions and the attack's margin below effective AC to choose
a plausible cause of a miss, then apply contextual fallback when the breakdown
is unavailable or the corresponding motion is unsuitable. This attribution is
presentation, not an additional combat rule or a new defensive roll.

For example, against AC 18 comprising AC 16 plus a usable shield's +2, an
ordinary attack totaling 17 can be shown as stopped by that shield. Dexterity-
based avoidance favors an appropriate dodge; armor can take a glancing strike;
a known magical defence may visibly deflect the attack where supported.
Equipping a shield does not require every miss to become a shield block.
Statblock/custom AC without a reliable breakdown must not acquire invented
Dexterity, shield or magical contributions.

Ordinary dodges/blocks simply explain the already resolved total-AC result.
They add no further AC, do not double-count the shield, consume no Reaction or
movement, and do not activate the Dodge action. Actual defensive abilities keep
their normal costs and effects. Respect facing, usable equipment, available
space and physical conditions: an unconscious actor cannot perform an active
dodge or shield raise merely because its AC caused a miss.

#### Paired timing, trimming and contact

The defender response must match the selected strike, not be independently
random. Author reviewed attack/defence compatibility and trim metadata:
attack arc/handedness, wind-up and strike/contact markers, defence start/end
trims, maximum-clearance or shield-contact time, and recovery. An upward slash,
for example, needs avoidance that actually clears its swept blade path rather
than a generic duck into the attack.

Align those markers on one shared timeline; starting two full-length clips at
the same instant is not sufficient. Check body, blade and shield trajectories
through the strike window on the actual rigs and relative orientations/sizes,
not only at one screenshot or from animation names. Preserve full source files
and their cataloged durations; record approved derivative trims separately.
Do not force a poor pairing into alignment by arbitrary clip speed changes.

Small, clearance-checked visual turns, lunges, leans and side-steps are approved
for alignment, followed by recovery to the canonical placement. They do not
change gameplay positions, reach, occupancy, facing rules, movement costs or
saved state. Combat may reuse the catalog's dodge/traversal source clips in
this visual-only role without duplicating assets or granting a physical Dodge,
roll or traversal ability; primary catalog ownership/counts stay unchanged.

Keep the correct committed outcome if a compatible presentation is unavailable,
report the visual limitation explicitly, and never substitute misleading contact.
Respect cancellation, retries, equipment changes and participant visibility.
Publish the authority's finalized pair/variant and timing, not private AC
breakdowns or inventories. Manual previews remain visual demonstrations, not
real attacks with fabricated target results.

### UAL-04: movement and traversal mappings

Review eight-direction walk/jog/crouch/crawl sets, sprint entry/exit, turns,
swimming, climbing entry/hold/directions/exit, jumps, step-ups, vaults, slides,
dodges and rolls. Start with missing directional, crouch/crawl and mantle
transitions; do not replace all existing working locomotion as one migration.

Feed existing route state and speed into animation selection. Verify body
heading versus travel direction, stride scaling, feet/grips, clearance,
contact-time markers, interruptions, safe holds and redirected routes.
Swimming clips do not introduce swimming rules or traversable water.
Vault/jump/climb/roll playback requires an approved route and correct costs,
not movement inferred from the source clip.

Implementation remains within the existing
[Mannequin Movement Polish backlog](../../TODO.md#mannequin-movement-polish),
including its explicit opt-in continuous-movement migration and deferred tasks.
New clips alone do not enable deferred features or fix reported movement bugs.

### UAL-05: furniture, interactions and inhabited scenes

Extend current seated idles/talking/nodding, ground sitting and authored lying
entry/exit without bypassing existing support, occupancy or saved furniture
poses. Reuse the existing furniture cold-start profiling task; do not duplicate
it as an unrelated performance project.

Use counter exchange, chest opening, pickup, carrying, pushing, drinking/eating,
bandaging, fixing, mining, chopping, farming and fishing motions for explicit
interactions and opt-in NPC presentation loops. Fit held props, hand contacts,
counter heights and workstations before enabling an interaction. Chest/door
mechanisms and inventory/healing/harvest outcomes remain owned by their current
systems; an actor gesture is not an implemented economic or crafting mechanic.

Start with manual/DM-triggered actions and bounded local idle loops, not a new
autonomous NPC simulation. Persist only approved logical pose/profile data when
needed, never mixer objects or animation frames; reopening does not replay an
unfinished interaction.

### UAL-06: appropriate profiles and optional content

Add a zombie presentation profile for the existing undead appearance, including
directional walk/run, idle, spawn, scratch and bite. Preserve its legacy `monk`
appearance ID and keep appearance independent of character class and abilities.

The 27 advanced clips include wall runs, flips, double/ninja jumps, aerial combat,
airborne hit chains and transformation. Make them inspectable; shared-board use
requires explicit capability/rules support. No free flight, extra jump distance,
teleport, damage or transformation results are implied.

The eight modern clips cover pistols, driving and phone use. Recommend a
separate opt-in setting/profile rather than new default fantasy menu entries.
Keep existing saved/generic ranged behavior until its replacement is reviewed.
These are recommendations for implementation, not newly approved defaults.

### UAL-07: verify shared playback, cost and completeness

Each delivered batch must demonstrate actual bone motion and finite tracks,
preserved duration, supported endpoints and transitions, correct held props,
cleanup and visible handling of load/retarget failures. Cover cold and warm
loads, short moves, mid-action cancellation, removal while loading, tactical
view substitution and repeated map switches.

For paired combat, verify total AC rather than base AC, equality at the hit
threshold, natural critical/miss exceptions, a shield contribution counted once,
reaction-driven outcome changes before playback, and unknown AC-component
fallbacks. Exercise weapon-compatible variation without immediate repeats when
alternatives exist, one consistent selection across clients/retries, and separate
results for repeated attacks/projectiles. Validate reviewed trim boundaries and
actual strike-window clearance/contact for hits, dodges and blocks, including
targets unable to make an active defence. Prove these visuals spend no extra
Reaction/movement, alter no AC or HP, and preserve canonical placements.

Verify DM/player clients, visible cross-map projections, ownership/visibility
filtering and reconnect. Publish validated action/profile IDs, not private
equipment or raw source paths. Do not replay old attacks or unfinished routes
after a reload, and never turn a valid committed gameplay result into a failed
transaction solely because its cosmetic clip was unavailable.

Use the existing performance monitor to record cold/warm transfer bytes,
first-use retarget/preparation stalls, frame times and retained resources with
matching one-actor and crowded-board scenes. Compare against the current
baseline before accepting a new default; source ingestion is not a performance
approval and no arbitrary FPS promise is made here.

Update the inventory as clips become packaged, manually available, connected to
real gameplay, visually accepted or explicitly deferred. Acceptance accounts
for all 252 motions plus two excluded references, includes all applicable
registered appearances, and distinguishes automated checks from user visual
approval. Run proportionate existing checks per batch rather than a full
unrelated suite for every catalog addition.
