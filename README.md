# TavernTable

A local, browser-based tabletop scene editor built with JavaScript and Three.js.
The current app includes terrain and biome tools, 3D placeables, mannequin tokens,
animated navigation, and dice rolling.

## Getting started

Open this project directory in VS Code: the directory containing this file and
[package.json](./package.json), not the surrounding workspace directory.

Requirements:

- Node.js 24.15 or newer in the Node 24 line, with npm 11.4.2 or newer in the
  npm 11 line (the local host uses built-in SQLite).
- A modern browser with WebGL 2.
- Internet access for the pinned Three.js modules and the large d20's cannon-es
  physics module loaded from jsDelivr.

Verified development environment: Windows, Node.js 24.15.0 and npm 11.4.2.
The project-local `.nvmrc`, `packageManager`, and `engines` fields define those
runtime expectations.
Node 24 may print an experimental-feature notice for its SQLite module.
The [native archive toolchain](./tools/vendor/README.md) uses the patched tar
implementation and a source-migrated build tool; security audits remain enforced.

Run these commands from the project directory:

```powershell
npm ci
npm start
```

Open <http://localhost:3000>. Stop the server with `Ctrl+C`.
If port 3000 is occupied, use `npm run serve:alt1` and open
<http://localhost:3001>.

Run the focused real-browser smoke test with `npm run test:browser`. It starts
an isolated loopback host, uses the installed Chrome channel, and leaves the
normal campaign data untouched.

Development commands open the DM workspace automatically, without creating or
requesting a host access key. Player invitation links still open player sessions.
Session cookies, CSRF checks and player permissions remain enforced.
For an ad-hoc development port, use
`node tools/local-host.js --dev --port 3005`.
Keyless development accepts only direct loopback access and cannot be combined
with a public origin or `NODE_ENV=production`. Hosted Firebase sign-in is unchanged.

Standalone/shared hosts started without `--dev` retain host-key sign-in.
Their terminal prints the private `host-access-key` file's location; on Windows
the default is `%LOCALAPPDATA%\TavernTable\host-access-key`.
Do not send this key to players; they use their invitation links instead.

There is no application build step. The Node host serves the application and
acknowledges campaign saves only after committing them to disk. Open the app
through this host rather than a static file server or an HTML file directly.
It binds to loopback only. Authenticated player sessions use the shared game
client; world actions require versioned host gameplay capabilities.
No internet endpoint or firewall rule is created automatically.

After changing code, hard-refresh the browser (`Ctrl+Shift+R`) and reopen the
saved campaign. Do not regenerate or remodel an existing board just to refresh
the client. There is no hot reload, and an open tab can retain old JavaScript
modules and cached models.
Restart the local host after changing server code or bundled resource manifests.

## Current state

- Rendering uses Three.js. The former PIXI renderer has been removed.
- The orbiting 3D view uses natural perspective. Tactical top-down stays
  orthographic, with parallel edges and no distance-based foreshortening.
- OBJ/FBX model loading and instanced placeables are wired into the 3D scene.
- Existing Pure Poly scenery and supported asset records remain readable;
  new biome generation uses Hearthfold scenery without a source selector. Local
  development key setup and cloud delivery are described in
  [ASSET-INGESTION.md](./docs/ASSET-INGESTION.md#protected-model-delivery).
- A **Hearthfold preview** is available for all selectable biomes when the
  Hearthfold protected key is configured. Current cave and Dungeon generation
  uses Automatic or Manual planned rooms; settlement and castle room layouts
  are Manual-only until native automatic buildings are ready. Planned
  constructed-room walls render for both host and player. Some roofs,
  fortifications and structural details remain procedural. Existing maps retain
  their saved scenery.
- Separate native-building pilots include a two-storey townhouse with a usable
  staircase and an open-sided blacksmith with two entrances. They are not yet
  part of selectable settlement generation. The smithy's authored workstations
  are fixed, static fixtures; the townhouse retains opaque windows and the
  existing functional procedural door.
- Automatic biome flora uses concrete model-backed plants, not virtual family
  menu entries. Instance-group creation is shared per model and invalidated
  when a map is cleared or regenerated.
- Token navigation is animation-based and currently click-only. Cliff traversal
  retains aligned climbing/recovery and contact-timed landings. Rolls require
  enough flat landing space and room within the approved route. Remaining movement follow-ups are in
  [TODO.md](./TODO.md).
  Furnished-floor walking chooses shorter clearance-aware routes, removes
  unnecessary bends and eases through the remaining turns with matching sprite
  facing/cadence. Safety checkpoints stay within one five-foot grid step. Short clearance
  adjustments are measured proportionally and the whole journey's movement cost
  is rounded up to five feet, without rounding each helper waypoint separately.
  Ordinary grid and stair steps keep their existing costs. When a curve cannot
  fit, the sprite pivots in place before following the tight straight route.
  Stairs, climbing and falling keep
  their existing traversal.
- **Continuous physical movement (walking/flight preview)**: shared
  [physical path costing](./src/entities/creatures/physicalMovementPath.js) measures
  approved line/cubic paths in feet, retains fractional rule costs and limits
  travel to safe affordable endpoints. Remaining allowance within the existing
  numerical budget tolerance is exhausted, not a new microscopic move; saved
  spent distance is not rounded. Cubic heading timing uses analytic tangents
  so tiny approved paths cannot amplify roundoff into prolonged animation waits.
  Physical surface planning reuses actual
  support, obstacle clearance and the shared natural walking curves. A stair
  transition can be endpoint-only while a supported tread or validated grip can
  permit an intermediate stop. New campaigns start in **Physical walking and
  flight (preview)**. To change the saved campaign setting, use
  **DM menu > Movement measurement** while out of combat and with movement
  settled. Existing campaigns keep their current rules. On an older
  single-board save, explicitly selecting Physical preserves the board and
  saves it in the connected-map format without adding another area.
  DM movement and host-approved player routes use the same physical plan, and
  received curve trajectories are replayed rather than fitted again. Selection
  displays an unfilled reachable-area perimeter using actual routed distance,
  including obstacle circumvention, rather than whole-cell bounds or a traversal
  line. A render worker builds complete perimeters without blocking animation.
  The last complete outline remains visible until its replacement is ready;
  unfinished fragments are never drawn. It recentres/shrinks while movement consumes
  fractional movement, disappearing when the allowance reaches zero. Free Play
  retains its existing allowance refresh after a completed journey. Perimeters
  between unstoppable tread checkpoints preview the next supported stop, reserving
  the unfinished step's cost rather than freezing at an unsupported animated pose.
  Complete indoor contours update during playback; startup frames are coalesced
  and impossible body-clearance retries are pruned without reducing contour precision.
  Perimeters never grant movement; environments without workers use the same frame-sliced
  calculation. The worker's geometry dependencies are renderer-free and require
  no page import map. An isolated Chrome regression checks worker startup and
  shrinking/nonempty-to-zero perimeter results, including an actual rendered
  indoor change before movement finishes.
  Physical movement excludes each other creature's own footprint at its actual
  fractional position: a Medium blocker excludes 5 by 5 feet, extending 2.5 feet
  from its centre, without extra moving-creature tactical padding. Physical
  body/scenery clearance stays separate. The controller, host and worker use
  the same swept-space queries.
  Existing overlapping placements are not relocated: short separating moves are
  allowed, but moving deeper into or through another creature is not.
  Flight uses precise destinations and fractional 3D routed distance, with
  affordable mid-air stops instead of grid-centre snapping or five-foot diagonal
  pricing. Its current-altitude horizontal reach is circular in clear air and
  follows actual obstacle circumvention. The thin guide remains projected onto
  physical support below, without changing flight speed or elevation controls.
  Live checkpoints retain movement-ledger progress without treating it as an
  action-resource or turn change.
  Starting or ending combat saves the new turn context before announcing the next
  shared movement route. An immediately clicked destination waits in the normal
  movement queue while that save finishes.
  Existing owner-side wall climbing uses fractional routed costs in this profile:
  exact supported approaches, paid partial grips, saved manual continuation and
  redirects retain the original allowance. Mantles reserve the complete supported
  landing before starting. Legacy grid climbing retains its rounded costs.
  Native cellar-ladder connections also measure their remaining route, including
  fractional supported approaches and the existing climbing multiplier. Affordable
  partial climbs save a real rail-backed grip, not a fictional wall attachment;
  select the ladder's **Climb up** or **Climb down** control to continue, including
  after reopening or starting another turn. Approaches walk around the opening
  to the supported rim on the actual ladder side; proximity to another side of
  the hole is not permission to cross it. Dismounting uses that same ladder-side
  floor, including in saves with an old opposite-side exit marker. The landing
  must support the creature's full physical footprint and clearance. Unsupported upper
  entry/exit portions use mounting/dismounting animation and climbing costs, not
  walking over empty space; they cannot become partial stops. The climbing visual
  keeps a supporting hand at the ladder face while climbing. Ascent changes to
  the upper-floor view at the top of the shaft, before stepping out; recovery
  plants a supported foot on that floor instead of pulling the creature back
  over the opening. Ladder action labels round distances to the nearest whole
  foot for display only; routed costs and saved spending remain fractional.
  A partial descending hold belongs
  to the lower room, so the focused view and continuation controls follow it.
  Owner and host-approved player traversal share the
  same attachment and spending checks. Finish a ladder hold before switching back
  to grid measurement. Grid ladder pricing is unchanged.
  Other authored/generated ladder fixtures, broader geometry/body-size
  coverage and new generic player wall-climbing commands remain separate work.
  Rope passages deliberately use instant, door-like transfers in both measurement
  profiles while a dedicated rope-climbing animation is unavailable. Rope movement
  costs must be calculated and adjusted manually: using the rope does not deduct
  movement or restore previously spent movement. The confirmation says **manual
  cost**, not zero-foot/free travel. Normal approach, landing and occupancy checks
  still apply to owner and host-approved player use.
  Click the visible rope itself or the ground at its base; from the upper floor,
  click its shaft opening. These targets do not require top-down access markers
  and remain usable with no movement remaining. Walls and creatures still occlude
  interaction.
  Door approaches use the actual supported doorstep height, and ground approaches
  to wall climbs retain the selected
  Walk/Run pace. Atomic fall/catch saves publish and acknowledge their landing
  poses before the next live movement chunk. A nearby building entrance still
  approaches a required physical doorstep before offering the crossing.
  Full tread guides, remaining traversal rules, other partial ladder
  attachments and the strict indoor-outline timing acceptance remain in
  [TODO.md](./TODO.md); explicit furniture/connection traversal and squeezing
  remain separate migration work.
- **Characters** lists campaign-owned cards in collapsible **Player Characters**
  and **NPCs** sections, with Friendly/Neutral/Hostile NPC disclosures. Groups
  start expanded and keep their open/closed state during roster refreshes and
  filtering. **Create Character** opens the DM-only in-app creation dialog;
  creation options are no longer inline.
  Cards initially show only names. Select a name to reveal sheet, focus,
  assignment and placement controls; collapsed cards remain draggable.
  **Remove from map** keeps the character and its sheet. If the token is the
  only record of the creature type, the DM roster saves it before removal.
  If that save fails, the token stays on the map.
  Create a character with a name, a sprite from the **Creature type** dropdown,
  and a PC/NPC type. Mannequin is selected by default. Browse **Heroes,
  Townsfolk, Enemies, Bosses, or Creatures**, or type part of a name or
  category. Use the arrow keys and **Enter** to choose, or **Escape** to
  cancel the search. For example, `knight` finds both Knight and Knight
  (Hearthfold). A category is a browsing aid, not a class or allegiance.
  With both protected art packs available there are **91 appearances**:
  the six built-ins, six Quaternius models and all 79 Hearthfold designs.
  Only available packs are listed; browsing does not load their models.
  NPCs are grouped as Friendly, Neutral or Hostile. The appearance is saved
  before placement and survives reopening and JSON backups.
  The picker shows public appearance names, including **Zombie**, rather than
  exposing legacy internal IDs.

  Humanoids keep empty wrists aligned with the forearm and fingers gently
  curled at rest and at a walk. Running uses a loose fist. This is shared
  across appearances and does not replace gestures, climbing poses or the
  grip of a hand holding equipment.

  **Hearthfold appearances** are available in ordinary authorized local and cloud
  campaigns, without enabling a review host. The 79 designs include 15 creatures,
  30 enemies, 10 bosses, 14 townsfolk and 10 heroes. The local sample campaign
  **Hearthfold all 79 review** puts the entire roster on one saved map:
  bosses at the back, enemies in the middle, creatures on the left,
  townsfolk on the right, and heroes in front. The smaller boards remain available.
  The original review board includes farm animals,
  wild creatures, three undead models, the mimic, slime and bosses. **Zombie
  (Hearthfold)** is separate from the existing Zombie. Click a creature, then
  a free square to move. The giant rat scurries, and the mimic and slime hop.
  The Giant Snake slithers at both paces: choose **Run** under **Pace** on
  its character sheet to slither 70% faster. Right-click for species-specific
  gestures where supplied,
  such as Wag tail, Peck, Graze or Threat display. Models without expressive
  clips have no **Emotes** menu. The sample
  bat and dragon sheets have flight speed: use **Take flight**, click a free
  square to fly, and **Lower** to land. The dragon is the reviewed forward-flight
  edit. At rest the wolf takes one gentle breath every three seconds. The
  dog also breathes slowly, and both keep their tongues inside the lower lip.
  Their walking, running and gestures retain their authored motion. The 62
  Hearthfold characters with hands can carry equipped weapons; the 17 without
  hands do not display them. Appearance does not grant sheet abilities or
  additional combat animations.
  Bandit, Cultist and Dark Knight have their own **Hearthfold enemy rig review**
  board with idle, walk and run. Use **Character Sheet → Pace → Run** to try
  the faster gait. **Lich** and **Undead Knight** have a separate
  **Hearthfold boss rig review** board with the same controls. They retain
  their larger model sizes. **Hearthfold remaining boss review** contains
  Demon Lord, Forest Guardian, Giant, Goblin Warchief, Golem Titan and
  Vampire Lord. The Demon Lord and Vampire Lord sample sheets have a 60 ft
  fly speed: right-click for **Take flight**, click an empty square to fly
  forward, then **Lower** to land. Picking either appearance on another
  sheet does not grant flight. **Hearthfold encounter enemy review** contains the
  Goblin, Kobold, Skeleton, Necromancer and Ogre. All five can walk and run;
  the Kobold's tail follows its stride and the Ogre has a heavier gait.
  The **Hearthfold bestiary review**, **Hearthfold townsfolk review**, and
  **Hearthfold hero review** boards contain the final 19 enemies, 14 townsfolk,
  and 10 heroes. Gargoyle, Harpy and Imp can flap, fly forward, and land.
  The Ghost drifts above the floor at both paces and can also fly. Only their
  review sheets are granted flight; a hero appearance does not choose a class
  or add equipment.
  See [pilot setup and provenance](docs/ASSET-INGESTION.md#local-native-creature-pilot).
- The DM can assign PCs or NPCs to several players, at creation or afterward.
  Players see only assigned roster records. A DM-designated placement area
  allows them to drag an unplaced character onto a valid floor; the DM can also
  place or transfer an existing token. Ordinary placement retains its existing
  character record, HP, inventory and resources; NPC copying is a separate choice.
- Dragging an already placed NPC offers **Place copy**, **Move existing** and
  **Cancel**. Copies have independent sheets and retain current HP, resources,
  conditions, equipment and layouts. The first copy numbers the original as
  **1**; later copies use increasing numbers, including after reopening or
  deleting earlier copies. PCs remain unique and only the DM can move them this
  way; players cannot create copies.
- **Copy / Move / Cancel** always stays available. **Place copy** opens a second
  confirmation with **Don't warn me again for this creature/character**; that
  choice suppresses only the second warning for this NPC family in this browser.
  Character controls do not contain a copy-warning checkbox.
  Numbering, character data and placement save atomically; invalid or
  rejected copies do not leave extra sheets behind. A standalone character
  import starts a new copy family; complete campaign backups preserve numbering.
- NPC compendium entries populate supported stats, printed attacks/damage,
  action/bonus/reaction options, Multiattack sequences, use pools and declared
  spells after DM confirmation. Imported combat choices are visible in free play;
  start a turn to track action costs. Limited uses and spell slots are always tracked.
  Unavailable NPC choices stay visible but disabled, with targeting/availability
  explanations instead of disappearing when no legal target is nearby.
  Passive traits such as Amphibious appear as references in Non-combat.
  Attack, damaging spell/NPC, Multiattack, legendary and recharge options stay in Combat.
  Printed natural/statblock attacks are not Equipment; that tab uses owned items.
  The sheet shows only positive walking, flying, swimming, climbing and burrowing
  speeds. **Core > Movement** exposes all five editable base speeds, including
  zero-valued fields. Setting a mode to zero removes it from the overview.
  Swim/climb/burrow rates are
  references for manual adjudication, not new terrain traversal modes.
  Multiattack spends one action; choose its
  supported sequence and resolve the listed attack/damage rolls from history.
  Recharge checks are explicit d6 actions, not automatic rolls. Recharge uses
  also recover on a short/long rest; NPC uses per day recover on a long rest.
  Legendary actions share a pool that refreshes on the creature's own turn;
  confirm trigger/lair exceptions and adjust its maximum as the DM when needed.
  Legendary Resistance is grouped alongside those options but retains its own
  daily/rest counter; using it does not spend the legendary-action pool.
  Reapplying resets NPC uses and spent slots without duplicating spell cards;
  replacing a block removes only spells that the previous block granted.
  Equipment and custom abilities remain independent. Reapply older saved blocks
  once to populate their declared spellbook; derived attacks and counters do not
  require a save-time migration.
  Complete source statblocks are retained. Hits, saves, damage application,
  conditional effects and unparsed spell lists/sequences remain explicitly manual.
  Self-only spell restrictions are retained; other qualified spell variants
  explicitly require manual adjudication instead of silently gaining broader effects.
  Resource seed revision 3 retains structured NPC data and readable class
  progressions instead of exposing table columns as standalone features.
  Existing pinned catalogs receive the same reference-only display cleanup
  without changing their rules, owned content or version pins.
- Compendium entries are expandable name plates. Adding, equipping and source
  information appear inside the expanded entry; item/spell plates remain
  draggable. Lists scroll without shrinking names, and expanded plates grow to
  fit their content. The selected destination shows its saved character name once.
- **Map creation > Maps & Generation** contains Add map and generation controls.
  Room layouts offer Automatic and Manual. Automatic cave/Dungeon planning
  remains available; native automatic building layouts are explicitly unavailable
  until the Hearthfold building rollout is ready. The old Build panel and all
  terrain placeables controls are retired; saved scenery and shared generation
  remain supported. Grid Configuration and Terrain Tools sit below biome families
  in **Map creation**, including **Terrain Tools > View > Show underground**.
  Biome Families expands within the blade; it has no separate nested scrollbar.
- The main menu opens on **Characters**, with **Compendium**, **Map creation**
  and **Settings** completing the four-tab layout. Dice history lives in each
  character sheet; the old shared Dice Log tab is retired. The separate
  **Roll Dice** controls remain available. Campaigns preserve character-owned
  history, not the retired global roll archive.
- Menu buttons and text entries share consistent typography, padding, borders
  and corners. Selected, disabled and destructive controls retain distinct
  states; radial geometry and native toggles keep their functional shapes.
- **Settings > Appearance** offers **Preset**, independent
  **Light/Dark/Follow system**, and a live **Opacity** slider. Opacity runs from
  0-100% for every preset and Custom, changing panel backgrounds without fading
  text or controls. A manual value survives preset, material and mode changes;
  **Default** restores the current material's preset opacity.
  The presets are Monochrome, CRT Terminal,
  Aero, Windows 10, Windows 11, Pastel Desktop, Retro Desktop, Botanical Journal
  and Art Deco. They replace the old style set with different typography,
  section arrangements, window chrome, button shapes and materials, without
  moving menus or the map. Colorful presets combine contrasting hues across
  neutral surfaces and independently colored titles; Monochrome and Terminal
  intentionally retain their reference looks. Aero, Acrylic and Mica materials
  use a shared translucent backing, faint inset tints and backdrop blur.
  The map draws behind see-through menus without shifting the playable view,
  picking or elevation calibration. Opaque mode retains the original viewport.
  **Custom** is a separate disclosure. **Start from preset** copies the selected
  appearance; **Style** and **Colors** can then be sourced independently.
  Typography, button shape, borders, section layout, title bars and material
  each have their own selector. Light and dark colors are independent, with
  explicit background, surface, text, accent, title, secondary, tertiary and
  border roles, including paired foreground colors. All pickers preview live;
  custom colors are not automatically corrected for contrast. Choosing a preset
  turns Custom off without discarding its choices. Current appearance settings
  use schema version 3; early development schemas are no longer migrated.
  Saved manual opacity follows the account, including an exact 0%.
  Preset readability checks cover navigation, settings, the compendium, all six
  sheet views and gradient/translucent surfaces against black and white map
  extremes. Rendered-pixel tests verify that real sidebar and sheet content
  actually transmit the backdrop, rather than only checking CSS alpha.
  Native dropdown rows have
  opaque backgrounds and paired normal, selected and disabled colors.
  **Save** stores the choices on the account, **Revert** restores loaded choices,
  and **Reload** resolves another window's changes or an unconfirmed save. Cloud
  choices follow the signed-in UID across campaigns and devices; local choices
  follow the host identity or individual invitation, not browser storage.
  Character-sheet popouts follow live colors and feature changes. Monochrome is
  the provisional default for new accounts, pending visual review.
- Click directly on a creature's visible body, held gear, or overhead portrait
  to select it. Right-click the same surfaces to open its radial menu. An
  empty part of its tile, a selection ring, or a label does not select it.
  The wheel opens **Character Sheet**, **Emotes**, or **Statuses**. Flight
  controls appear only for a creature that can fly or is already airborne.
- Dice can use one of seven player-selected CC BY dice colors. A single d4,
  d6, d8, d10, d12 or d20 uses rigid-body physics and reads its actual resting
  face. The separate **DM Gold d20** button retains the original large gold die
  for special DM rolls. Percentile d100 remains digital for now.
- **Settings > Dice** contains **3D dice for my rolls**. Turning it off uses
  digital results for that participant's rolls; it does not hide other
  participants' physical dice. The DM's **Campaign dice** selector offers
  **Player choice**, **Force 3D on for everyone**, and **Force 3D off for everyone**.
  Overrides preserve personal choices. Mode is captured when a roll starts;
  changing it does not replace an in-flight or unreadable physical result.
- **Roll Dice** and the right-side **Menu** each collapse with their header button.
  Only small tabs remain; click them to reopen. Collapse both for a full-width map.
  These choices are remembered in this browser, and opening a Compendium entry
  automatically reopens the sidebar.
- Campaign identity, save/retry status, **Campaigns**, **Players & sharing**,
  **Sign out**, and **JSON backups** are under **Settings > Campaign & session**.
  Only the compact **DM menu** remains over the map, without
  passage lists or map-creation forms.
  **DM menu > DM view** clears character/NPC focus and selection for free
  navigation, without moving creatures or changing players' views.
- The terrain-engine migration is **partially implemented**.
  [TerrainEngine](./src/terrain/TerrainEngine.js) exists, but the live
  [TerrainCoordinator](./src/coordinators/TerrainCoordinator.js) still owns a
  separate height store. Do not treat the accepted
  [terrain design](./docs/adr/ADR-0001-terrain-engine-event-seam.md) as completed.
- Campaign autosave restores the DM's committed scene and characters from the
  local host. The interactive player client reuses the native renderer and
  receives an authorized public projection, never a private scene restore.
  Combined-host/external-Chrome multiplayer acceptance and desktop packaging
  remain separate verification milestones.

## Interactive player contract

Player invitations preserve their private fragment while opening the normal
game entry. The authenticated session determines the role; URL flags do not.
The client requires `publicScene.version === 1` and requests
`playerState({ presentationVersion: 1, ... })`. Missing or invalid public
geometry, models or capabilities fail visibly instead of falling back to the
old marker viewer, fake NPC records or client-local gameplay.

- Native terrain, materials, saved flora placements, models and tactical
  portraits are hydrated separately from host-filtered actor poses.
  `assetKey` caches authorized location assets, not actor movement or budgets.
- Commands use the flat versioned `tokenId`/`view` envelope with acknowledged
  scene/character revisions and a fresh command ID. Only intent is sent.
  Accepted results include `applied`, a minimal receipt and fresh authorized
  state. Uncertain submissions retain the same ID for retry; duplicates never
  replay movement or dice.
- Completed approved movement is presentation-only. A newer revision cancels
  obsolete visual replay; this is not host in-flight retarget or cancellation.
  Actor/model identity and independent cameras survive ordinary refreshes.
  DM and player moves publish their actual map-local waypoints for authorized
  receiving clients to animate. Foreign movement never includes private budgets.
  Busy-only animation notifications do not create another canonical save.
- When 3D is enabled, the host simulates player-selected d4/d6/d8/d10/d12/d20 rolls and records the
  actual trajectories and face results. The player client replays the selected
  color while verifying the host geometry key. The existing gold model remains
  the DM-only special d20 and is not the player-command die. No client face,
  forced orientation or substitute result is submitted. Cocked results require
  an explicit new user roll. When 3D is disabled, the host generates the digital
  result; players still submit only an intent and their personal preference.
  Actual approved physical rolls reach authorized peers and the DM, even viewers
  whose own-roll preference is off. DM-origin physical rolls are shared too.
- The DM starts/advances turns; players may end only their advertised active
  turn. Open player combat sheets update turn status and action availability
  when the host changes turns. Existing trusted self HP, speed and resource
  edits remain available through assigned-record commits. These allowances are
  not anti-cheat.
  **Draw weapon** and **Stow weapon** on a placed character's sheet do not
  spend an action. They are available in free play and on that creature's
  turn. Draw a mounted weapon (including a bow) before using that item's
  attacks, including opportunity attacks. With more than one weapon equipped,
  **Draw weapon** asks which to draw; cancelling leaves both stowed.
  Eligible combatants draw when the first turn starts, not during initiative,
  and stow when combat ends after any final queued attacks finish playing.
  Ending combat enables assigned-player free movement without an active turn.
  Each free move uses the existing free-play allowance, not a spent combat budget.
- Players reach DM arrival grants from their assigned roster. Actorless
  previews show only authorized terrain and create no observer, sprite or
  budget. Placement uses the character's saved creature type. If it is missing,
  the DM must choose one on the character card. Placement and retrieval obey
  host capabilities and combat restrictions.
- Clean saved idle DM views can reconcile accepted canonical updates at a safe
  checkpoint. Dirty/pending work pauses with an explicit conflict. It is not
  silently rebased or saved over accepted player actions. Explicit discard
  confirms the local generation before refetching a fresh canonical base.
  Initial live notices wait for the first saved checkpoint so restoring the
  board and its initial save are not mistaken for a conflicting DM draft.

Per-kind eligibility and public floor/join metadata must match the authority
and construction producers. Fixture and isolated HTTP tests are not a claim
that a live deployment or external-Chrome multiplayer QA has completed.

## Durable campaign storage

Normal startup requires the local host. The picker displays the actual data
directory, and **Saved to host** means the server acknowledged a committed disk
transaction, not a write to a temporary browser profile.

- Windows default: `%LOCALAPPDATA%\TavernTable\campaigns.sqlite`.
- Other systems: `$XDG_DATA_HOME/TavernTable/campaigns.sqlite`, or
  `~/.local/share/TavernTable/campaigns.sqlite` when that variable is unset.
- Override the directory with `TAVERNTABLE_DATA_DIR` or
  `node tools/local-host.js --port 3000 --data-dir "C:\CampaignData"`.
  Data must remain outside the served project directory.

Chrome, Edge and VS Code use the same host campaigns even if their browser
profiles or local ports differ, provided the host processes use the same data
directory. Bundled catalog caches remain browser-local and can be reinstalled.
Browser/editor restarts do not remove acknowledged host saves. A missing,
unwritable or disconnected host reports an error instead of silently switching
campaigns back to IndexedDB. After a host restart, reload the page to reconnect.

Campaign authority is durable host or explicit cloud storage; browser-primary
campaigns and the old browser-to-host migration are retired. Browser-local
catalog and artwork caches remain supported. Campaign **Export** remains the
portable, independent backup mechanism. Stop the host
before copying its data directory for a consistent whole-database backup; retain
the directory's SQLite companion files if they are present.

The host enforces edition/source validation, atomic character-and-scene
transactions and stale-write checks. Two tabs cannot silently
overwrite newer campaign revisions; reopen a stale campaign before continuing.
The host bounds each JSON request to 64 MiB in addition to the existing scene,
character and backup limits; oversized requests fail explicitly.
Authenticated sessions enforce DM/player access. Players use the same game
renderer and controls, with assigned-sheet access and host-authorized gameplay
commands rather than unrestricted scene writes or local combat authority.

Application source under `src/` is explicitly ES modules so Node can reuse the
browser's campaign validation. Existing tooling outside `src/` remains CommonJS.

Assistant-created VS Code browser tabs can have in-memory agent storage even
when the ordinary browser setting is persistent. Flushing IndexedDB does not
make such a profile survive an editor restart. Browser-only mode is now an
explicit programmatic test/migration option (`storage: 'browser'`), not normal
startup's fallback. Previously lost in-memory campaigns cannot be reconstructed
by switching storage modes.

## Automatic JSON backups

The host snapshots changed campaigns every **five minutes**, keeping the latest
**20 snapshots per campaign** under `backups/<campaign-id>/` in its data directory.
Only complete, committed campaign data is copied. Unchanged campaigns do not
continually create duplicate scheduled snapshots.

Use **JSON backups** in the campaign picker or above an open board to:

- **Back up now**: flush the current campaign's acknowledged changes, then write
  an independent JSON snapshot.
- **Download JSON**: download a selected snapshot.
- **Restore as copy**: validate and import a snapshot into a separate campaign.
  The current campaign is never overwritten, and the restored copy starts
  private with no invitations or published maps.

Snapshots include saved characters, source pins, layouts, resources, terrain,
creatures and committed combat/history. They do not include bundled catalogs,
host credentials, player invitation secrets or access assignments. Those access
records are durable separately in `access.sqlite`; secured hosts keep their host
key in a separate private file, while keyless development does not need one.
Protect the entire host data directory when making a whole-host
backup, and stop the host before copying its SQLite files.

The primary SQLite save and a JSON snapshot are separate acknowledgments.
**Saved to host** remains true for an acknowledged primary save if a later JSON
backup fails. The board's JSON-backup indicator and backup dialog report that
failure explicitly; they do not falsely roll back character costs or pretend a
failed backup succeeded. A host shutdown attempts to flush pending snapshots,
but an abrupt power/process loss can leave JSON history up to one interval old.

## Firebase project bootstrap

Share **https://taverntable.web.app/** for multiplayer. The [short link](./firebase/short-link.json)
redirects to the live site at https://taverntable-489d5.web.app/ so sign-in and
campaigns stay on the same origin. Regular app releases need no redirect update.
Use the private invitation link for a new player's campaign access.

The public Web app configuration is in
[FirebaseConfig.json](./src/config/FirebaseConfig.json). The selected project is
`taverntable-489d5`; its Standard Firestore database and default Storage bucket
use Oregon (`us-west1`). The database has deletion protection enabled. Storage
uses uniform bucket access and public-access prevention.

[firebase.json](./firebase.json) selects explicit deny-by-default
[Firestore](./firebase/firestore.rules) and [Storage](./firebase/storage.rules)
rules. Browser clients cannot directly read or write cloud campaign data.
Backend account/campaign authorization must be implemented and verified before
cloud saves are enabled. Provisioning these resources does not enable Google
login in the existing application or migrate any local campaigns.

Google sign-in is enabled for the Firebase project. Backend development uses
locally authorized Application Default Credentials; never put service-account
private keys, OAuth tokens or the local host access key in Web configuration.
The Web API key identifies the Firebase project and is not an administrator
credential. Normal local play continues using its existing storage/login flow
until the account integration is complete.

### Automatic private pilot releases

Share **https://taverntable-489d5.web.app/**. After the push CI workflow passes
on the current `main` commit, [Release multiplayer pilot](./.github/workflows/pilot.yml)
checks out that SHA, builds the static package against the pinned live browser
configuration, checks the Linux container offline and stages a zero-traffic
Cloud Run revision. It switches traffic, checks readiness, publishes Hosting
only and opens the new sign-in page in Chrome. A stale versioned entry URL
returns to the current release on reload; open games are not forcibly reloaded.
Keep API changes compatible with already-open clients.

The workflow uses GitHub OIDC restricted to this repository, release workflow
and branch, not a downloaded service-account key. It does not deploy database
rules, migrate campaigns, provision artwork keys or change signup policy.
The private pilot is not production cutover approval.

Check the Actions summary for the previous API revision and Hosting version.
Failed promotion attempts restore the previous traffic target and, if publication
started, the earlier Hosting version. If interrupted or rollback fails, verify
both targets in the cloud consoles and restore those recorded versions before
retrying. Re-run the failed release job for the current tested SHA; for a code
regression revert via a new reviewed change to `main`. Disable the release
workflow in Actions to suspend publication without stopping CI.

### Isolated cloud development checks

Cloud migration development uses a synthetic `demo-taverntable` project and
loopback-only Auth/Firestore/Storage emulators, not the real default project.
The [cloud release gates](./TODO.md#following-multiplayer-and-hosting-work)
records progress and the separate deployment/cutover gates.

Use Java 21+ for the pinned Firebase CLI. A portable JDK can be selected for the
current shell without changing system Java:

```powershell
$env:JAVA_HOME = 'C:\Path\To\Your\jdk-21'
npm run test:cloud
```

The runner applies that Java location only to its child process, starts the
dedicated emulators, runs real SDK integration checks and shuts the helpers down.
Ordinary Jest tests do not need emulators; `tests/cloud` runs separately with
Node's native test runner so native SDK upload/stream behavior is preserved.
Both the stable Jest gate and `npm run test:cloud` are required for cloud
milestone verification. SDK integrity checks are not disabled for testing.
The loopback local/cloud-development hosts serve pinned Three/Cannon browser
modules from the installed dependencies through a restricted public module route;
engine startup does not depend on third-party CDN availability. Raw
`node_modules`, package metadata and non-module files remain private. The source
HTML's pinned CDN declarations remain available to standalone/static packaging.
Trusted unit, Node, integration, cloud and browser CI jobs provision the same private
artwork key file, so licensed real-model checks run rather than silently skipping.
The profile requires both encrypted Actions secrets, `TAVERNTABLE_HEARTHFOLD_KEY`
and `TAVERNTABLE_QUATERNIUS_CHARACTER_KEY`; a partial profile fails during setup
rather than enabling character tests without their decryption key.
Local runs without licensed artwork access still report those checks as skipped.
Browser CI distributes the official Playwright catalog round-robin with
`npm run test:browser:shard -- --shard=1/8`. Every selected case is verified
against Playwright's supported test-list filter before execution; all eight
partitions cover the complete catalog exactly once. This spreads adjacent
artwork-heavy cases without increasing the existing test/job time limits.
Append `--list` to inspect a partition without starting its fixtures.
Linux CI installs Canvas's compiler and Cairo/Pixman/Pango/image headers before
`npm ci`; the quality gate also forces a real Canvas source rebuild. A missing
or interrupted prebuilt download must not leave the native fallback untested.
See the [archived setup and compatibility evidence](./.attic/proposals/cloud-migration-preparation.md#isolated-sdk-and-emulator-feedback-loop).

The source-patched Storage emulator enforces GCS upload `ifGenerationMatch`,
including create-only writes and resumable uploads, at its atomic write point.
Real SDK regressions require one concurrent winner and preserve the original
bytes/generation after a rejected write. Other GCS generation operations, including
conditional deletion, still require separate real-service evidence; emulator
coverage is not a production safety proof. See the [toolchain source fixes](./tools/vendor/README.md).
The [separately approved real Storage canary](./.attic/proposals/cloud-migration-preparation.md#immutable-object-primitive-approved-production-proof)
verified overwrite rejection and cleanup; production-only error branches also
have focused external-service fault tests. Normal test commands never run that
live canary or change IAM.

### Protected 3D assets

The local implementation can package self-contained GLB models as encrypted
files and obtain their keys through authorized local or cloud access. Selected
scenery and character models use this mechanism. Rendering remains in each
browser. Encryption deters casual extraction, but a client
that renders a model can recover it; confirm each license separately.
See the [protected asset procedure](./docs/ASSET-INGESTION.md#protected-model-delivery).

Cloud accounts still default to the private pilot. An explicit
`TAVERNTABLE_CLOUD_ELIGIBILITY=public` opt-in permits verified users to create
their own campaigns and accept invitations without individual approval;
disabled accounts remain blocked. Do not enable public access before the
separate production, security and cost controls are approved. Joined games
remain in the user's list until access is removed. To revoke an accepted
player, the DM uses **Remove player access**; revoking an unused invitation
only invalidates the link.

To remove an owned cloud campaign, choose **Campaigns → Owned campaigns →
Delete campaign** and confirm. This ends its live game and hides the campaign
from the owner and invited players. **Trash → Restore** brings back the same
campaign, saves, backups and player assignments for 30 days. It does not restart
live play. The picker shows the restore deadline for each trashed campaign.
After the deadline, cloud maintenance retires its data; retained campaigns and
files still count toward account limits until cleanup confirms their removal.
Export JSON beforehand if you want to keep an independent copy. Joined campaigns
cannot be deleted by players.

## Initial local multiplayer sessions

1. Sign in as the DM and open a campaign.
2. Create or load saved characters normally; characters do not need to be
   recreated when players reconnect.
3. Open **Players & sharing** in **Settings**. Create a private invitation for
   each player, copy the link shown for that player, and assign their existing
   saved characters in the player list. If the link is confirmed but the list
   fails to load, use **Refresh player list** rather than creating another player.
   **Close** clears the private link and any draft without canceling a request
   already sent to the host. To share a link after closing, reopen the list and
   use **New private link** for that player.
4. Place each assigned character in its location. Its connected rooms/floors
   become accessible automatically; there is no separate per-area publication
   step. Other independent locations and unassigned characters' private records
   are not sent as part of that location view.
5. Open each player's private link in another browser/profile or private window.
   The same browser profile shares its sign-in across tabs, so use separate
   profiles to test distinct people.

Players can open and edit only assigned saved sheets, including manual stats,
HP, notes and equipment. Reusable invitations reconnect to the same player and
character IDs. Reissuing/revoking a link invalidates old links and sessions.
Assignments, invitations and map publication survive host restarts; browser
sign-ins are intentionally renewed after a restart. Sign out before deliberately
switching identities in the same browser profile.

Player invitation links open the normal game page with its native terrain,
materials, saved flora, animated creature models, tactical tokens, dice panel,
camera controls, collapsible panels and assigned-character roster. DM authoring
and private records remain restricted. A player's camera, sheet selection or
area browsing never changes the active sight origin or another viewer's camera.
The client requires `publicScene.version === 1` and advertised gameplay
capabilities; an older host fails explicitly instead of falling back to a
marker viewer or pretending a local action succeeded.

Public location assets exclude canonical characters, combat state, DM notes and
the DM camera. Cached asset keys keep actor/budget updates from regenerating
saved flora. Accepted movement uses host-approved routes and budgets; retries
reuse the same command ID and duplicate receipts never animate or spend again.
**End Combat / Free Play** enables assigned-player movement without an active
turn. Each completed free-play journey refreshes its per-move allowance; combat
still requires the assigned actor's active turn and preserves spent movement.
Committed routes replay on receiving DM/player models using their locomotion
variants, including Walk/Run, rather than jumping directly to the destination.
DM saves carry their actual safe waypoints separately from the scene checkpoint;
replay never spends another movement budget or changes another viewer's camera.
Compatible queued moves retain a continuous route and animation phase. A changed
map or newer non-movement checkpoint replaces obsolete presentation; loading a
checkpoint does not replay old routes. Hidden origins/waypoints and unassigned
actors' private movement budgets are not transmitted.
Routine refetches wait for an acknowledged visual movement checkpoint.
Ending access removes world sightings and closes character data.

Use **Settings > Active character** to choose one of the
server-authorized, assigned creatures. This uses the actual
creature token ID, not a temporary sheet token. Opening another saved sheet or
browsing a different internal area does not change the active sight origin.
Selecting an assigned character in another location switches to that location.
Visibility is never combined across all assigned characters.

The server returns the allowed viewpoints and selected observer with each
update. Removing an assignment or publication refreshes those options; a
forbidden area first requests the selected character's current location; a
revoked character selection requests a new authorized default. With no placed,
assigned observer, sheets remain editable but no location geometry or creature
sightings are shown.
Old markers and terrain are concealed while changing viewpoints or receiving
world updates; outdated in-flight responses cannot restore them. Authorized
tactical markers draw over visual
roofs/floors so camera occlusion is not mistaken for character line of sight.

Gameplay remains capability-gated:

- The matching interactive player client supports host-validated assigned
  movement in **Free Play**, with a fresh per-journey allowance, or on the
  assigned actor's active combat turn. Other actions remain capability-gated;
  players cannot submit arbitrary scene saves.
- Receiving clients replay committed safe routes without charging their
  movement budgets again. DM motion metadata stays outside saved scenes;
  hidden route origins and unassigned actors' private budgets are filtered.
  Compatible queued moves retain continuous animation. This is checkpoint-driven
  replay, not frame-locked networking, and requires the matching native client.
  A changed terrain/room asset scope uses the authoritative destination snapshot
  rather than replaying a route against replacement or no-longer-authorized maps.
- Player action **Undo** uses bounded, server-owned receipts from the same
  authenticated session. Accepted gameplay commands preserve matching receipts;
  turn changes, external canonical edits, expired history and a new sign-in can
  end their availability. Retrying an acknowledged Undo never refunds it twice.
  Private Undo receipts are not included in public snapshots or campaign backups.
- Players can apply or remove the ten supported conditions on their active
  assigned creature, in free play or on its own turn, through a host command.
  Removing Prone still uses Stand Up. Direct assigned-record edits cannot
  change world conditions, flight protection or concentration.
- Terrain, decorative placeables and creature animations reuse the production
  game systems. Shared rolls and action effects require authoritative receipts;
  a client physical d20 face is not accepted as proof of a gameplay result.
  The DM retains the complete editor.
- Players see their current room and the portions of other rooms visible through
  open physical connections. Closed doors hide the entire room again, including
  its floor, walls and stairs, even after a previous visit. Room visits persist
  separately for each player, never as combined party vision. The DM remains
  unrestricted. Access gates, glass/shutters and extended vision effects remain
  planned work.
- **Nearby doors** in the player's session controls offer **Open**/**Close** only
  for the active assigned character's host-authorized nearby doors. Locked doors
  require the DM. Door changes share the gameplay command lock and refresh the
  authorized view before revealing it; failed/uncertain transitions stay blocked
  until a fresh snapshot or reconnect.
  Public assets contain authorized maps, baked physical geometry, door panels
  and derived floor render context, not private construction blueprints.
- Live updates use authenticated same-origin event notifications and HTTP
  commands in the existing Node host. This avoids introducing a second state
  owner/framework during the first slice. Conflicting writes are rejected, not
  silently merged; finish an in-progress action/save or resolve its conflict
  before retrying. An idle, saved DM client reconciles accepted player updates
  without resetting its camera, loaded actor identities or sheet drafts; its next
  autosave preserves the accepted canonical actor positions.

### Independent locations and connected areas

A **location** in the DM's navigation represents a site, such as a village,
castle or dungeon. Its rooms and floors are grouped together. Planned rooms
retain separate physical spaces internally and use their explicit passages;
unrelated spaces cannot accidentally share sight, targeting, collision, support,
flight or falling.

In **Map creation**, use **Add map** to save a new independent location with an
empty main area. In the **DM menu**, **Location** selects the site and
**Room / floor** selects an area within it. Browsing does not move or recreate
characters or move other viewers. The explicit selected-character/party transfer
workflow remains capability-gated.

The player's **Current location** and **Area** options derive from the active
assigned creature. Internal areas need no additional publication checkbox.
The view follows authoritative changes to that creature's map; switching the
DM's own browsing location does not affect it.

Existing single-board and connected-map saves load as one implicit location,
without rewriting their physical coordinates. Explicit locations use an
optional `locations` collection and per-map `locationId` in version-3 scenes;
new generated floors inherit their exterior's location. Saves, JSON snapshots
and imports preserve this grouping. Physical doorway/stair links cannot connect
independent locations; use a planned portal or an explicit DM relocation rather
than an enormous coordinate offset or an ordinary physical transfer.

### Secure internet hosting setup

Local testing does not publish the game to the internet. To prepare a trusted
HTTPS tunnel/reverse proxy, configure its exact public origin:

```powershell
node tools/local-host.js --port 3000 --public-origin https://table.example.com
```

`TAVERNTABLE_PUBLIC_ORIGIN` provides the same setting. The proxy must preserve the
public Host header and set `X-Forwarded-Proto: https`; proxy requests without the
configured HTTPS origin are rejected. Do not use the development commands or
`--dev` for this shared host. The actual Node listener stays bound to
loopback. Player cookies are HttpOnly/SameSite and Secure for the public origin;
host administration sign-in is allowed only directly on the host computer.
Private invitation secrets use URL fragments and are removed from the address
after joining, not sent as query strings in ordinary HTTP logs.

Provisioning a domain, trusted tunnel/proxy and end-to-end remote validation is
still a deployment task. Do not expose the raw HTTP listener by port forwarding
or assume that setting the origin alone provisions TLS or creates a tunnel.

## Graphics driver and fallback

Rendering requests a high-performance WebGL 2 GPU context first, rejecting major
performance caveats. If that request cannot be satisfied, the same input canvas
tries a relaxed WebGL 2 context so software rendering can remain a fallback.
Software fallback produces a visible warning rather than being reported as GPU
rendering. If WebGL 2 is completely unavailable, the existing fallback input
surface remains available.

**Settings > Graphics driver** shows the active adapter and whether it is GPU,
software fallback, or unverified because the browser hides adapter information.

**Settings > Show Performance Monitor** instantly shows or hides the readout.
It is hidden by default, and visibility is remembered in this browser rather than
saved with the campaign. Hiding it does not reset or stop the measurements.
Its full-width settings row preserves the selected preset's camera-control layout.

Right-drag camera rotation pauses terrain, creature and scenery hover picking.
Normal pointer movement resumes those checks after rotation ends; resolution,
shadows and other rendering settings are unchanged.
Terrain hover picking is also skipped when neither a terrain brush nor a visible
placeable preview is active; ordinary creature selection and movement still pick.

The top-right map overlay refreshes twice per second with live FPS, recent
average/peak frame intervals, CPU render/update times, draw calls, triangles,
allocated geometry/texture counts, and instanced scenery counts. Renderer totals
include building meshes, not just instanced scenery. The slow-frame count
(intervals over 50 ms) and worst interval persist for the current viewer session,
so a building-loading hitch remains visible after FPS recovers; time spent in a
hidden tab is excluded. Last terrain-rebuild and scenery-sync times reuse the
existing subsystem measurements, and `--` means a measurement is unavailable.
CPU render time measures JavaScript submission, not GPU execution; resource
counts are not memory sizes. Compare these readings while viewing the affected
buildings to distinguish frame hitches, scene complexity and rebuild/sync costs.
These are runtime diagnostics, not saved campaign settings. Context loss marks
graphics unavailable while the browser attempts recovery; restoration rechecks
the actual adapter.

Enable graphics acceleration in Chrome and prefer the dedicated GPU in Windows
Graphics settings when needed. The application's high-performance preference
cannot override a browser or embedded host that forces software rendering.
For VS Code on Windows, a changed per-application Graphics preference requires a
full VS Code restart, not merely a page refresh. Verify **Graphics driver** after
restarting rather than assuming that a high-performance setting guarantees GPU use.
Microsoft Basic Render Driver, WARP, SwiftShader and llvmpipe indicate software,
not the installed NVIDIA/AMD/Intel GPU. Hardware rendering does not move terrain
editing, rules, animation control or persistence work off the CPU.

Wait for campaign autosave to report **Saved** before restarting a browser or
host. Host-backed campaigns are shared across browsers using the same host data
directory. Browser-local catalogs and private participant caches are not an
alternative campaign authority.

## Camera views

In **Settings**, enable **Top-Down View** for an orthographic tactical map.
Disable it to return to natural 3D perspective: nearby edges appear larger than
distant edges rather than looking like an ambiguous parallel projection.

Hold the **right mouse button and drag** over the map to rotate and tilt it.
Hold **Space + left mouse button and drag** to grab and pan the map in either
view. The cursor changes to a hand; release Space or the mouse to stop. Panning
does not move creatures, change their facing, or paint terrain. Space shortcuts
also work in **Terrain Mode**, including after using terrain/build controls.
A canvas drag can claim an already-held Space key and returns keyboard focus to
the map. Unfinished brush strokes and construction drags are canceled without
changing the selected tool; releasing Space restores the editing cursor.
Typing and normal control activation still work until you grab the map.
Controls remain attached when the 3D renderer recovers from a fallback surface.

Switching views preserves the current focus and zoom, and returning to 3D
restores the previous orbit angle. Top-down pitch stays locked while rotating.
Mouse-wheel zoom remains anchored to the ground beneath the cursor for DMs;
the player camera continues to follow the active assigned creature. Both DMs
and players can zoom in up to **30×** the baseline in either view. Zooming does
not expand player visibility or rescale terrain heights or token movement.

At a camera pitch of **80 degrees or higher**, creatures and characters switch
to circular tactical tokens, whether you use the top-down toggle or rotate
overhead manually. Tokens show their name and, when supplied, their portrait.
Tilting below **78 degrees** restores the original models; this small buffer
prevents flickering near the switch point. Selection and hover highlight the
token's rim. Movement, facing, character links and combat state are unchanged.

On the DM's connected-map overview, tactical markers show creatures on the
displayed map and directly above/below its physical footprint, including through
roofs and floors. Interior views do not show unrelated structures elsewhere in
the campaign. Name labels identify the owning structure and floor/level;
overlapping markers are offset with leader lines to their true positions.
Choose **Focus** beside a marker to open that creature's actual map and center
the camera on it. This changes presentation only, not creature positions, map
ownership or movement.

The multiplayer publication API filters creature data using the **active assigned
character's physical line of sight**, not the player's camera or combined party
vision. Solid terrain, walls, floors and roofs block sight; physical openings can
permit it. Captured opaque tree/rock bounds also block sight, but leaf canopies
are not treated as solid boxes. For older maps with these assets, the DM must
reopen and save each map to capture its sight blockers before publishing.
Closed opaque doors also block terrain and room visibility. Openings reveal
only the surfaces visible from the character's real eye position; cameras do not
reveal hidden rooms. Darkness, invisibility and special senses remain deferred.
The active-character selector is wired into the authenticated player viewer.

## Terrain editing and walls

Open **Map creation**, scroll to **Terrain Tools** and enable **Terrain Mode**.
The editing buttons and height scale fit the sidebar at narrow widths. The
manual **Wall** button is retired; existing walls and saved terrain are unchanged.
Elevation colors are an editing aid only: turning the mode off restores the
normal grid color or the selected biome palette while keeping the edited heights.

**Difficult ground** paints explicit five-foot map cells; **Erase difficulty**
removes those manual markings. The ochre tint follows existing terrain faces:
it does not change heights or fill openings. Painting supports the same
preview, cancel, Undo/Redo and automatic saving as other terrain edits.
Appearance or biome alone never implies a movement penalty.

Physical walking charges one extra movement foot for each foot actually inside
difficult ground, including curved paths and fractional affordable stops.
Grid movement charges the entered difficult cells and keeps existing wall routes.
Overlapping paint and spell areas do not stack this penalty. Crawling adds its
own cost rather than doubling the terrain penalty. Ordinary flight and the
instant, manually charged rope policy are unchanged.

New casts of Grease, Entangle, Ice Storm, Black Tentacles, Blade Barrier,
Earthquake, Insect Plague, Sleet Storm, Spike Growth and Web automatically
contribute their reviewed area on the **targeted map only**. Existing templates
show the temporary area. Expiry, concentration ending/replacement, **End spell**
and Undo remove only the appropriate spell-owned coverage, never DM paint.
Older untagged saved visuals remain visual-only; recast or mark their ground
explicitly. Manual erasing does not cancel an active spell's coverage.
Cross-room/floor propagation, partial/conditional changes, nonstandard costs such
as Plant Growth, and remaining climbing/swimming/squeezing, dedicated-speed and
terrain-ignoring feature rules require manual adjudication pending the rules audit.

Raise and Lower preview the complete gesture without changing
gameplay heights. Release on the board to commit it as one edit. Escape, losing
focus, leaving the canvas, changing tools or brush size, or turning Terrain Mode
off discards the unfinished preview.

For manual trees, the brush shows teal where the trunk fits, amber where it
will be reduced, and red where the ground cannot support it. Family buttons
choose a concrete tree for each placement; existing saved trees are unchanged.

**Undo** and **Redo** are in **Edit History**. **Ctrl+Z** undoes;
**Ctrl+Shift+Z** or **Ctrl+Y** redoes (Command works instead of Ctrl on macOS).
Shortcuts are active only while editing terrain and do not replace text-field
undo. One undo restores a complete gesture, including overlapping brush cells.
Reset Terrain is also undoable. History keeps the last **100 terrain height
edits** for the current session; loading, resizing or generating a map starts a
new history. Placeable removal is not part of terrain height history.

Campaign autosave stores committed terrain, not previews or undo stacks.
Existing version-1 campaign scenes and older unversioned terrain snapshots remain
compatible. Terrain state, tool selection, biome metadata and height queries now
share one owner, following [ADR-0001](./docs/adr/ADR-0001-terrain-engine-event-seam.md).
That foundation also owns the visual structure builder below.

### Connected-map building

The image-based **Build** palette places and edits physical structures on the
current map. New rectangular buildings and turrets generate separate connected
interior grids every 10 feet, with stairs, windows and a selectable roof. Doorways and
stairs require Enter / Use stairs interactions. Each participant keeps their
own character focus, map and camera; the DM can focus characters across maps.
Cross-grid sight, attacks, flight and falling use their physical geometry.
Free-form carving and the closed-outline footprint tool remain deferred. See
[domain context](./CONTEXT.md) and [the backlog](./TODO.md).

The first connected-map foundation is implemented behind the existing workflow:
version-3 campaign checkpoints preserve independent map records and one creature
collection, physical-coordinate transforms, inactive map poses and shared combat.
Existing version-1/2 campaigns remain valid and are not automatically converted on load.
Explicit migration also preserves existing spell-area sizes and positions.
Cross-grid targeting accounts for finite floors, walls, openings and saved
structure cover without loading another map's character sprites; spell previews
transform back into the displayed grid. Independent local view objects keep
focus and camera histories separate.

Visible off-map creatures now render as synchronized projections of the same
creature, with translated position, elevation, facing and animation. Picking
resolves to the original ID. The focused character's current sight checks gate
visibility, including walls, floors, Blinded and invisible; ordinary camera
occlusion still applies. Projections do not add another gameplay token.
Movement occupancy likewise uses physical translations and body elevations,
not the foreign map's raw cell numbers, so interior creatures do not create
phantom blocked squares outside.

Visible projections also bring a bounded strip of supporting terrain along their
line of sight, using the source map's real ground and floor heights. The creature's
own supporting surface remains visible at narrow window edges. This is render-only
context, not an extra editable grid or a new movement path, and it disappears when
the focused character loses sight of the creature.

Interior doorway views also render the actual outside terrain without needing
an exterior creature. Floors and walls retain their owning map's colors and
construction patterns. Rendering clips existing surfaces rather than generating
new solid fragments or vertical cut caps. Finite floors own coincident upward
surfaces, so grass and floor patterns do not flicker over the same plane.

Interior floor views also show a roofless cutaway of their physical walls,
including the real window and doorway openings. Shared exterior structures are
projected into the interior grid, and higher floors/roof layers do not cover the
current room. The DM's wall layout and surroundings remain visible while browsing
without character focus. Player views conceal unentered, closed rooms and apply
physical sight to other rooms reached through open connections. This is a
read-only terrain view, not a second editable copy: exterior roofs and
the physical geometry used by sight rules remain intact.

#### Doorways and stairs

Connected scenes can now contain saved physical doorway and stair connections.
Doors default to **closed and unlocked**. Clicking a door opens its popup; the DM
can **Open**, **Close**, **Lock** or **Unlock** without selecting a creature.
Locking an open door explicitly closes it; unlocking does not open it. A creature
in the doorway prevents closing. Closed doors block sight and ground/flight
crossings, not just the visible mesh.

Players use **Nearby doors** to open or close an unlocked door within five
physical feet of their active character, with an unobstructed reach. The host
rechecks ownership, proximity, lock state and scene revision before committing.
Only the DM can change locks. States survive saves, backups, building resizing
and reopening; player room visits survive host restarts. Shared door-only updates
retain the DM's camera, creature positions and combat ledger.

Select a creature, then **left-click the actual opening or staircase**. From more
than five feet away, an open entrance lets the creature walk toward it using normal pathing,
up to its remaining movement. If it cannot reach the entrance, it stops at the
closest reachable point. If it reaches the entrance but cannot afford the
remaining route, it stops without offering traversal.
For a planned Hearthfold straight staircase, click its lower landing or bottom
tread from below, or the opening from above. Individual stair treads do not
display movement-range outlines; ramps retain theirs.

Otherwise, a small popup asks for confirmation, with the cost on **Enter** /
**Use stairs** and a **Cancel** button. Nearby clicks open this popup
directly. There is no radial-menu travel action, automatic transfer, or turn
refresh. The approach is charged as ordinary walking; cancelling the offer never
refunds movement already walked. Escape, another destination or another creature
selection cancels a pending offer.
Outside combat, the existing allowance refresh after each completed walking move
is unchanged.

Normal movement handles approach obstacles, occupancy, elevation and prone costs.
Blocked openings, occupied landings and unfinished actions still show their
unavailability reasons. Confirmation rechecks the current route and allowance.
Sprite clicks, camera gestures and spell targeting keep their existing behavior.

Travel keeps the same creature and character, resources, active turn and movement
ledger. A confirmed crossing follows the locally selected sprite as well as an
explicitly focused creature; opening its character sheet is not required.
Other independently watching views stay put. The destination and paid
movement are saved together; a failed load or save restores the source and refunds
the reservation. Stair openings viewed from above show the actual lower treads as
read-only context. Upper-window sight samples a creature's centre and head, while
solid floors, walls and roofs still block it.

The [two-floor development example](./src/campaigns/examples/ConnectedTravelExample.js)
provides an exterior, two interior grids, windows, a five-foot doorway route and
a twenty-foot staircase with normal grid-aligned landings. Connections reference
existing physical opening/stair geometry; arbitrary existing holes do not
automatically become transfers. Connection authoring belongs to the planned
builder.

#### Flight, windows, balconies and falls

The same click-to-confirm interaction supports flying through doors, windows and
wall openings. An **already-airborne** creature flies toward a body-fitting entry
height, paying for both elevation changes and horizontal approach, then receives
**Fly through** if enough movement remains. Confirmation preserves physical
altitude, flight, the canonical creature and its active turn. It does not grant
automatic takeoff or cross a boundary without confirmation.
Ordinary ground and balcony clicks also work while airborne: they retain
altitude above lower surfaces, while higher surface/wall destinations pay for
the required vertical alignment. A creature with flying speed can Take flight
directly from a physical wall hold instead of first returning to ground.

Nonflying creatures can **Climb in** and **Climb out** through configured windows
and climbable bare wall openings. Stand up before climbing, as with ordinary
wall climbing. Climbing costs two feet of movement per foot,
with route totals rounded up to five feet. The window crossing itself costs
**5 feet in either direction** when already at the opening. Any approach or
ascent to reach it is charged separately; the animation's hoist/settling arc is
not additional movement. A low opening can end on nearby
support; an unsupported high exit ends in a saved, physically attached hold.
An opening click offers crossing only: **Enter/Exit**. It does not own all
future control of the creature.
Window picking includes the rendered frame depth; walls and foreground creatures
still block obscured openings.

- Click solid wall to choose a handhold and climb to that point. Actual wall-climb/down
  clips play through intermediate positions; long climbs stop at paid safe
  holds and can continue on later turns.
- In grid mode while held, click ground or a supported platform for **Climb down/onto surface**
  or **Drop**. After reaching the ground, any remaining approach uses ordinary
  movement. A new wall or ground destination can redirect the current climb at
  its next safe checkpoint, without resetting movement or revisiting a window.
- In the physical preview, owner-side same-map floor clicks automatically approach,
  climb, play the complete supported mantle/recovery and continue to the exact
  selected floor point. Short solid and sculpted ledges use the authored short
  climb rather than requiring a full-height hanging pose. Walking down a real
  supported wall reverses the recovery/mantle and uses the downward climbing cycle;
  running off an edge uses a clear physical fall and landing instead.
  Mandatory mounts and supported landings must be affordable as a unit. Otherwise
  stop on supported ground or at a real fractional grip. Reopening or starting a
  turn never replays the unfinished journey: select a new destination to continue.
  Cross-area/window transfers remain separately confirmed. Generic player
  wall-climbing commands and wider elevated-surface guides remain separate work.
- Same-wall lateral routes currently reuse the available climbing clips; dedicated
  sideways animations and general corner traversal remain future work.
- Window gaps are not imaginary handholds. A downward route can explicitly
  confirm **drop and re-grab**, using the first reachable real wall below.
  A planned ground drop settles at its reserved landing point without adding a
  second paid walk to align with that same point.
  The unsupported distance costs no movement and uses normal falling damage and
  protections at the catch, but does not make an attached creature Prone.
  Damage uses only the unsupported distance before each catch, not height above
  ground. A five-foot gap causes no falling damage even high on a building.
  Prompts keep only the action confirmation and movement/error feedback, without
  explanatory falling-rule paragraphs.
  Upward/sideways gaps still require a supported route.
  For damaging physical gaps, **Go around** is offered when a validated paid
  solid-wall detour exists. Harmless physical gaps do not add another confirmation;
  grid mode retains its existing confirmations.

Stable grips reference physical geometry, not an original window, and survive
save/reopen and map-focus changes. A following view switches to the destination
before window entry/exit plays the existing climb/recovery animation (reversed
for exiting). Movement and saving stay locked until the supported landing or
exterior hold is reached. The final placement and cost are saved together;
animation/load/save failure restores the source and refunds the reservation.
Other independently watching views are not forced to switch.
Up/down climbing keeps its authored animation phase across paid waypoints and
held-pose resumption instead of restarting the clip at every checkpoint.

**Drop** from a hold costs no movement and animates the actual fall. Shared falling rules
handle damage, Prone, Feather Fall, Slow Fall and other protections; deliberate
release does not use flying speed itself to cancel the fall. Existing flight
**Drop** uses that same pipeline. Falls through upper-floor holes find real
support on lower maps, committing the landing and damage together. A failed
landing save stays unresolved and offers Retry without rolling or damaging twice.
Owner-side ordinary falls complete the physical landing and impact/prone
presentation before requesting damage dice. Only an available supported
pre-descent protection choice, such as Slow Fall, pauses the descent. Landing
resolution uses the existing atomic HP/condition/placement commit; a failed save
reuses the same roll and does not charge movement twice.

Balconies are clickable elevated slabs with physical railings, not cosmetic
attachments. Existing surface navigation handles walking on them; valid wall
routes can climb to them across turns and clear real railings before landing.
Unsupported overhangs are not climbable air. An unrailed edge can lead to a real
fall. Floors, walls and roofs still block flight and sight even when hidden by
an interior cutaway. Exterior views render real interior floor slabs even when
no creature is visible inside, so window views do not show an empty shell.

The [three-floor opening example](./src/campaigns/examples/ConnectedOpeningsExample.js)
adds low and high windows, a bare ground arch, an elevated wall opening and a
balcony with a deliberate unrailed test gap. Connections reference the actual
subtractive aperture; climbable windows also identify their exterior map.
Arbitrary holes do not automatically become traversal links. No travel actions
were added to the radial menu; planned portals are described below.

#### DM menu

The compact **DM menu** is visible only to the DM:

- **Location** selects a site. Connected planned rooms and floors appear together
  under **Room / floor**, which browses an area without moving creatures and
  clears viewing focus. Separate sites remain separate even when linked by a portal.
- **Center map** pans the DM's camera to the midpoint of the current map. It
  preserves zoom, camera angle, creature focus and selection, and does not
  move players' cameras.
- **Location overview** opens a DM-only, connected top-down snapshot of the
  selected location. It includes linked cavern chambers, Dungeon walls and
  openings, creature markers, and labeled links between building levels.
  Creature markers show their tactical portrait when one is available, or
  their usual colored dot otherwise.
  Floors are arranged to use the available window. Use the mouse wheel to zoom
  around the pointer, drag to pan, and choose **Fit** to recenter. Select an
  area to browse it without moving creatures or other viewers. **Refresh**
  updates the snapshot.
- **Focus creature** switches to that creature's actual map and centers it.
  **No focus - browse map** leaves the current map open without creature focus.
- **Center selected creature** centers the currently selected sprite without
  changing zoom or camera angle. It also works on a standalone map without
  connected-map focus; no selection leaves the button disabled.

Each map remembers its camera framing, including across campaign reopening.
Browsing or focusing preserves creature identities, positions, character resources,
movement spent, the active turn and character roll history. Opening a character sheet
or activating its tab explicitly focuses the creature's actual map and position,
not its mirrored model. This also applies to keyboard tabs and pop-out sheets.
All local creature-selection routes focus that creature's actual map and position,
including clicks on projected sprites, roster controls and sheet tabs. Turn/action
availability refreshes when the view is ready; selection never resets or advances
the active turn. Map browsing without selecting a creature and targeting do not
change viewing focus or another local view.

Controls wait for complete scene changes and reject switching during movement,
pending actions or unfinished terrain gestures. Failed switches restore the
previous view; partial map loads are never autosaved. Legacy version-1/2
single-board campaigns keep their existing workflow and hide these controls.
Focus changes wait for an in-flight character save. An invalid source checkpoint
reports its save problem and releases the view controls instead of waiting
indefinitely with a paused scene.

The outline builder remains planned. Changing the viewed map is not a creature transfer.

#### Visual structure builder

The manual **Build** and **Wall** menus are retired. These notes describe the
previous builder workflow and the geometry retained in saved or generated maps,
not commands available in Terrain Mode.

- Drag a wall or tunnel to choose its length and direction, including diagonals.
  A translucent ghost and a length readout preview the placement; release commits.
  **Escape** cancels without changing physical geometry.
- Walls offer **Plain wall** or **Battlements**, plus an optional door opening.
- **Castle wall** is the direct battlement preset, including optional **Parallel
  wall stairs** sitting flush along one side. Drag its length normally. Stairs
  need enough wall length for their actual run; disabling the stairs permits
  shorter walls.
- Select a wall to **Flip ascent direction**, **Swap wall side**, or edit
  **Stair position along wall** without rotating the wall itself. The blue stair
  handle also slides the stairs along the wall. Button/field changes preview
  until **Apply size**; handle drags commit on release. Stair movement uses
  5-foot steps, or half-foot steps with **Shift**, and stays within the wall.
- **Automatic** stair layout uses straight stairs up to 10 feet and compact
  switchbacks above that. Solid masonry flights ascend progressively toward the
  wall, with the highest flight nearest it—not floating treads above a lower run.
  Switchbacks need 55 feet along the wall and 7.5 feet outward per flight
  (15 feet outward for a 20-foot wall, 45 feet for a 60-foot wall), with risers up
  to 1.25 feet and wide turn landings.
  **Straight** remains available explicitly. Existing saved straight stairs keep
  their geometry until edited; choose **Automatic → Apply size** to update one.
- **Turret** places a castle-style crenellated tower, with a walkable battlement
  deck and stairs to it. For a roofed round building, use **Building → Round** and
  select its roof. Existing conical turrets keep their saved roof; select
  **Battlements → Apply size** to change one.
- **Ruined** gives built shapes broken crowns and breaches, including manually
  placed forest/desert ruins.
- Click to place round structures or buildings. **Rotate 90°** changes entrance
  direction before placement.
- **Building base** offers **Square / rectangular** and **Round** footprints.
  Round uses the turret body and diameter controls. Existing buildings can preview
  a base change and commit it with **Apply size**; occupied or incompatible edits
  are rejected without relocating creatures or discarding interior work.
- Choose **Select / resize**, then click a built structure. Domes and turrets have
  diameter handles; rectangular structures have side/corner handles. Drag to
  stretch with the opposite edge anchored. Footprints snap in 5-foot increments;
  hold **Shift** for half-foot sizing. Drag the top handle for height.
  New buildings start with 10-foot storeys; custom room heights are supported below.
  Handle drags commit on release,
  not during the preview. Numeric fields remain available with **Apply size** /
  **Cancel**; canceled gestures never become later edits.
- The **centre handle moves a placed building or structure**. It uses 5-foot
  movement, or half-foot movement with **Shift**, and commits on release.
  Building floors, stairs, interior terrain/furniture and saved room views move
  with it; independent cellars stay where they were authored. Existing connections
  must still physically fit, or be unlinked before moving.
- Rectangular buildings can share real interiors. Bring a building within
  **10 feet** of another compatible face, select it, choose **Connect interiors
  to**, then **Preview connected interiors -> Apply size**. Matching floor
  elevations gain a supported opening through both walls; a face needs at least
  10 feet of overlap. **Cancel** changes no saved geometry, rooms or connections.
  The preview compiles both member floors and their opening topology. Apply
  revalidates current occupancy/resources rather than replaying preview state.
  Occupied floors and unrelated protected construction reject the edit.
- A connection is one Undo/Redo edit, including both poses, floor maps and
  openings. Reopening retains the member-floor identities. Normal walking and
  member-floor crossing use the actual movement allowance, not free teleporting.
  Joined interior cutaways show the connected room footprints, not the empty
  corners of a large bounding box; each room keeps its own ceiling limit.
  An unsafe occupied Undo is rejected without
  moving the creature or restoring old resources.
- Use **Disconnect interiors for editing** before moving or reshaping a linked
  member independently. Its shared walls close without moving the building;
  Undo restores the connection. Whole-compound rigid movement is not a separate
  tool. Manual snapping adopts both generated members so later regeneration
  preserves the authored connection.
- Each new building/turret storey owns a finite, separately editable floor grid.
  A 30-foot building has floors at 0, 10 and 20 feet; roof rise is separate.
  Automatic switchback stairs link successive floors. Use the **DM menu** to
  inspect a floor without moving a creature, or click the actual entrance/stairs
  to travel normally.
- **Floors and room height** edits individual levels. Choose a **Level**, enter
  its height in 5-foot steps (minimum 10 feet), then **Preview height → Apply size**.
  Higher levels and the roof move together. Interior terrain/objects move with
  their floor; occupied levels must be vacated before raising or lowering them.
- **Remove whole floor → Apply size** removes an upper slab without lowering the
  floors above it, creating a taller open room. The base floor remains. Move or
  remove custom windows/balconies anchored to that floor first.
- **Draw floor opening** highlights the selected floor plane. Click-drag one or
  more 5-foot-snapped rectangles; release commits the cut, and **Escape** cancels.
  **Fill selected opening** closes a cut again. Openings are physical: walking or
  falling through one lands on the actual support below, with normal fall rules.
  An opening in the ground floor can open the surface cap into a cellar below.
- **Add level** previews another upper floor, or a deeper cellar floor. Use
  **Apply size** to commit. Height/removal/cut edits share compound Undo/Redo.
- Choose an illustrated **Flat**, **Gabled**, **Hipped**, **Conical**, **Domed** or
  **Open / none** roof, or a **Battlements** deck. Roofs are physical geometry, not decoration; movement
  follows the existing slope, step and clearance rules. New rectangular conical
  roofs use a pyramidal profile and rectangular domes use a squared curved vault,
  covering the footprint corners. Round bases retain true round cones/domes.
- Windows are automatic and editable. Select the building, choose **Window** and
  a feature floor, then click a wall to add one or an existing window to select it.
  Blue edge/corner handles change width and height; the centre handle moves it
  along the wall or adjusts its sill. Window sizing snaps to half a foot, or a
  tenth of a foot with **Shift**. Precise width/height/sill fields are also
  available with **Apply feature size**. Merely selecting a feature changes nothing.
- Windows can be small openings or span several storeys. Existing floor slabs
  remain intact. Each reached storey has its own correctly clipped interaction;
  upper exits can grip the real floor edge. Wide rectangular windows can be
  crossed at the nearby clear portion rather than forcing a return to the centre.
  Small openings retain real sight/collision geometry, but cannot be traversed
  when the creature lacks clearance. **Remove feature** deletes the selected
  window; the floor selector and **Apply size** can move it to another floor.
- Balconies are manual: choose **Balcony**, select an upper floor, click its wall
  and drag sideways/outwards for width/depth. Release adds a real deck, railing
  and connected doorway. Click an existing deck, railing or doorway to select it;
  blue deck handles resize width/depth after placement. The centre moves it along
  its wall. Balcony sizing uses 5-foot steps, or half-foot steps with **Shift**,
  with numeric fields for precise changes. They use the existing walking, flight
  and falling rules.
- Placement, resizing and removal each share the normal one-edit Undo/Redo history.
  Building edits include their floor maps/connections in that transaction.
  Existing interior edits survive stretching. Creatures always keep their world
  positions: an occupied structure cannot be moved or otherwise edited until its
  creatures leave.
  Undo restores removed interior data without restoring old HP or turn resources.
  Edits that trap creatures, remove occupied floors/support/grips, or break manual
  connections are rejected. Edit an assembly from its exterior map.
- **Show interiors (hide roofs)** changes presentation only. Hidden roofs still
  block sight, flight and falling. New hollow structures include real floors.

The same faceted geometry drives rendering, support, ceilings, body clearance and
sight. Angled wall grips retain their real horizontal unit normal and use paid
up/down and same-face sideways climbing. Curved ground movement follows its real
support, including off-center landings. General wraparound/corner climbing,
freehand curved walls and creature-size-specific collision remain later work.

Geometry version 3 saves editable structure records and their grouped volumes.
Earlier box/curved geometry and campaign scenes remain supported; old low-level
proof geometry is retained, not silently rebuilt into new editable shapes.
Older editable building shells offer **Preview upgrade to storeys**. Review and
**Apply size** to add floors, windows and stairs; opening an old campaign does not
silently convert its structures.
Version-1 building profiles also retain their saved roof silhouette. Reapply a
roof or base choice and **Apply size** to update a round-on-rectangular roof;
explicit feature edits use the newer profile as well. If the browser still shows
the old controls, wait for **Saved** and hard-refresh with **Ctrl+Shift+R**.
Existing earlier switchbacks retain their saved recipe until an explicit edit;
**Automatic → Apply size** updates them to the solid wallward layout.

#### Cellars and underground levels

**Build → Cellar** places a separate, resizable underground footprint. It can be
larger than the building above or placed independently, with real excavation and
finite floor grids at negative elevations. Depth, room heights, added levels and
partial floor openings use the same level controls. The surface stays intact
except for deliberately authored access/openings.

**Access** can be **Unlinked**, **Stairs**, or **Ladder**. Choose **Exterior surface**
or a building in **Connect to**. Access coordinates are relative to the cellar
centre; after placement, **Place access on map** positions the hatch on the
ground-floor plane. The landing/hatch and stair run must fit their connected maps
and have real body clearance. A failed edit leaves the previous geometry intact.
Ladders use climbing animations and cost one foot of movement per foot of travel;
long routes may need more movement or Dash.

**Show underground** is available under **Map creation > Terrain Tools > View**
before selecting anything.
It reveals the saved cellar outlines and changes the exterior to a faint wireframe
while Terrain Mode is active. Click a revealed cellar to select it; **Level**
chooses the underground floor shown with a grid and handles. The centre handle
moves the cellar; side/corner handles resize it. Choosing **Cellar** also enables
the view, and placement ghosts remain visible through the surface.
Turning the view off, leaving Terrain Mode, or browsing an interior restores the
normal materials. This is an editor-only view: it does not remove ground, change
collision/sight, move creatures, or save wireframe settings. Passive outlines and
selected-floor meshes are cached rather than rebuilding world geometry per frame.

Buildings and turrets have clickable on-map identifiers in Terrain Mode, matching
the **Building 1 / Turret 2** names in menus. The selected cellar's connection target
is outlined and labelled **gold**. **Connect to** lists only nearby structures whose
actual inner footprint contains the current hatch and landing, including rotated
and round targets. Move the cellar preview near the desired building first, then
choose it, or position the access after placement. A previous target that no longer
fits stays visibly unavailable rather than silently switching; Apply still checks
the real route and body clearance.

Use **Edit cellar** to select a buried structure from the exterior as an alternative, and
the **DM menu** to inspect its underground rooms. Character travel still uses
the actual stairs/ladder and confirmation popup, never a radial command.
Room data, access, cutouts, movement and the canonical actor survive save/reopen.

#### Biome structures and landmarks

The **Biomes** tab includes **Village / Town**, **City**, **Castle / Fortress**,
**Cliffside Castle**, **Mountain Fortress**,
**Ruined Village / Town**, **Ruined City** and **Ruined Castle / Fortress**.
**Structures & landmarks** controls inclusion when **Generate** is
explicitly used; opening a map or changing its palette never inserts buildings.
Seed lock reproduces the same layout without accumulating duplicate structures.

Settlement profiles have different architectural compositions, not a shared row
of identical buildings:

- **Village / Town**: irregular cottages around a green and fountain, winding
  lanes, an inn, forge, bellhouse and gated garden plots. Warm plaster,
  half-timbering, signs and varied clay, wood and slate roofs give houses their
  own identities.
- **City**: denser two- and three-storey trade districts, alleys and avenues,
  a mercantile hall, bell tower and six-stall market square. Brick, stone and
  painted plaster are coordinated by district rather than applying one colour
  to every building.
- **Castle / Fortress**: seeded citadel, bailey and palace compositions with
  different keep footprints/heights, rectangular or flared curtain walls, tower
  counts/heights, gatehouses and supporting buildings such as guardhouses,
  barracks, chapels and great halls. Solid wall stairs and the arched main gate
  remain playable. Large castles keep their architectural hierarchy rather than
  scattering random parts; small maps receive compact fortifications. Unlock the
  seed before **Generate** to vary the actual structure, not only its colours.
- **Cliffside Castle**: a fortified keep, complete curtain and towers stand on a
  high escarpment painted with positive and negative grid elevations. An arched
  approach crosses the ravine; its drops are real falling space, not decorative
  rock piles.
- **Mountain Fortress**: a fortress emerges from the lower face of a painted
  mountain, with below-zero wards and, on full-sized sites, a connected embedded
  hall. The mountain heightfield remains intact beneath underground structures.
  Both terrain-site variants retain full castle compositions on 50 x 50 and
  60 x 60 boards; compact variants keep a four-tower fortification. Landforms use
  existing editable grid heights, not new shape types or added landform solids.
  Terrace stairs follow the active terrain elevation scale, including rises below
  five feet, without changing the painted landform.
  Existing saved scenes are not remodeled on load; changes require explicit
  generation or editing.
- **Ruins**: the same seeded town/city footprints with varied roof loss,
  breaches, rubble and collapsed upper-floor sections. Floor openings keep stair
  attachment points intact; destruction is real geometry, not just darker tint.

All four castle variants also generate a real **Cellar** beneath the keep, with
a storage level **10 feet down** and a dungeon **20 feet down**. The underground
wing extends beyond the keep without leaving the map or exposing rooms through
the cliff/mountain surface. Full-sized dungeons have **four to six chambers**,
including a guard chamber, holding cells and vaults, around a central corridor;
small sites use compact, connected layouts. Walls and arched doorways are ordinary
editable construction, not painted room outlines.

Real stairs connect **keep -> storage cellar -> dungeon**, with separate stairwells
that preserve the keep's original entrances and above-ground stairs. Open the named
**Storage cellar** or **Dungeon** area through the **DM menu**, or use
**Map creation -> Terrain Tools -> View -> Show underground** to select and resize the Cellar.
Edit dungeon walls through the normal Build controls while viewing its floor.
Seed-locked regeneration preserves the layout and existing room edits. A different
seed or biome that would erase manually edited dungeon rooms is rejected rather
than silently discarding them. Existing saved castles do not acquire underground
areas merely by opening; explicitly **Generate** to use the new recipes.

The generation review lets you set the exact grid width and height, including
for settlements; generation does not silently expand the selected size. Terrain
castles require at least **20 x 20** squares. Choosing a biome family is a draft
and does not change the map. Use **Apply palette only** to recolor it without
resizing, or **Generate** to review generation choices.

Some controls are hidden for variants where they cannot currently apply. Asset
density is unavailable when a variant generates no flora. Salt Flats, Pack Ice,
Geyser Basin, Coral Reef, Petrified Forest and Bamboo Thicket are no longer
available for new generation; existing maps retain their saved terrain and
appearance. Frozen Lake, Mangrove, Eldritch Rift, Volcanic and Lava Fields are
temporarily hidden from biome selectors; their code and existing maps remain.
Saved settings are retained. New Coast layouts center the shoreline at any
orientation; River / Lake and Floodplain layouts provide raised banks for
vegetation alongside low ground, as do existing Mangrove maps. Water-oriented areas
now render a translucent, biome-coloured surface over below-zero terrain,
including visible projected surroundings. It is visual only and does not change
movement, sight or ground picking. River / Lake can also place vegetation on
zero-height shoreline without planting below the waterline. New Dead Forest,
Ash Wastes, Wasteland and Graveyard scenery uses dry, supported ground. Blood
Marsh, Swamp and Wetlands provide shallow, supported planting ground across
moisture settings; dry Swamp and Wetlands retain a wet pocket. Existing saved
maps are not regenerated on load. Steppe and Tundra can place appropriate
scenery on level ground; Scree Slope can also populate exposed rock below zero
elevation. New City, ruined settlement and Castle scenery retries sites rejected
by structures, so denser settings can add trees without placing them inside
buildings. The approved Village / Town generation remains unchanged.

Building appearance is saved with its authoring definition. Original procedural
plaster, masonry, timber, slate and paving patterns share vertex-coloured
materials. Façade frames, beams, cornices and banners are batched render-only
details; they do not change aperture clearance or add traversal shortcuts.
Exterior views batch the linked floor slabs into one draw while retaining the
original per-map meshes for accurate picking; growing the castle does not require
one render submission per storey.

New buildings use restrained automatic windows: residential, civic and fortress
layouts have different spacing and at most two automatic windows per wall per
floor. New seeded recipes also vary width, height, sill and position, with
deliberate blank wall sections and occasional tall hall windows rather than one
identical column on every floor. Tall openings do not remove floor slabs.
New standalone turrets place automatic windows on their entrance side;
generated castle towers restrict them to courtyard-facing walls. Ordinary
traversable openings retain their existing clearance rules; arrow slits are not
silently substituted. You can still add, move, resize or remove manual windows
on any wall.

The optional versioned window-layout recipe is saved with the building.
Version 2 saves its composition seed, and version 3 adds symmetric fortress
compositions. Version-1 spacing recipes are retired. Current buildings without
a recipe use the default automatic layout; manual features remain editable.
Generated variable windows use the normal feature controls: resize one to save a
manual override, or remove it without respawning its automatic counterpart.

New ordinary **Castle / Fortress** layouts use the same shared-wall connection
rules for their main building. Grand layouts join a high keep, residential wing,
great hall, court wings, gatehouse and northern watch around an open-sky courtyard;
their heights and rooflines differ. Compact 25- and 40-square layouts retain
connected halls without cramped wing stairs. Existing grid sizing is unchanged,
and reopening never remodels a saved castle. Visual acceptance remains open.

For **Dungeon**, the generation review lets the DM choose **1-16 rooms**. Room
sizes, doorway connections and straight, T-shaped or cross corridors vary with
the seed, and the walls reach the selected grid's edges. A structured Dungeon
needs at least 12 by 12 squares; the review explains when a requested room count
needs a larger grid. After generating a Dungeon with **Structures & landmarks**
enabled, use **Next Dungeon layout** to replace it with a different wall layout
while keeping the grid size and room count. Cycling selects a new seed even when
**Lock seed** is on; ordinary generation with the same locked seed stays
repeatable. Older Dungeons without a saved room count must be generated once
with a chosen count before they can be cycled. Overhead views hide generated
doorway lintels locally so the openings remain visible and clickable; tilted
views restore them without changing physical collision or sight.

Cycling and biome generation replace the active map's terrain, structures,
scenery and creature tokens; character sheets and other maps are retained.
A warning appears by default. Select **Don't show me this again** when confirming
to skip it in this browser, and turn **Warn before replacing** back on to restore
it. Linked areas and connections must still pass their safety checks. Real lintels
can conceal doorway gaps in an overhead view; the openings remain traversable at
ground level.

Suitable outdoor hills and mountains can contain three joined
chambers, connecting passages and a surface entrance. The chambers share one
floor, and their rooms and tunnel bores are carved after the joined rock shells
so intersections stay open. Editing one chamber preserves that carving order.

**Cavern, Fungal Grove, Crystal Fields, Crystal Spires and Eldritch Rift** instead
generate the **whole map as an underground interior using the existing elevation
tools**. Deep, uneven floors sit inside raised rock ridges, using the existing
biome rock and scenery assets. The current 1.5-feet-per-level
setting gives roughly **20 to 30 feet of wall relief**, rather than short
eight-foot cutaway walls. Other elevation scales retain their own proportions.
The walls and floors remain ordinary elevation terrain, with no dome shells or
floor-mask system. Raise, Lower and the existing terrain tools still edit the cave.
Procedural stalagmite/stalactite formations and their Build tools have been removed.
Current Cavern generation uses planned rooms with Hearthfold scenery, rather
than the retired standalone chamber/terrace preview. Automatic and Manual plans
use the current heightfield representation and keep their drawn footprints,
passages and floor connectors. Fungal Grove uses Hearthfold mushroom models;
Crystal Fields and Crystal Spires use the Hearthfold crystal sets. Density
changes the supported scenery without changing another saved map on reopening.
Base Cavern still defers large loose decorations; structural floor and wall
pieces are not removed by the decoration-density setting.
Connected plans join room maps through their doors, outside passages and floor
connectors. Creature travel and DM map browsing remain separate operations.

All **Underground** variants, including Dungeon, use local visual lighting rather
than the outdoor sun. Planned Dungeon generation includes Hearthfold torches.
The former **Light Sources** and **Remove Placeables** controls are retired. Fungi
and crystal-like scenery can also emit local light. To keep rendering bounded,
up to eight nearby sources illuminate the current view without shadow maps; this
does not implement gameplay darkness or darkvision.

Existing saved terrain is not silently regenerated on load. Terrain editing
remains under **Map creation**; the former Build panel is not a current generation
workflow. Physical collision and character sight remain independent of
viewer-specific rendering and camera cutaways.
Eligible natural landscapes, including forests, deserts and grassland, can
occasionally contain intact homes, broken buildings or castle remnants on dry,
gentle sites without changing the underlying biome. Oasis and coastal sites also
leave the shoreline vegetation band clear. Masonry, roofs and rock use
biome-aware palettes, including weathered forest stone and desert sandstone.
Generated flora avoids structures, streets, plazas, stalls and garden fences.

Lower-level terrain regeneration can preserve manually authored structures and
the ground beneath them; the Map creation **Generate** control instead replaces the
active map as described above. Resizing a generated structure adopts it as manual
work. Natural landmarks retain the eight-structure / 220-volume budget.
Settlement budgets allow meaningful
density while remaining bounded: **16 / 800** for towns, **32 / 1200** for cities
and **21 / 1100** for castles (structures / generated volumes). Linked floor-map
budgets are also bounded. Unsuitable or protected sites are skipped.
New layouts and appearances apply on **Generate**, not when reopening an existing
saved map. Lightweight drag ghosts do not rebuild the world's collision solids.
Choosing a family leaves the map unchanged. **Apply palette only** changes
colours; it does not replace the existing castle or other generated structures.
Generation review exposes surface character and moisture only where they are
currently calibrated. For outdoor biome generation, **Generate into** chooses whether
to replace the current map or add a named separate location. The replacement
warning is shown unless disabled in this browser; replacing a planned interior
always requires the whole-interior destination choice described below. Outside
that confirmed replacement, generation refuses to
remove another saved map or connection. Progress, success and the actual failure reason appear directly
beside **Generate**. Rejected replacements retain the previous terrain, creature
positions and seed.
Full geometry is rebuilt on commit, not on every pointer event.
Idle floor rendering reuses its meshes and map geometry; actor-only checkpoints
do not invalidate that geometry cache. This does not guarantee a particular frame
rate on software rendering.
Movement queries use five-foot footprint buckets to find candidate volumes and
solid fragments before running the same exact geometry checks. Each range search
reuses support results and skips already-approved states before clearance work;
this avoids main-thread input stalls on larger settlements without changing
movement costs, animation speeds, collision or cross-map falling.
Stair anchors outside the reachable movement horizon are skipped, and cross-map
support searches run only when nearby foreign geometry can supersede local
support. More complex castle variants retain the same navigation safety rules.

#### Planned connected interiors (preview)

For Underground, Castle and Settlement variants, the generation review offers
**Room layout: Automatic / Manual**, with no Classic or scenery-source selector.
Automatic is available for cave and Dungeon plans; building layouts are
Manual-only until the native automatic-building rollout is ready.
Choose the grid size, floor count, per-floor room or chamber counts
for automatic generation, and the available dressing density. Manual mode
opens a DM-only planner before generation; drag to draw, move or resize rooms
on its five-foot grid, select floors in the sidebar to see the next lower floor
as a ghost, and right-click opposite walls to connect them. The grid fits the
window; use the zoom buttons and Shift-drag or middle-drag to pan. Room counts
are shown only for automatic plans. Under **Floor size**, choose a shared size
or customize each floor; the planner's **Floor size** button can change the
selected floor later without clipping rooms. A larger lower-floor ghost remains
visible outside the current floor. Use **Connect outside** for an entrance.
Choose **Box** or **Circle** when drawing. Boxes that overlap or share an edge
join into one room; corner-only contact stays separate. Circular pieces must
overlap enough to leave a walkable opening. Normal views show the room
footprint, including holes in joined shapes; curves are approximated on the
five-foot grid. Select a joined room to resize its
individual pieces, Alt-drag a piece to move it, or use **Remove piece**. Invalid
edits, blocked connections and changes that would overwrite occupied or authored
rooms are refused. Right-click an exposed wall, including a notch or curved
wall, to place a connection.
Use **Biomes** to change a floor's biome or override it for a selected room;
rooms without an override inherit their floor's biome. The initial choice is the
biome selected in the generation review. Hearthfold applies to supported cavern
scenery and constructed-room walls; Dungeon rooms also use Hearthfold floors and
loose scenery. Newly generated constructed rooms use Hearthfold torches; other
constructed floors remain built-in. Unavailable Hearthfold access is reported
instead of silently substituting another scenery pack. Existing mixed interiors
retain their previously saved constructed-room appearance until regenerated.
For **Connect floors**, click one square on the upper floor; the closest lower
floor with a room directly beneath it is used, with a warning if floors are
skipped. Choose the downward direction for stairs, spiral stairs or ramps.
All rooms and floors must be connected; a single room also needs an outside
entrance or a portal to another map. New floor connectors align on the same five-foot square; previously
saved offset connectors remain valid. Independent shaft openings cannot overlap,
but a continuous shaft can connect successive floors. For directional flights,
the shared square anchors the upper landing; the lower landing is reached in
the chosen downward direction. Choose the floor
connector for automatic plans. Straight stairs, spiral stairs and ramps need
clear room on both floors; if an aligned connection does not fit, enlarge the
grid or rooms, reduce the room count, or choose another connector. Select a
connection in the sidebar to edit, move or remove it.

Choose **Portal** in the Connections sidebar, then select an entrance and exit
in rooms on any floors. Alternatively, choose **New outside area** or an existing
campaign map and select its destination square. Portals can be bidirectional or
one-way in either direction, including on the same map. When adding a separate
interior, the current map can be a portal destination; it cannot be targeted
while replacing that map or its interior. Portal travel costs only the movement
needed to approach the entrance, checks the destination for obstructions and
occupants, and does not permit sight or targeting into the destination. Select
a portal in the connection list to reverse, move or remove it.

After planning, choose **Replace map** or name and **Add separate location**.
When the active map belongs to an existing planned interior, replacement instead
requires explicit confirmation to replace the entire interior, including its
rooms, contents, creature tokens, connections and portals. Outside maps, other
locations and character sheets are kept; players whose tokens were removed
lose their old viewpoint. Addition leaves the existing interior unchanged.
If the scene changes while the choice is open, confirm again before generating.
External links, shared physical areas or active area effects must be resolved
before replacement. Added rooms and floors in an existing interior can use
different biomes while retaining separate maps.
The preview does not generate a building or castle exterior. Dungeon rooms use
the original modular wall kit, including shaped rooms; settlement and castle rooms
use their building wall and floor palettes. Constructed rooms use torch
dressing. Natural chambers use the original cavern terrain and the selected
biome scenery and asset pack where available. Walls sit outside the drawn
playable footprint; natural chambers use up to two extra rows of rock. Planned
doorways, portals and floor connectors stay accessible. In
**DM menu > Location overview**, browse a
room and choose **Edit layout** to revise it. Edits that would overwrite
creatures or modified room contents are refused.
Saved natural caverns use recipe 7 and planned caverns use recipe 14.
Earlier development recipes and their one-off upgrade control are retired.

Floor connectors use paid travel; controls show up or down from their actual
landings. Access indicators and a minimizable legend appear only for the DM in
top-down view; doors, hatches and access points remain usable without visible
indicators. Without a selected creature, the DM can use an
access point to view its destination, even through a closed or locked door,
without moving creatures or changing the door. Players still need an authorized
character to travel. Ropes transfer instantly, without a climbing animation;
calculate and adjust their movement cost manually. Rope use itself neither spends
nor replenishes movement. New ladders and ropes have lower-floor fixtures;
they and new trap doors have physical upper-floor openings. Closed hatches
support creatures and cannot be opened beneath one or closed across one. Drops
and controlled flight descents check the shaft and landing for blockers and
preserve movement costs. Players are not shown a ground height when the
supporting floor is hidden. Current layouts use connector fixtures version 4;
straight stairs, spiral stairs and ramps have walkable lower-floor surfaces
and upper-floor openings. Straight and spiral stairs have physical supports,
and their upper openings show a depth-compressed, render-only relief of the
staircase so the treads remain visible without widening the hole. It does not
change the physical staircase, sight, movement or support. Player views receive
only the local relief, not the hidden destination.
Use either landing to travel; movement
already spent walking up a flight is not charged a second time. Cloud player
views follow their assigned creature between floors, including after a reconnect.

Through open planned doorways, passages and new floor openings, players see
host-filtered terrain, visible scenery and visible creatures across connected
rooms. Partially obscured scenery is clipped to the authorized view. Creatures use
their native models, including flying and climbing poses,
and can be selected for host-validated direct targeted actions. Players can
zoom out to see authorized connected areas while the camera follows their character.
Each opening and obstruction clips the view; closed doors, invisible creatures
and views for blinded observers remain hidden. Extremely complex views are
refused rather than published incompletely. Area effects can reach connected
rooms along straight paths through open passages. Effects can originate on
visible connected-room floors, and lasting effects can move between visible
floors within their allowed range. The host checks destinations without exposing
hidden rooms; corner spreading, movement paths and triggered effects still require
manual resolution. For
older rooms, the DM must reopen and save each room to capture scenery visibility
metadata. The host processes protected models in memory to calculate visibility;
players load encrypted models through the existing authorized asset provider.

## Creature menus and character sheets

Left- or right-click a creature and choose **Character Sheet** to open its sheet
inside the app. Use **Pop out** in the sheet title bar to move the sheets to a
separate browser window, which you can drag to another monitor.

**Emotes** opens a single outer ring with all 26 named gestures, dances and
poses. Hover or focus an icon for its name. Wave, Rumba Dance, Fancy Pose,
Dynamic Pose and the theatrical Defeated pose are available alongside gestures such as Celebrate,
Rock/Paper/Scissors and Fold Arms. Seated or prop-dependent emotes are
motion-only previews: they do not supply a chair, cup, torch, lantern, phone
or railing. No emote changes HP, position, equipment, or conditions.
Random Idle and combat, action and traversal previews are not wheel choices.

**Statuses** opens one ring of ten toggles. A checkmark means the condition
is active. Select a status to apply or remove it; the ring stays open and
changes the checkmark only once the save succeeds. The sheet reflects the
same conditions. The DM can edit placed creatures. Players can edit only
their active assigned creature in free play or on its own turn. Removing
**Prone** uses the normal Stand Up rules and movement cost, not a free reset.

A small, still badge beside a creature's feet (on its portrait rim in overhead
view) uses the same icons as the Statuses menu. It shows the first visible
condition and `+N` for any others. Hover over or select the creature to read
their names. No badge appears when there is nothing to show. The DM and
assigned player see sheet conditions; other players see only publicly shown
Prone, never a count of private conditions.

Applicable **Take flight**, **Raise**, **Lower** and **Drop** controls stay
on the main wheel.

The Knight (Mixamo's **Knight D Pelegrini**), Mutant, Female Archer
(**Erika Archer**), Armored Knight (**Paladin J Nordstrom**) and Zombie
(**Yaku J Ignite**) use the same one-square footprint, movement settings, wall
climbing, ledge hangs and falling rules as Mannequin. They are appearances, not
separate movement implementations. App labels describe appearances; source names
remain provenance metadata.

Female and male Elf and Orc appearances and the Imp and Puglin are also
selectable. Their appearance is independent of the sheet's ancestry field. They
require an authorized protected-asset provider with the
`quaternius-character-v1` key; unavailable access is reported before placement.

Zombie is the undead **Yaku J Ignite** appearance previously labeled Monk.
Its legacy creature ID is preserved for saved boards; automatic token names
refresh to Zombie when a board is saved or reopened. Custom names and saved
character names are retained. This appearance label is independent of the
**Monk** character-sheet class.

Emotes require a stationary creature on the ground. They cannot interrupt a
route, climb, furniture pose or fall. Additional clips load on first use;
unavailable actions report the reason. Combat, draw/stow, movement and
furniture still play their own animations during gameplay.

### Chairs and beds

Select a creature, then click a chair or bed as its movement destination.
Flat and layered maps retain the specific furniture floor anchor, including
separate pieces sharing one grid cell.
Creatures approach chairs from the front before sitting down. Regular beds and
lower bunks use a side-entry sequence: sit on the edge, swing the legs onto the
mattress, and lie down before **Sleeping Idle**. Upper bunks use the ladder and
animate moving onto the mattress.

Moving again plays the stand-up/get-out sequence before walking. Beds can use
the opposite side when the requested route has a clear, supported exit; upper
bunks also require headroom. Turning does not release a seated or sleeping pose.
Departure ignores only the resting furniture's own measured collision bounds;
other furnishings, walls and occupants remain checked.
Full-body manual actions require the creature to move and stand first.
Removing the furniture releases the pose.
Direct placement or restoring a saved creature applies the resting pose without
playing an entry sequence from inside the furniture.

Supported Hearthfold furniture includes cottage and padded chairs, bar stools,
settles, officer chairs, single/double beds and both mattresses of bunk beds.
When both bunks are free, choose **Lower bunk**, **Upper bunk**, or **Cancel**.
When one is occupied or reserved by an approaching creature, the remaining bunk
is selected automatically. A full bunk bed rejects another destination.
Different bunk assignments allow two resting creatures to use the bed's grid
cell; ordinary movement still respects other occupants. The selected mattress
is saved with each creature and restored without replaying its entry animation.

Furniture is an interaction endpoint, not a shortcut through other furniture;
other structure blockers are unchanged. In the physical movement preview, target
the actual furniture rather than its whole grid cell. Nearby floor stops remain
ordinary walking destinations, even when two chairs share a grid cell.
Walking finishes at a supported, clear standing approach; the saved resting pose
uses the chair, bed or selected bunk's registered floor anchor.
Getting up completes before the next route is planned from the standing position;
it does not automatically reseat a creature still in the same grid cell.
Physical furniture routes target the exact floor anchor, without requiring enough
movement to reach a more distant grid centre. A rejected departure preserves the
saved resting pose.
Normal route reachability, occupied cells and movement allowances still apply.
Furniture entry/exit remains visual only: no rest, healing, Prone condition,
extra movement cost or new traversal ability. Clips load on first use; movement
stays queued until loading finishes and uses the latest requested destination.
A failed load is reported. Stationary creatures regain their saved furniture pose
after loading; unfinished movement and entry/exit animations are never resumed.

**Add & equip** in the Compendium puts a weapon on the sprite as soon as the
character change is saved; **Add** alone only puts it in inventory. A longsword
on the back and a dagger on the hip are both visible. Equipping a spear in the
back slot unequips the longsword without deleting it. **Weapon to draw** in the
Equipment section sets the default: **Automatic** uses the first equipped
weapon in inventory order, or you can save a preference. With several weapons
equipped, **Draw weapon** lists their names and slots, marks the default, and
lets you choose a drawable weapon without changing that preference. A lone
drawable weapon needs no prompt. Choosing a different back-mounted weapon
plays its supported draw and stow animations just like drawing the default.
**Stow weapon** puts that weapon away before showing the default again.
Hip weapons and bows switch mounts without a carry animation. Hearthfold
humanoids also switch directly between their own hand and belt or back joints;
their native movement clips are not replaced. Reopening
a campaign restores the saved mount without replaying a draw. Only one weapon
can be in hand.

All 36 base weapons in the 2014 Compendium and all 38 in 2024 have sprite
visuals. Sprites use protected Hearthfold models for 26 types, including distinct long and
short swords, daggers, axes, spears, polearms, hammers, maces, staves, bows and
crossbows. A stowed dagger sits against the right rear of the belt, behind the
resting arm, with its tip angled back along the thigh. Enhanced items share
the base weapon's appearance. Blowgun, club, dart, greatclub, morningstar,
rapier, sickle, sling, trident, whip, and the 2024 musket and pistol use
original low-poly props that do not need a protected art pack. They are not
fallbacks for protected models; those still require authorized Hearthfold access.

Successful standing, grounded weapon attacks and spells also play the matching
visual action after their rules and resource costs are committed. Unarmed
strikes use a kick whenever any weapon is equipped; punches are reserved for
weaponless combatants. A carried but unequipped weapon does not count.
Previously committed left-hand strikes remain compatible with saved/shared
playback, but are no longer chosen for new armed unarmed attacks.
Occupied arms retain their entering guard. Equipment and unarmed attack costs/damage
do not change, and the chosen motion is committed once for shared playback.
Compatible one-handed sword and axe appearances
use a four-variant pool: complete UAL1 `Sword_Attack` and
`Sword_Attack_Standing` cycles plus distinct UAL2 B/C cuts with authored
recovery. Modular cuts blend into their opening poses while their strike
clocks remain paused, then play the complete strike; the transition no longer
consumes the opening attack frames. Short blades (daggers and handaxes) use the
stepping cycle rather than translating a standing attack across the floor.
The generic Sword Strike
preview also uses the complete standing cycle. The incompatible UAL2 A cut
remains readable for saved visuals but is not selected automatically.
Each committed use saves one variant, avoids the
previous variant when alternatives exist, and shares that exact choice with
players; duplicate requests and reopening do not choose it again. Other melee
weapons retain the generic strike, ranged weapons use a generic ranged gesture,
and spells use Quick Spell. A weapon's first configured mode wins when any
candidate is viable in that mode, so an adjacent melee target takes precedence
over an earlier distant thrown candidate for a dagger. Explicit thrown modes
remain selectable and still use the generic ranged presentation; dedicated
throw/projectile animation remains future work.
These are presentation only; the chosen displayed weapon does not change which
attack is used.

While combat is active, all eligible humanoid sprites on the map use a
weapon/class-appropriate ready guard, not just the creature taking its turn.
Selected equipment takes precedence: melee, two-handed, ranged and shield
profiles are available. Empty-handed casters wait in a neutral, hands-down
stance and raise their hands when they cast; other unarmed creatures use a
fighting guard. Attacks and hit reactions return to
that guard. Ending a turn does not relax the map; ending combat does.
Movement, prone recovery, furniture and flight keep their own pose handling.
The visible weapon hand also uses an authored, retargeted finger grip outside
combat; empty hands retain their animation and unequipping restores it.
The handle is centred on its actual mesh cross-section and fitted into the
posed hand's grasp cavity, outside the palm volume with opposing skin contact.
Handle girth is fitted separately from blade length, including for daggers.
Only handle geometry is adjusted: blade/axe/pick heads retain their authored
width, and a minimum useful shaft size prevents needle-thin weapon silhouettes.
These are visual poses, not the Ready action or an AC/resource bonus.
Guard/model availability are separate: this does not add missing weapon models.
Dedicated combat-entry/draw and exit sequences remain tracked in the TODO.

Single-target, single-strike blade and supported unarmed attacks retain the kept natural d20 and
compare the attack total against the target's current effective AC. Natural 1
misses, natural 20 hits, and ties hit. An available Shield spell, custom defensive
reaction or readied decision can leave a hit pending. The defender's sheet then
offers **React or Pass**; the strike waits rather than playing premature contact.
An attention-catching reaction popout also opens automatically for the assigned
target owner and the DM, including player-owned targets, without opening the
target's sheet. The popout confirms the reaction and any spell slot directly.
Later/Escape only snoozes the popout; the pending-reaction button reopens it.
It closes when another controller resolves the same decision. Owners of multiple
characters are notified for an eligible target even when observing another
character; control changes to that defender only after they confirm a choice,
through the existing observer authorization.
Confirming Shield pays its normal Reaction and spell-slot/resource cost, adds
non-stacking +5 effective AC, updates the sheet and finalizes against that AC.
The bonus expires when the caster starts their next turn, or can be ended early
without refunding resources. Higher slots do not increase the bonus. Passing
spends no Reaction or movement; unsupported defensive effects must be resolved
manually before passing. Irrelevant reaction spells such as Counterspell do not
delay a weapon hit.
Finalization reuses the original kept roll and selected animation, persists one
outcome and shares one final strike across clients/retries. Resolve the decision
before moving, advancing turns or making another attack. Finalized defensive
exchanges are not reversible with action Undo; manual DM corrections remain
available afterward. Apply damage and HP changes manually, including Shield's
protection against Magic Missile.
Removing a participant cancels the unplayed exchange explicitly in history,
without inventing a hit/miss or leaving the decision window stuck.
For supported adjacent, standing, grounded hits, the displayed cutting edge or
actual striking hand/foot skin is aligned to the target's posed skin using a bounded, clearance-checked visual
lunge/turn. The authored impact pose is rendered even at uneven frame rates,
then a trimmed hit reaction begins. Neither canonical placement/facing nor
movement or Reaction resources change. Misses receive no paired hit reaction.
The reviewed blade and unarmed variants can pair a confirmed ordinary miss
with stationary, height-matched evasion. Compatible one-handed sword attacks
also draw from three light cuts with authored recoveries when the attacking
weapon and displayed weapon are both swords. Greatswords, greataxes and the
explicit two-handed battleaxe option use the authored one-handed heavy visuals
for now. The full cuts and recoveries play before returning to guard; weapon
grip requirements and damage are unchanged.
Weaponless strikes can use a hook; armed unarmed strikes still use a kick.
Avoidance is selected only below the known base/Dexterity threshold.
When an equipped shield accounts for the miss, the blade stops against it
and recoils. A miss caused by an active Shield spell can stop at a brief
ward instead. Armor-only and unattributed misses use checked whiffs.
Natural ones, incapacitated/prone/restrained/grappled defenders and zero walking
speed never invent an active dodge; supported standing misses can instead use a
checked attacker whiff while the target remains still. The stationary intent and
nominal attack profile are committed once, saved and shared. A deterministic
planner fits a lean and torso turn away from the incoming swing for a higher
threat, with a small knee bend and planted feet, or an in-place hop for a
lower sweep. Both are fitted to the actual weapon and defender proportions. The hop uses a
whole-body takeoff, tuck and landing, temporarily leaving the entering guard
before blending back to it.
Both actors use one timeline; the actual weapon or striking-limb sweep must clear the posed skin
by at least 0.02 tile throughout. Posed bounds filter out distant skin triangles
before exact intersection tests. Misses aim close past the body rather than
forcing a hit trajectory and then requiring a large escape. The defender's
horizontal anchor never moves: sway feet remain planted, hops have only cosmetic
vertical height, and neither uses a sidestep or walk-back. Supported floor/body
space and headroom are checked, including a fresh space check before playback
starts. Canonical placement, AC, movement, Reaction,
damage and HP remain unchanged.
An unsafe or stale pair reports unavailable instead of playing false contact.
Posed skin snapshots refresh skeletal bind matrices after relocation, so all
reviewed hit variants can align and trigger their timed reaction on the real map
rather than aiming at stale body coordinates.
For complete cycles, alignment waits through planted anticipation, moves during
the authored step, holds through the post-strike plant and returns during
recovery footwork rather than continuously sliding throughout the animation.
The stepping cycle's lower-body return retraces its working approach; upper-body
recovery continues forward. This avoids driving the body backward against
forward-travelling recovery feet. These are retargeted playback adaptations;
the original animation assets remain unchanged.
Connected punches use the reviewed authored lower-body approach, the complete
punch at the reached stance, and the same step reversed for recovery. The body
finishes approaching before the fist strikes. Impact markers are measured from
the real limb extension, and the defender flinches at the exact contact frame.
Unpaired misses keep the in-place strike and never borrow a hit lunge or hit reaction.
Targeting rings/range outlines use depth-tested indicators beneath creature
artwork, not foreground overlays; airborne/projection heights are retained.
Supported single-target bow shots, throws and ranged spell attacks release
a visible projectile on the authored action. A hit flinches when the
projectile reaches the target; a miss goes clear or meets a shield/ward.
Touch spell attacks use measured adjacent hand contact. Supported casts hold the
confirmed aim through the animation, even if saving throws delay it. As with
weapon combat, the sprite keeps that visible heading until movement, a deliberate
turn, or a new committed aim; the saved facing is unchanged. Spell hits recoil
away from the incoming spell. Fireball and other supported bursts push the reaction
out from the blast center; a target at the center braces in place.

For reviewed damaging save spells, assigned players roll their own saves and
the DM rolls for NPCs and unassigned characters with linked sheets. Unlinked
sprites still need manual saves. The cast and turn wait for any
outstanding saves, including after reload. On a full hit the defender absorbs the
impact through the hips and knees and may take a short catch step inside the
square. If the step cannot fit, both feet stay planted. Half-damage hits use a
lighter planted recoil. A no-damage Dexterity save can show a stationary dodge.
A shield or ward only blocks spells that it
actually stopped. Edit damage immunities under **Core > Damage immunities**;
full immunity to the spell's damage skips its hit reaction and any save that
only affects the damage. Damage, HP and conditions still need manual application.
Complex spells and later
damage from lingering areas remain manual unless a supported control is shown.
Unsustained casters still return to their neutral combat idle. Shove shows
the grounded attempt only; the contest/save and any push or prone result
remain manual, as do damage and HP.
AC-0 training targets still do not flinch on natural-1 misses; ordinary
confirmed hits receive their hit reaction.
Animations do not run for cancelled, failed or retried uses and are not yet
available for prone or airborne attacks.
Restart an already running local host and reload its clients after this update
so both sides load the new command registrations.
Automatic animation playback checks pose availability first; an unavailable
grounded animation is reported in the sheet without turning a valid airborne
spell cast into a rendering error or ending inherent flight.
Authorized players see visible
creatures' weapon appearances and committed animations without receiving their
private inventories.

Adding another compatible character or action requires an asset and one catalog
entry, not another creature class or command switch. See the
[archived import and authoring workflow](./.attic/HANDOFF.md#shared-humanoid-imports-and-action-authoring).

Character sheets share one non-modal window:

- **Pop out** moves all character tabs into a separate browser window without
  starting another game. Edits, rolls, combat controls and map selection stay
  connected to the original game. Keep the game page open while using the pop-out.
  If your browser blocks it, allow pop-ups for this site and try again.
- Resize or move the pop-out using your operating system's window controls.
- Detached attack and spell pop-outs fit the active panel when the browser
  supports resizing. Longer panels scroll within the window. After a cast
  with follow-up dice, the target chooser switches to those rolls. Queued
  attacks still show damage only for confirmed hits after playback. All
  supported physical dice in a damage roll are thrown together, even if an
  expression mixes die sizes. In the 2024 rules, Magic Missile gives each dart
  its own `1d4+1` button labeled with its assigned target. Popout damage still
  throws dice on the board, but its results stay in the combat controls and
  character history instead of replacing the board's **Roll Dice** result.
  **Dock**, or closing the browser window, returns the same sheets to the game
  with their tabs and previous in-app size and position. Reopening Character Sheet
  from the map focuses an existing pop-out rather than opening another one.
- Inside the game, drag the title bar to move it, and the bottom-right handle to resize it.
  The map remains interactive around the window.
- In-app **− (Minimize)** collapses it to a movable title bar. **□ (Restore)** brings back
  its tabs and previous full size. The collapsed height fits the actual themed
  title bar and borders, and stays within the viewport when styles change.
- Selecting creatures while minimized updates the selected sheet but leaves the
  window collapsed. Choosing **Character Sheet** from a creature menu restores it.
- Each creature gets its own tab. Selecting a creature on the map creates or
  selects its tab **while the sheet window is open**. Selecting a sheet tab
  also selects its creature on the map, including when navigating tabs with
  the keyboard.
- Selecting a tab centers the camera on that creature's current position,
  including its terrain height, without changing zoom or viewing angle.
  This is a one-time recenter, not automatic following. Map-to-tab synchronization
  does not pan the camera; click the active tab to recenter again.
- **× (Close)** hides the window without losing its tabs, size, or position.
  In a pop-out, this sheet button also closes the browser window and leaves the
  returned in-app sheets hidden; closing the native browser window returns them visibly.
  Selecting creatures does not reopen a closed window; use Character Sheet again.
- The `x` on a tab closes just that sheet. Deleting a creature also removes its tab.
- Each tab includes the selected campaign's character sheet and a health bar. **Core** holds
  editable speed and concise labelled controls without inline help, with stacked
  fall-protection checkboxes; **Combat** shows remaining movement with a progress bar.
  Pace/style controls stay available across sections. The **Compendium** has its own sidebar tab.
  Character records persist locally; the board, token links and window layout
  do not yet persist across page reloads.

The first creature of a type is initially unnumbered. Placing a second gives
them names such as **Mannequin 1** and **Mannequin 2**, including in existing sheet
tabs and the creature menu. Further copies increment the number independently
for each creature type; deleted numbers are not reused during the app session.

Open any creature's sheet and its **Character settings** gear to find
**Character images**. Upload or remove a **Token portrait (headshot)** and,
optionally, separate **Character artwork (full body)**. JPEG, PNG and WebP
uploads under 10 MB are resized locally: portraits are center-cropped to a
square up to 512 pixels, while artwork retains its proportions up to 1024 pixels
on its longest side. Prepared images are saved as JPEGs with a white background
for transparency. The portrait appears on tactical tokens and the sheet's
information card; artwork appears on **Bio & notes**. Every token linked to
the same saved character shares its images. No upload goes to an image server.

### Campaigns and rulesets

Startup always opens the **Create / Open Campaign** picker. A campaign needs a
name and an explicit choice of **2014 / SRD 5.1** or **2024 / SRD 5.2.1**.
That choice is immutable: it selects separate rule implementations and physically
separate resource databases, not a filter over a mixed catalog.

- Characters, rest resources, custom abilities and play layouts belong to one
  campaign. There is no global character library. Reuse a character by explicitly
  exporting/importing a same-ruleset copy; cross-edition conversion is not provided.
- Core SRD content is always enabled. Compatible optional packs are opt-in.
  Use **Sources & settings** beside a saved campaign to rename it or change enabled
  sources. Disabling a source prevents new additions without removing owned
  content, changing its source pin or breaking its Favorites.
- Each campaign automatically saves its board: working terrain heights, biome and
  placed flora, creatures and character links, names, facing, movement settings,
  selection and camera. **Saving... / Saved** above the board reports acknowledged
  local storage; errors remain visible with a retry control.
  Routine saves follow actual saved-state changes, not unrelated clicks or
  typing. Edits are grouped after **2 seconds of quiet**, with a **10-second
  maximum wait** during continuous activity. Short moves save after completion;
  longer moves also save their last safe position and matching movement costs
  at that deadline, rather than writing at every waypoint. Safe checkpoints
  remain in memory for interruption and recovery. The status shows
  **Waiting for the current action to finish...** while the latest action is not
  yet saved. Explicit campaign changes wait for completion too. Character
  resources, fall damage and their scene/turn state still commit atomically; those
  transactions are not postponed or split apart.
- Creature and saved-character names are shared. Click the standalone name above
  the sheet to edit it directly, without a visible text box. **Enter** or leaving
  the title saves; **Escape** cancels. The title and tabs are the only name
  displays on the normal sheet, including Combat and Non-combat.
  Linked creatures and sheet tabs update together. Naming does not use a radial
  menu or native prompt. Placing another copy does not overwrite a linked name.
- The **gear** beside the title opens **Character settings**: Saved character,
  New, Export JSON, Import JSON, Delete and the Compendium shortcut. These controls
  are hidden during normal play. Escape or Close hides the settings again;
  errors remain visible even when settings are closed.
- A single **character information** card groups Class, Level, Ancestry, Background
  and Alignment on every sheet page. Values use plain-text styling; Level and the
  descriptive values remain directly editable. Enter or leaving a field saves,
  while Escape restores its saved value. Class is display-only in this card.
  The manual class dropdown now lives in **Core > Class selection (temporary)**;
  a future character builder/charactermancer will replace that control.
- **Initiative** is a smaller roll card beside the character information, separate
  from the grouped AC, proficiency and passive-perception cards. On narrow sheets
  it moves below the information card. Its modifier and roll behavior are unchanged.
- Reopening restores the last acknowledged safe checkpoint, including a stable
  wall climb or ledge hang, rather than replaying an interrupted animation.
  While the tab is running and storage is healthy, routine changes reach a
  checkpoint within 10 seconds, including during long moves. Force-closing can
  still lose changes that have not yet been acknowledged; storage failures remain
  visible rather than reporting a successful save.
  Active combat resumes its turn, remaining movement/actions/attacks and completed
  character roll history. Unfinished dice requests are not replayed or charged.
  Undo receipts, open sheet tabs, window positions and transient visual animations
  remain session-local.
- **Campaigns** above the board saves before returning to the picker. Each campaign
  restores its own board; a new campaign starts blank. Do not force-close while
  **Saving...** or after a save error if you need the latest unacknowledged edits.
- Campaign **Export** / **Import campaign backup** includes settings and complete
  character and board state, including committed combat/history, but not the large
  bundled catalogs. Version-2 backups include the scene; older version-1 campaign
  backups remain importable without a board. Import creates a separate campaign
  and validates its edition, resource versions, characters and scene references.
- Campaign data is stored by the local host in SQLite. Clearing browser data
  removes catalog caches and any unmigrated browser-only campaigns, not host saves.
  No online account or multiplayer synchronization is introduced.

### Character data and compendium

Opening an unlinked creature's sheet creates a saved character. Edit its name,
single class/level, abilities, HP, proficiencies and notes; committed field
changes save automatically. In the sheet's gear menu, **Saved character** loads an
existing record onto the current creature. **New** starts another record without
deleting the old one. Linking a sheet shares its name without changing the
current token's appearance.

In **Characters**, the DM can search all campaign characters, create or import
an unplaced record, and open its sheet without making a new token. Players see
only their assigned records; opening a sheet never changes their active observer.

- Expand the card and choose **Place**, then click a supported floor, or drag
  the card onto the board.
  Occupied or blocked cells are rejected, not replaced. Retrieval reuses the saved
  character ID, HP, equipment, spells and sheet layouts.
- If an unplaced character has no saved model, choose **Creature type** on
  its DM card to enable **Place** and dragging. This saves the model on the
  existing sheet without placing a token or changing the portrait. An
  unavailable protected model still requires access to that model.
- Already-placed characters offer **Open sheet** and **Focus**, reusing the
  existing actor rather than copying or teleporting it.
- Unplaced sheets edit saved character data, not world movement, targeting,
  standing, rolls, rests or combat actions. Place the character to use those controls.
- **Creature type** sets the saved appearance when creating a character.
  **Remove from map** saves the current sprite's model if the character lacks a
  saved appearance. It never replaces an existing choice. An unplaced record with
  no saved appearance cannot use **Place**; neither its portrait nor the current
  palette selection supplies a model.

The **System Reference Document (SRD)** is published, reusable D&D rules content,
not the complete paid rulebooks. The local **2014 SRD** compendium contains
**319 spells and 746 equipment/magic-item entries**, including generated +1/+2/+3
equipment variants. Its expanded core has **2,025 entries** including reference
creatures, ancestry, backgrounds, feats, classes, features, conditions and rules.
The separate **2024 core has 2,296 entries**, including **339 spells and 1,095
equipment/magic-item entries**. Reference categories do not pretend to automate
character creation or monster placement.

There are **16 bundled source packs / 8,950 entries across both editions**, with
14 optional compatible 2014 packs. Alternate systems, including Advanced 5e and
Black Flag, are excluded. Open5e's current `open5e-2024` fixtures still reference
its 2014 document, so that pack is deliberately not relabeled as 2024 content;
no validated supplemental 2024 pack is bundled yet.

Open the **Compendium** sidebar tab to browse without opening a sheet. Search
names or descriptions, filter resource categories, and open **Details** for rules and
automation coverage. **Add to** defaults to the selected creature and also lets
you choose a saved character. Add confirms its destination without forcing the
sheet open. Dragging onto an open sheet uses that sheet as the destination.
Equipment/spell **Details** buttons on the sheet open the same sidebar entry.

- Items enter inventory without applying equipped bonuses. **Equip**, **Add &
  equip**, or the equip drop area activates supported calculations. Equipping
  another suit of armor or shield replaces the previous equipped one.
- Required **attunement** is separate from equipping, with a three-item limit.
  Supported effects include Ring/Cloak of Protection, Gauntlets of Ogre Power,
  Headband of Intellect and unarmored/unshielded Bracers of Defense. Identical
  effects do not double-stack; effective ability changes preserve base scores.
- AC, ability modifiers, proficiency, saves, skills/expertise, initiative,
  passive Perception and equipped weapon attack/damage values update from the
  supported data. Weapon proficiency can be overridden manually.
- Armor Details show AC, Dexterity handling/caps, minimum Strength and Stealth
  disadvantage when applicable; shields show their AC bonus. Conditional
  restrictions shown in the text are not all automatically enforced.
- Added spells enter the spellbook without spending slots. Prepare them when
  required, choose a cast level, then **Cast / use slot** to consume a remaining
  slot and track concentration. Casting values, supported upcast/cantrip damage
  and class spell-slot progression are calculated. Concentration can be ended
  explicitly; **Long rest** restores HP/slots and clears concentration.
- Roll buttons use the shared dice system and record character-sheet history.
  With 3D enabled, single
  d4/d6/d8/d10/d12/d20 rolls use the selected player color when the 3D renderer
  is available. Authorized player commands can carry multiple physical dice in
  the same roll. Rolling damage does not cast a spell or spend another slot.
  Personal choice and the DM campaign override select physical or digital
  resolution without changing modifiers, costs, retries or Undo.
- **Reference** labels mean inventory/rules text only, not automated effects.
  Reviewed targeting profiles automate selection and projectile attack rolls,
  not hits, damage, saves or effect application. Unreviewed spells explicitly
  require manual targeting or a configured profile. Prepared-spell limits, armor proficiency
  restrictions, ammunition, charges and conditional rules are not enforced.

This is a first version, not a complete 5e rules engine. Common class costs and
rest recovery are tracked, but ability effects, most conditional class/subclass
rules, multiclassing, feats and guided level-ups are not automated.
Changing level updates proficiency and slots, not max HP or feature choices.

### Combat and Non-combat play

**Core** remains the configuration page. The two play tabs use a compact identity
header and read-only check/save buttons instead of editable ability boxes.

- **Combat:** choose **Start combat** on the turn tracker, a slim bar at the top of
  the board above the DM menu, pick the combatants (creatures on the viewed map
  start selected) and roll initiative from each character sheet. **Roll NPCs**
  rolls every unrolled NPC on the viewed map digitally. Turn 1 starts once everyone
  has a value; **End Turn** or **Next turn** then starts the next combatant in
  initiative order, skipping NPCs at 0 HP. **Manage** edits values, swaps exact
  ties and adds or removes combatants; **Take turn now** on a sheet starts a turn
  out of order. On the board, the creature whose turn it is stands in a slowly turning
  white segmented ring, outside the gold selection ring, so the active creature is
  easy to spot even when another creature is selected. Both rings fit the creature's
  resting feet or body base, not its wingspan, tail, or equipment. Target, spell-recipient,
  flight, and burrow markers use the same fit. The rings stay steady during animation
  and resize with the creature; occupied squares, reach, and spell areas do not change.
  The tracker's **-** button
  minimizes it to the round, whose turn it is and **Next turn**; the choice is
  remembered. When the side panels leave little
  room, the order moves to a second row and **Manage** and **End combat** fold
  behind **...**; when there is no room at the top, the tracker and DM menu move to
  the bottom edge together. Players see the order and current
  turn for creatures they can see, without initiative values, and the bar is
  highlighted when they need to roll or act. Without a tracker, **Start Turn**
  still runs a manual turn. **End combat** removes turn enforcement without
  restoring persistent spell slots or limited uses.
- Eligible combatants draw their carried weapons when turns begin, not
  during initiative setup if the campaign uses a turn tracker. Ending combat
  puts those weapons away after the last released attacks. In free play,
  draw before attacking and stow when finished. Swords, bows and long weapons
  ride on the back; daggers and handaxes ride at the hip. Unarmed, spell and
  unsupported weapon attacks keep their existing rules.
- Actions, bonus actions, reactions and remaining attacks have separate budgets.
  **Action** choices are grouped into vertically stacked **Attacks**, **Spells**
  and **Other actions**. Spell attacks stay under Spells; weapon attacks,
  unarmed strikes, Grapple and Shove appear under Attacks. Empty categories are hidden.
  Choice cards use responsive columns within each section/category, returning to
  one column when narrow. **Bonus actions** and **Reactions**
  are flat lists without nested categories; the generic **Use a reaction** choice
  is omitted. Favorites has its own row, with NPC legendary actions and recharge
  checks above Actions. At the section level, only saving throw, skill and ability
  check panels sit side by side, with a single-column list inside each panel.
  The **Bonus actions** section remains visible even if this character has no
  available bonus-action abilities, and explains when its budget is spent.
  It follows Action in the default layout; saved custom section ordering is retained.
  **Attacks left** includes the attacks available if you spend your remaining
  actions on attacking, plus attacks left in an Attack action already started.
  It starts at the class/level count (or manual override), decreases as attacks
  are used, and drops when an action is spent on something else. Additional
  actions such as Action Surge contribute additional possible attacks; bonus
  attacks and reactions are separate. The action is not spent until you attack.
  Spent ordinary choices disappear; NPC abilities stay visible but disabled.
  Supported base-class **Extra Attack** leaves the
  remaining attacks available without reopening other action choices; **Finish
  attack action** explicitly forfeits those attacks.
- Consecutive grid moves share one allowance, using the actual navigation and
  traversal costs. **Dash** spends an action and adds the character's speed.
  Walk/Run only changes movement pace. Movement must finish before changing turns.
  Token placement/drag editing remains a manual DM repositioning tool, not a
  charged route.
- **Manual / DM turn corrections** can adjust remaining movement and action
  counts without changing saved speed. Corrections invalidate older Undo entries.
  **Undo last use** refunds tracked costs, not dice results or target effects,
  and cannot refund Dash movement that has already been used.
- Casting uses the spell's action/bonus/reaction timing, preparation and slots.
  The targeting popup's **Cast at level** buttons choose the **spell slot level**
  to expend, not the spell's fixed base level. Only levels with a usable slot are
  shown, with remaining counts. Higher levels update supported projectile counts
  and area sizes before confirmation, plus the committed damage follow-ups. Changing levels spends
  nothing; cantrips explicitly say they use no spell slot.
  A 2014 campaign enforces its bonus-action casting restriction. A 2024 campaign
  instead allows only one expended spell slot per global turn, including off-turn
  reaction casting. Off-turn reactions use their own pool. Longer casting/activation times are
  available only outside combat. Ritual casting is not automated.
- Common class cards use existing resource counters: for example Action Surge,
  Second Wind, Rage, Cunning Action and edition-appropriate Monk Ki/Focus options. Conditions, positioning,
  active effects and assigned spell choices still require manual resolution.
- Under **Core > Custom abilities & attack settings**, create/edit abilities with
  action, bonus, reaction or no-action activation. Use an existing class pool, or
  track separate uses with turn/short-rest/long-rest/game-day/manual resets.
  Override attacks per Attack action for unmodeled features if needed.
  In a 2024 campaign, mark a custom action as **Uses the Magic action** when
  applicable so it cannot use Action Surge's restricted action credit.
- **Non-combat:** checks, saves, useful spells/abilities and carried-item Details,
  without an action budget in free play. Slots and limited uses still apply.
  Switching tabs or saved profiles does not refill an active combat turn.
- Ordinary checks/saves are free; explicit **Hide/Search** options spend their
  declared action. Damage/healing rolls remain in **Recent uses & follow-up
  rolls** after their original options disappear. Applying results is manual.
  Equipment/Spells controls share the same combat costs; spell roll-only buttons
  do not cast or spend another action.
- At 0 HP, normal combat actions and voluntary movement are blocked. The death
  save button only rolls: unconsciousness, stabilization and special exceptions
  remain manual. End combat before taking rests or resetting daily uses.

Pace and Roll use pressed buttons. Style is a dropdown for saved Default/Drunk
animation settings; Roll selects manual Normal/Advantage/Disadvantage and
still combines with automatic targeting modifiers. Neither spends movement or
an action. Creature allegiance, biological type and size are editable only on Core.
Search/Study cards are omitted from the Combat action menu because their checks
are available below. Those ordinary skill rolls remain free; use a Manual / DM
action correction if a check represents a Search or Study action. Tactical Hide
and class bonus-action options remain tracked choices.

The live turn ledger is scene memory captured in acknowledged campaign checkpoints.
Reopening a campaign restores committed budgets, history, token links and board edits,
never an in-flight selection or unfinished dice roll. Character-only backups carry
custom abilities and rest-limited usage, not a board encounter.

2024 automation also uses the revised Action Surge restriction, target-save/DC
Grapple and Shove workflows, Martial Arts dice and independent bonus strikes,
level-10 Flurry credits, Paladin bonus-action features/Channel Divinity, class
resource recovery and level-1 Paladin/Ranger spell slots. Weapon Mastery and
unimplemented conditional effects remain explicitly manual/reference-only.

### Attack and spell targeting

On the spatial board, weapon attacks appear only when another viable token is in
range with a clear path. Choose a target before rolling or spending the use. Melee,
reach, thrown and normal/long ranged distances are separate; a dagger's melee and
thrown modes can be selected in the targeting panel. Long range and conscious hostile
creatures within 5 feet impose ranged disadvantage, not a blanket minimum range.
Nearby allies do not impose it. The panel also accounts for tracked Prone, Blinded
and Invisible conditions. Manual advantage/disadvantage combines with these flags.
The close-combat rule applies to ranged **spell attack rolls** such as Fire Bolt
in both editions, regardless of how far away the chosen target is. It does not
penalize a spell's saving throw or Magic Missile's automatic hits. A spell with a
single listed range has no weapon-style normal/long-range penalty.
Grapple and Shove also require another creature in reach and no more than one size
larger; their edition-specific contest/save and outcomes remain manual.

- **Core > Targeting tags:** set each token's Friendly/Hostile/Neutral side,
  biological creature type and size. Untagged tokens default to Neutral, Humanoid
  and Medium; these are not inferred from their appearance. Matching non-neutral
  sides are allies, opposite sides are enemies. Healing profiles prefer allies
  without forbidding otherwise legal healing of enemies.
- **Select targets:** click the creature's visible model, held gear, or overhead
  portrait, or use its panel button. If a connected-room creature is shown only
  as a dot, use the panel button. Repeated-target spells
  let each click allocate another projectile, with a minus button to remove one.
  Allocate all Magic Missile darts, Scorching Ray rays or Eldritch Blast beams
  before confirming. Each attack projectile rolls separately; damage rolls and
  applying the results remain manual. Magic Missile instead shows the allocated
  force darts together from one casting gesture, with no attack rolls. Players
  see only darts aimed at targets visible in their view.
- **Place a spell origin:** weapons and spells still respect total cover. On a
  ground click, the targeting check can use the clear space just above the
  surface to avoid grazing shallow terrain edges. A wall or floor that blocks
  that route still blocks the cast. The area stays centered where you clicked.
- **Applicable choices:** the DM target popout lists only legal creature targets
  for the selected attack/spell mode, grouped as Hostile, Friendly and Neutral.
  Legal long-range targets remain available with their disadvantage warning;
  valid beneficial self targets remain available too. Targets that become invalid
  are removed from the selection with an explanation, without spending the use.
- **Choose casting level:** levelled spells select their slot in this same popup,
  not on the spell card. Existing targets and locked areas are retained while the
  preview updates. If changing level makes an allocation too large or incomplete,
  correct the allocations before Confirm. Cancellation creates no area and spends
  no slot or action. Spellbook roll-only damage follows the last confirmed cast level.
- **Beneficial Fly:** select willing creatures within **Touch (5 feet)**, including
  the caster, and check the willingness confirmation. Allegiance does not establish
  willingness; a willing enemy can be selected with the Any filter. A level 3 cast
  targets one creature, with one additional target per higher slot level.
  Confirmation automatically grants **60-foot flying speed**, without taking off
  or overwriting base flight. Active flight always grants **Hover** protection in
  both editions, including while Prone or unable to move; movement restrictions
  themselves still apply.
  Use **Take flight** on the recipient's radial menu to begin flying.
- **Preview an area:** move the pointer over the board and left-click to lock it.
  Caster-origin cones/lines begin along the creature's actual facing. Point-origin
  cones, lines, cubes and straight walls use two clicks: origin, then direction. The panel shows
  affected creatures and supports chosen exclusions where the spell allows them.
  Point origins can be elevated above terrain. Empty areas are valid casts.
  **Template** buttons choose supported wall/ring/sphere/dome alternatives before
  confirmation. Mass Cure Wounds and Slow require excluding creatures until their
  recipient limit is satisfied. Location/object spells preview a small point marker;
  that marker is not a creature, terrain object or spell damage radius.
- **Confirm / Cancel:** confirmation rechecks current positions, range, cover,
  target counts and resources before committing. Cancel or Escape spends nothing.
  Canceling a later projectile retains every already-completed roll, but does not
  spend the spell slot or action. Right-button camera gestures remain available.
- **Lingering visuals:** Grease, Entangle, Fog Cloud, Darkness and Spirit Guardians
  are joined by Moonbeam, Web, Black Tentacles, Sleet Storm, magical walls and other
  reviewed areas. Only the corresponding
  caster's later turns count, not other creatures' turns or repeated UI refreshes.
  Ice Storm's residual terrain lasts through the end of the next caster turn.
  Following areas move with their caster; fixed areas stay placed. Persistent
  spell geometry and materials are reused as actors move, including recipient
  indicators and following areas. Concentration
  replacement/ending removes the appropriate visuals. Duration expiry also ends
  matching concentration. **End spell** ends concentration and removes its visuals;
  **End area** removes only a visual without refunding the cast or ending concentration.
  Conditions and other mechanical changes remain separate manual controls. Undo removes the new visual and restores
  a concentration area that the undone cast replaced.
- **Move an existing spell:** use **Move** in Active spell effects or its available
  spell-action card. Moonbeam moves up to **60 feet from its previous origin** on
  later turns, costing an Action in 2014 or a Magic action in 2024. This is not a
  new casting: it spends no slot, does not reset duration and respects 2024 Action
  Surge's Magic-action restriction. Flaming Sphere moves up to 30 feet for a Bonus
  action. Arcane Eye, Mage Hand, Unseen Servant and image markers have reviewed
  movement controls with their applicable destination limits. Paths, obstruction
  interactions, conditional endings and triggered attacks/saves/damage remain manual.
  Cancel and failed/stale saves spend nothing; Undo restores the previous position
  and cost. A moved effect cannot be undone after it has ended or otherwise changed.
- **Recipient and location reminders:** Haste, Mage Armor, Bless and similar spells
  track declared token targets without applying statistics or conditions. Purple
  rings follow recipients; point markers track stationary chosen locations.
  **Remove target** corrects reminders after manual saves or early endings, without
  spending another use; removing the last target also ends matching concentration.
  Until-dispelled and special durations remain explicitly manual-ended. Higher-slot
  durations that need individual adjudication are labeled rather than given a
  guessed timer. Outside manually advanced caster turns, no wall-clock timer runs.
- **Fly lifetime:** the active-effects panel lists recipients and the remaining
  **100 caster turns (10 minutes)**. Its cyan rings follow recipients along the ground
  beneath them, aligned with the yellow selection ring instead of rising during flight.
  They remain visible outside portrait-token rims and do not draw through creature visuals.
  Ending/replacing concentration, **End spell**, expiry or Undo removes the
  temporary grant. Duration expiry and End spell also end its concentration.
  An airborne recipient falls through the normal damage/Prone rules unless another
  active flight source can keep it aloft. Natural flight and other casters' Fly
  grants remain intact. Undo restores a replaced concentration grant or area.
- **Creature size:** Enlarge/Reduce offers **Enlarge (double size)** and
  **Reduce (half size)** in either edition. Confirmation resizes only the selected
  creature's model and overhead token, including player views.
  Walking/running animation cadence follows the visible stride length: larger
  creatures take slower cycles and smaller creatures faster cycles at the same
  world speed and movement cost, including remote player playback.
  Ending/replacing concentration, expiry, **End spell**, **Remove target** and Undo
  restore its size without changing its base model or another token sharing its
  character. Resolve saves and space limits manually; the **Object (manual)**
  option only places a duration marker. Grid footprint, size tags, Strength rolls
  and damage are not automated.
- Areas, remaining durations, tags and completed target/roll records survive
  campaign checkpoints and campaign backups. A fixed area may survive caster-token
  removal; use End area when its caster no longer has a token to take turns.

Every bundled **core SRD spell** has an explicit initial-casting profile or a specific
manual explanation. This pass does not expand optional third-party spell packs.

| Core coverage at base spell level | 2014 | 2024 |
| --------------------------------- | ---: | ---: |
| Catalog spells                    |  319 |  339 |
| Structured initial targeting      |  298 |  314 |
| Explicit complex/manual cases     |   21 |   25 |

Manual cases include chained targets (Chain Lightning, conditional Chromatic Orb),
multiple independent origins (Meteor Swarm, Dancing Lights), connected cube layouts
(Fire Storm), combined movable construct attacks (Spiritual Weapon, Arcane Hand/Sword),
mixed transformation modes, remote destinations and bespoke Wish effects. Their
popup explains the missing control instead of presenting a misleading single
template. Major Image's permanent/no-concentration upcasts and Bestow Curse's
level-5+ concentration exceptions also stay explicitly manual.

Supported upcasting and cantrip counts come from the chosen cast level/character level.
Edition differences include
2014 Acid Splash's paired targets versus the 2024 sphere, revised Sleep's smaller
area and concentration, Hold Person's removed upcast spread restriction, Sleet Storm's
changed radius/height, Chill Touch's ranged-to-melee change, revised Holy Aura and
the 2024 conjuration emanations. Classic lances retain their close-range
penalty; Heavy weapons use creature size in 2014 and Strength/Dexterity in 2024.
Magical +1/+2/+3 weapon variants retain their base reach/thrown targeting.

**Core > Targeting configuration** opens static
overrides for other spells/custom abilities: range/minimum range, target/projectile
counts, sight, shape/dimensions, origin, exclusions and duration/expiry. Weapon
mode edits retain other modes; feature overrides can ignore close-quarters or
long-range disadvantage. Reset returns to the campaign's reviewed rules. Static
overrides do not infer future upcasting or subclass/feat mechanics.
For size-changing skills and custom abilities, explicitly configure **Creature
sprite size** to match the description: multiply normal dimensions (for example
`2` or `0.5`), become a specific size, or grow to at least a size without shrinking
larger creatures. Set a caster-turn duration or select manual ending. Fixed sizes
use one doubling/halving per category relative to the token's base size tag;
repeated uses of the same source do not compound. Descriptions are not guessed.
Manual/complex spell profiles have a small targeting **gear** on their play cards; ordinary
weapon and reviewed-spell cards do not carry large configuration buttons.

This is targeting assistance, not complete automatic adjudication. Range uses
five-foot grid diagonals, including altitude; area inclusion uses token feet/center
points rather than full creature volumes. Cover checks use terrain columns and
transformed structure bounds, not doors/openings, partial-cover AC/save bonuses or
other creatures as cover. Confirm boundary cases and large-creature emanation
coverage manually. 2014 Fireball/Fog Cloud corner-spreading coverage is explicitly
flagged for manual confirmation, not simulated propagation. Most lingering areas
are **visual only**. Reviewed difficult-terrain sources additionally affect ground
movement on their targeted map as described under Terrain editing. Areas do not
automatically obscure vision, deal damage, make saves or apply/end conditions.
Spell-wall templates do not create
terrain, collision, physical cover or openings. Summoning markers do not instantiate
creature stat blocks or automate commands; multiple creature positions and counts
remain manual. Later Sunbeam/Call Lightning attacks, automatic cloud drift and
other spell-specific repeated actions remain manual unless a control is shown.
Sleep and other creature-held effects
do not leave a persistent area merely because their conditions have a duration.
Concentration areas follow the owned spell's concentration flag, disappear when
another concentration spell replaces it or concentration is ended, and do not
erase another caster's area or non-concentration zones. Concentration saves after
damage and other mechanical ending conditions still require manual resolution.
Fly's temporary flight grant is mechanical, not just a visual. Other beneficial
spells can select legal targets using reviewed/configured profiles, but their
healing, buffs and conditions still require manual application.

### Arrange play pages and Favorites

On **Combat** or **Non-combat**, choose **Customize layout**:

- Drag a section's handle to move it before another section. Drag card handles
  to reorder cards within their section. **Earlier / Later** buttons provide
  the same controls with the keyboard. Action cards reorder within their
  category; Bonus actions, Reactions and Favorites allow free ordering within
  their respective lists.
- Choose **Favorite**, or drag a card into **Favorites**, to move it there
  without a duplicate in its original section. **Unfavorite** returns it to its
  normal section; dragging it back can also choose its position.
- Play buttons are disabled while customizing. After **Done customizing**, ordinary
  spent choices disappear; NPC abilities remain visible but disabled. Every
  favorite retains its original action/resource cost.
- Arrangements save automatically per saved character, separately for Combat and
  Non-combat. They survive reloads and travel in character backups. Switching
  characters/pages exits customization without resetting a turn.
- **Reset this page** asks for confirmation and clears only that page's order and
  Favorites, never character statistics, resources or the other page.

Health, movement budgets, turn controls and the right-hand history rail stay fixed.
Checks/saves and carried
reference items can also be arranged or favorited; item buttons remain Details,
not automatic item-use effects.

The upper overview, health/recovery, condition, movement/roll controls and turn
tracking stay visible without disclosures. Pace, Style and Roll share a compact
horizontal row, wrapping only when space is narrow.
Lower content sections and categories, Core configuration, inventory, spells,
artwork/notes and history remain collapsible. Closing a section does not reset
its controls, draft, history or costs.
The browser remembers open/closed preferences across updates and reopening; these
personal UI preferences are not character/campaign backup data. Collapsing history
returns its column to the main sheet.
Saving throws, skill checks and ability checks occupy three adjacent columns where
space permits, with one check per row within each column; narrower sheets wrap them.

### Uses and roll history

**Recent uses & follow-up rolls** is a vertical panel on the right of the character
window. It stays visible while the main sheet scrolls and has its own scrollbar.
In narrow windows it stacks above the sheet instead of squeezing the controls.
Each use or standalone roll has its own card, and completed follow-ups are
separated within their use. Character names are omitted from this per-character panel.
Results are compact, such as **Longsword attack: 23**. Hover over the
dotted-underlined total for the actual dice, modifiers and kept advantage/disadvantage
die. Physical/digital source labels are omitted from the tooltip while the stored
roll keeps its original provenance. Totals can also receive keyboard focus and expose
the breakdown to assistive technology. Non-roll uses/messages remain plain text.

- **All rolls** shows the selected saved character's recorded uses and
  character-sheet rolls from this session: attacks, spells, checks/saves,
  damage/healing follow-ups and short-rest Hit Dice. It is not limited to the
  last five/ten entries and does not include unrelated board-dice rolls.
- **This turn** shows entries from the current manual combat turn, including
  off-turn reactions. It does not mean the character's last own turn. Without
  an active combat turn it displays an explicit empty-state message.
- **Clear history** hides this character's existing entries from both filters
  in your browser, even after reloading. New rolls still appear. **Show cleared
  history** brings back hidden entries and their follow-up buttons. Clearing
  does not delete saved rolls or change Undo, actions, or resources.
- Unrolled follow-up buttons remain available on older uses without charging
  another action/resource. A completed attack/damage roll replaces its own button
  inside that use; other unrolled buttons remain. Pending rolls cannot be submitted
  twice, and failed/cancelled rolls can be retried.
  Actual roll records keep their starting turn, rather than being backdated:
  **All** groups them with the use; **This turn** shows later-turn rolls even when
  their original use is outside the filter. Attack follow-ups respect the selected
  advantage/disadvantage mode; damage remains a normal roll. Applying effects is manual.
- A roll finishing after a turn/profile change stays with its original
  character and starting turn. Committed uses are logged once; successful rolls
  from cancelled/uncommitted uses are labeled as rolls, not paid uses.

History remains across End Combat, rests and campaign reopening through scene
autosave; character-only JSON backups do not contain it. Undo marks the use's
costs as undone without deleting the actual roll results.

**Saving and backups:** records live in the local host's campaign database, not
only in browser storage. Reopening its campaign restores
the saved board and character links. To load another record, open the sheet's gear
and choose **Saved character**. **Export JSON** in that same settings panel requests
a file download and also shows the complete,
copyable snapshot; if an embedded host does not offer downloads, save that text
as a `.json` file. Export again after later edits. Version-5 character backups include
the ruleset, required source pins, Hit
Dice, class-resource usage, custom abilities/usage, attack overrides, play layouts
and Favorites, plus optional portraits and character artwork. Character JSON
backups may be up to 4 MB and include the image data, not temporary file links.
**Import JSON** creates a validated same-ruleset copy, preserving
owned instance IDs so layouts remain meaningful. Unscoped legacy backups and
cross-edition conversion are intentionally not supported by the campaign UI.
Clearing browser data does not delete acknowledged host campaigns and characters.
Different browser profiles share host saves when using the same host data
directory. Browser-only legacy data and catalog caches are still origin-specific.

Catalogs are bundled locally and seeded into edition-local IndexedDB databases.
No Roll20 account or runtime rules-provider API is needed.
It is SRD content, not the complete paid PHB/DMG or Roll20 compendiums. Attribution,
licenses, pinned upstream revision and input hashes are retained in
[the source notices](./assets/data/resources/NOTICES.txt), per-pack provenance and
[checksum manifest](./assets/data/resources/manifest.json). Regenerate reviewed
seeds with `npm run resources:sync`; the maintenance tool downloads pinned public
Open5e and 5e-bits source snapshots, not data during play. Review changes and bump
the seed revision before publishing an update; campaigns retain their source
version pins rather than changing mid-adventure. Missing/corrupt data fails visibly.
Unsupported or conditional dice scaling stays manual instead of silently reusing
a lower-level formula. The application's existing Three.js/Cannon CDN imports
are unchanged; this is not desktop packaging or a fully self-contained installer.

### Health

Health is displayed as **current / maximum HP** with a proportional, color-changing
bar and a separate temporary-HP badge. **Damage** and **Heal** open compact amount
controls. Enter final damage after any resistance or other adjustment: temporary
HP is used first, current HP cannot fall below zero, and healing stops at maximum
HP without changing temporary HP. **Edit** opens current/max/temp fields for direct
corrections; Cancel or Escape dismisses unfinished changes.

These changes save with the character. Attacks/spells do not yet automatically
deduct or restore target HP.

### Rest and recovery

**Short Rest**, **Long Rest** and **Resources** are beside health, available from
every sheet section rather than buried in Spells.

- **Short Rest:** confirm a qualifying rest of at least one game hour. Supported
  short-rest resources recover even if no Hit Dice are spent. You may then roll
  and spend one class Hit Die at a time, see its healing and choose whether to
  spend another. Add Constitution to each die: minimum zero healing in 2014,
  minimum one HP in 2024. A 2024 short rest must start with at least 1 HP;
  cap healing at maximum HP and leave temporary HP unchanged. Remaining Hit Dice
  persist across rests and page reloads.
- **Long Rest:** confirm a qualifying eight-hour rest. This restores HP/slots and
  short/long-rest class uses. In 2014, recover up to **half your total Hit Dice,
  rounded down, minimum one**; in 2024, recover **all spent Hit Dice**.
  At least 1 HP is required at the start. The once-per-24-game-hours restriction
  is a DM declaration, not a real-time timer.
- **Resources:** adjust remaining class-use counters after using abilities.
  Counters cover common base-class pools such as Rage, Bardic Inspiration,
  Channel Divinity, Wild Shape, Second Wind/Action Surge/Indomitable, Ki,
  Lay on Hands/Divine Sense, Sorcery points, Stroke of Luck, Mystic Arcanum,
  edition-appropriate Eldritch Master/Magical Cunning and Wizard recovery/signature
  uses. This marks usage; it does
  not activate abilities, apply their effects or spend combat actions.
- Short rests automatically restore **Warlock Pact Magic** slots, not unrelated
  higher-level/ordinary slot overrides or Mystic Arcanum. Wizards keep spent
  slots unless they optionally choose **Arcane Recovery**: once per declared game
  day in 2014 or once per long rest in 2024, combined restored slot levels at most
  half Wizard level rounded up, with no slot above level 5. Bardic Inspiration
  gains short-rest recovery at level 5. The 2014 level-20 Sorcerous Restoration
  restores four points; 2024 offers an optional level-5+ short-rest choice to regain
  up to half Sorcerer level, once per long rest. Revised partial recovery for Second
  Wind, Rage, Wild Shape and Channel Divinity follows the 2024 resource policies.
- **New game day (DM)** resets daily-use counters explicitly. Long Rest does not
  silently advance the calendar day; 2024 Arcane Recovery resets on its actual long-rest policy. Party bonuses such
  as Song of Rest, item effects, attunement requirements and unsupported
  class/subclass/condition effects still need manual handling.

All rest data is local and included in current backups. Use the current sheet's
Export JSON when backing up rest usage; older app versions cannot export counters
they did not track.

### Movement

Set base speed on **Core**. The shared movement strip keeps **Walk / Run** buttons
and a **Default / Drunk** style dropdown; **Combat** has a compact, read-only
**Remaining movement** bar:

- **Core > Character speed (feet)** is the ground-distance setting for a linked
  character and its token/grid range. Flying uses **Core > Flying speed (feet)**.
  **Core > Movement** also includes swimming, climbing and burrowing speeds.
  All five fields stay available for editing; only positive speeds appear in the
  main overview. Additional speeds persist in character copies and backups.
  New saved characters default to **30 feet** on the ground and no flying speed.
  Loading a saved character applies its speed; tokens sharing that record share
  speed, while retaining their individual pace/style. There is no second editable
  board allowance. Unlinked prototype tokens retain the legacy 50-foot fallback.
- **Remaining movement:** available feet / this turn's allowance, with a matching
  progress bar. Moving drains it, Dash increases the allowance, and DM corrections
  update it without changing base speed. Between turns it shows that movement is
  unavailable; outside combat it previews the full per-move allowance.
- **Walk / Run:** Run changes ground pace and traversal, not the allowance; its downward
  wall movement is a free fall rather than a controlled descent.
- **Style:** Default or Drunk. Drunk uses the existing drunk animations without
  random movement or changes to the requested route.

Speed changes refresh the idle range and apply to the next accepted move.
Pace/style can update during movement without retargeting the committed route.
Free play uses a per-move allowance; manual combat shares one remaining allowance
across committed moves. Run is not Dash.
In the physical preview, the guide retains unspent Dash movement while a route is
reserved and shrinks only as the creature actually travels. Combat changes refresh
it on the next scene frame, not during the intermediate reservation.
Base-floor and intermediate-tread clicks use precise walking instead of the
whole-stair connection popup. Selecting the highest native tread or its landing
completes the upstairs handoff; it does not depend on the old entrance marker.
Starting down switches to the lower view, places the creature on the top supported
tread and shows the remaining blue range. Choose a destination to descend further.
Short allowances retain affordable intermediate
tread stops; these save as ordinary supported ground positions and continue only
after a new destination request. Selecting a physical stair connection from a
middle tread measures only the remaining route, without returning to the foot
or asking for the legacy whole-flight cost. Its affordable prefix walks normally
and commits the upstairs floor after arrival. Walking/running keeps one continuous
animation cycle across the tread checkpoints, and redirects into a stair handoff
keep the original movement allowance. Exterior entry treads remain
selectable with a closed door, and clicking a short riser targets the tread above
it rather than starting a climb.
Off-centre tread stops and stair-foot approaches use the same step-edge foot
clearance as ordinary walking. This does not bypass walls, low ceilings,
unsupported floor or furniture.
Both movement modes descend through supported stair treads rather than offering
a fall off an exposed stair edge. Deliberate drops from ordinary ledges are unchanged.
Grid-mode ramp transfers include the final supported approach in their normal
traversal cost, without requiring a separate move to the exact ramp endpoint.
Other connection costs, ladder/climb holds and distinct whole-tread/partial-tread
guides remain separate migration work.
If a creature's locomotion animations are still loading, its requested move waits
for them; a newer destination replaces the pending one. The move is rechecked
before starting, and a loading failure is reported rather than sliding the model.

**Changing destination while moving:** click another map location at any time
during a click-to-move route. The latest click replaces the remaining route at
the next safe point: a completed ground/stair step, stable climbing hold, or
jump/fall landing. There is no separate Stop control; choosing a nearby
destination shortens the journey. Out-of-range or occupied destinations are
adjusted to the closest legal point in the remaining reachable area.

Completed movement stays charged, and the unused tail of the previous route is
refunded before the replacement route is reserved. Repeated redirects are one
continuous free-play move, not fresh allowances; combat continues using the same
turn budget. Jumps and falls finish safely before turning, and any landing
damage/conditions are applied before the new route is planned.
Grounded Walk/Run redirects keep the current animation cycle instead of briefly
switching to Idle. Turns face the new segment immediately, and arriving blends
to Idle without a bind-pose pop, including enlarged/reduced sprites.

**Flight:** a creature with an active flying speed gets **Take flight** in its
radial menu. This rises **5 feet** and spends **5 feet** of flying movement.
While airborne, it is replaced by **Raise**, **Lower** and **Drop**. Raise and
Lower each offer **5, 10, 15 or 20 feet**, displayed directly as signed amounts
(**+5 ft** through **+20 ft**, or **-5 ft** through **-20 ft**) without needing
hover. Their chosen vertical distance is paid at one movement foot per vertical foot.
Unaffordable or obstructed choices are
disabled. Lowering exactly to terrain lands safely; choices below the surface
are unavailable. The radial status shows height above ground, flying speed and
the remaining flying allowance.

Click-to-move retains absolute altitude over lower terrain. Legacy grid movement
uses five-foot horizontal/diagonal costs; the opt-in physical preview measures
the approved 3D route and accepts fractional destinations. Flying and ground movement share distance
already spent during a combat turn; changing travel mode never refills it.
Dash increases each mode's own allowance. Free play retains its per-move policy.
Other creatures block overlapping vertical space; unmeasured solid placeables
remain blocking. Both the selection marker and reachable-area outline project
onto the terrain beneath the flyer rather than floating at flight altitude.

**Drop** relinquishes flight and starts the shared falling lifecycle without a
movement cost. Sufficient falls roll damage and may leave the creature Prone;
Feather Fall, Slow Fall and other protections still apply. Drop does not erase
natural flying speed or cancel a spell. Losing flight during a route interrupts it
at the last stable waypoint and refunds its unfinished tail; losing support starts
a fall. A reduced flying speed also interrupts the route so it can be replanned
against the remaining allowance. Completed airborne positions
and movement costs survive campaign save/reopen; unfinished animations/routes do
not replay.

Hosted player falls use the selected physical d6s. A cocked die requires another
attempt without moving the creature or spending Slow Fall; unseen landing maps
remain private until the fall succeeds.

The sheet's Flying speed field represents **base/manual flight**. The reviewed
**Fly** spell adds a scene-owned, token-specific temporary grant, using the higher
of base and granted speeds. It persists with concentration, recipients and duration
in campaign saves/backups, but never becomes a character-only exported trait or
grants every token sharing a character record flight. Other spell/item flight
effects still require manual application and cleanup; preparing/owning them does
not activate them. Every **active flying speed** grants hover protection. Core's
read-only **Can hover** checkbox reflects that capability, including temporary
Fly only while its grant is active. The movement summary shows the effective
flying speed while the editable field remains the base/manual value.
Walking and flying subtract all distance already spent from the selected mode's
allowance: with walking 40/flying 80, walk 40 then fly 40 is allowed, but fly 40
then walk 40 and fly 80 then walk 40 are not.

Flight uses lazy, retargeted **Floating.fbx** and **Flying.fbx** locomotion
clips in `assets/animated-sprites/`, with a quarter-second blend between hover
and travel. They are not emotes and their root translation cannot change logical
position or grant free elevation. Powered flight translates at twice the selected
ground Walk/Run pace, with the existing minimum waypoint duration retained for
smooth short moves. This visual rate does not change movement allowances, costs,
animation playback timing or the gravity-driven Drop trajectory.

In legacy grid campaigns, select a creature to outline its reachable area, without filling
the tiles. Excluded holes receive their own boundary, and the outline follows
terrain height and reachable sections of sheer walls. Each straight or diagonal
step costs **5 feet**, so 50 feet permits ten flat-ground steps. Routes account
for intervening terrain, other creatures, and existing blocking-placeable data.
You can move diagonally past the corner of one creature without entering its
occupied space, so a reachable square behind it does not require an extra
five-foot detour. Two occupied side cells still prevent squeezing between
creatures. Solid plant/structure corners and cliff corners remain blocked;
cliffs require a face-on approach. Flight uses the same distinction at the
creatures' actual overlapping altitude. The opt-in physical preview instead uses
the routed-distance contours described above, not cell-priced steps.

Connections, window/wall climbs and logical landings use the same size-based
blocked-space calculation as physical walking. A Small creature still occupies
five feet despite its shorter body; a Large creature occupies ten feet.
This is separate from physical body clearance. Size-dependent ground-body
dimensions and explicit squeezing remain follow-ups in [TODO.md](./TODO.md).

**Facing:** left-click and drag directly on an idle creature to turn it to one of
eight grid-relative directions. The heading follows the drag in both perspective
and tactical views, even after camera rotation. A short creature click selects it
and opens its radial menu; a facing drag does not. Ground clicks retain movement
behavior, and right-drag still orbits the camera. Turning does not
move the creature or cost movement. Escape or focus loss cancels a facing drag;
facing is protected during movement, wall attachment and committed actions.
Short climbs, descents, vaults and wall-aligned cover share the same world-facing
convention, so entering an animation does not reverse the corrected drag heading.

**Height transitions** use actual vertical feet, not the number of terrain levels:

- Steps up to **1.5 feet** blend their height continuously instead of snapping.
- Waist-high ledges, up to **2.5 feet**, use a short authored mantle upward,
  controlled lowering in Walk, and an authored hop down in Run.
- Higher transitions use the appropriate full mantle, wall climb or
  gravity-driven fall. Controlled climbing still costs double vertical distance.
- Landing recovery uses physical height. Damaging rules-driven falls collapse
  into Prone; protected falls use a softer landing. Visual-only traversal retains
  the braced and clearance-checked rolling variants.

**Vaults:** Run routes can vault over a waist-high terrain obstacle no more than
one square thick when a clear, supported landing at the starting height exists.
Vaults approach a wall face rather than cutting diagonally across its corner.
They cost the normal two horizontal steps (**10 feet**) plus double the vertical
rise. The complete vault must fit the allowance; there are no mid-vault stops.
An already aligned Run approach flows straight into the vault without an
in-place turning pause. Clicking the obstacle's top still stops on top. Walk uses
controlled climbing: crouch/stand recovery keeps its authored foot contacts, and
ordinary walking steps cover the remaining distance to the cell center.
Switching to Walk before a queued vault converts it to up/down traversal, while
an already committed vault finishes safely.

Climbing uses **2 feet of allowance per vertical foot**, both upward and during a
Walk descent. A creature already hanging on a wall with a 50-foot allowance can
climb at most **25 vertical feet** in that action. Ground approach steps still
count: 10 feet of ground movement plus 20 feet climbing costs 50 feet, and one
grid step onto a 10-foot-higher ledge costs **25 feet**. Small non-climbing steps
retain their normal grid cost. Vertical feet use the same world scale as the
5-foot-wide squares, not raw terrain-height levels.

Click inside the outlined area to move. Out-of-range clicks do nothing and keep the
creature selected. Empty background outside the rendered board is also ignored,
rather than redirecting the creature to an edge tile. Visible creature parts near
the board edge remain selectable. Each new free-play journey gets a fresh allowance;
redirects replace the remaining route without refilling that allowance. The outline
hides while the creature moves and returns at its new position afterward.

Click a reachable wall point to stop partway up or down. Destinations prefer
nearby **5-foot height intervals**, but the creature moves continuously to that
point rather than snapping there. Exact allowance boundaries and terrain ends
may lie between those intervals. The creature holds its climbing pose until
another move, which receives a fresh allowance. Wall movement is vertical-only;
changing columns requires returning to ground or the ledge first.
A hanging creature's selection ring lies flat against its wall face, centered
behind its rendered body rather than its logical grid anchor. Getting off the
wall restores the normal horizontal ground ring.

The upper wall remains selectable when the allowance can reach a stable
**ledge hang**. Click the wall near the lip to hang with both hands on the edge;
click the top ground surface to finish climbing onto the platform. These are
separate movement destinations and costs. Entry/exit animations never freeze
mid-crouch. If the remaining allowance cannot reach a safe wall pose, the
creature stays standing at the edge instead of stopping halfway through entry.

In **Run**, click reachable lower ground to drop without vertical movement cost.
There is no mid-air catching; use **Walk** to descend to another wall point.
Changing the mode while already hanging does not release the creature by itself.
Controlled mannequin descents use a dedicated **Climbing Down Wall** animation
instead of playing the upward wall loop backward. Mid-wall holds and resumes
retain the downward cycle's pose and timing.

Falls accelerate under gravity at the grid's physical scale rather than drifting
at a constant speed. A 20-foot fall takes about **1.1 seconds airborne**; a
36-foot fall takes about **1.5 seconds**. Landing contact follows that trajectory,
while recovery normally retains its authored pace. Choosing Slow Fall slows the
descent and softens recovery visually; its rules effect is damage reduction.

Changing **Mode** or **Type** updates the current gait and travel pace immediately,
without resetting the original allowance. Switching an active controlled descent
to Run starts a drop to ground. Switching Run to Walk before a drop starts can
make the destination too expensive: the creature stops at its remaining allowance,
including mid-wall when needed. A drop/release already in progress finishes
safely, then adopts the new gait. Changes to **Speed (feet)** apply to the next move.

Keyboard creature movement and turning are disabled for now. Space-drag map panning,
mouse map rotation and keyboard navigation within sheets still work. Token-placement/drag editing
remains separate from distance-limited click navigation. Free play retains a
per-move allowance; manual combat shares one remaining allowance across moves.

Selecting an existing creature never starts sprite placement. In free play,
different creatures can move and use actions independently, including creatures
controlled by the same DM. Requests that must wait are queued and checked again
for current rules, resources and creature identity when they run. Combat remains
turn-based. Actual map rebuilds and persistent writes are serialized safely;
target selection is queued separately for each local targeting interface.

## Falling damage, Prone and standing up

Running off a ledge or dropping from a wall uses the campaign's falling rules.
At **ground contact**, each complete **10 feet** of vertical fall deals **1d6
bludgeoning damage**, capped at **20d6**. Horizontal travel and animation height
do not add damage. Temporary HP absorbs damage before current HP.

A damaging fall makes the creature **Prone**, unless it is immune to that
condition. Completely avoided damage does not newly impose Prone. Falling never
clears an existing Prone condition. The current route stops at the landing, and
unused route movement is refunded rather than charging the entire requested path.

- **Stand Up** is always in the sheet's condition bar, regardless of the selected
  page. It spends **half the current maximum Speed, rounded down**, and consumes
  **no action, bonus action or reaction**. It is not half the remaining movement
  and does not become more expensive after Dash.
- For example, with Speed 30 and 10 feet already spent, a fall leaves 20 feet.
  Standing costs 15 feet, leaving **5 feet**. A creature at 0 HP, with Speed 0,
  restrained/grappled, or without enough movement cannot normally stand.
- Prone remains through idle animations, turn changes, rests, saves and reloads
  until the player stands. Clearing the Core Prone checkbox uses the same
  cost-tracked standing operation; it is not a free shortcut.
- Moving while Prone **crawls at double movement cost**. Stand before climbing or
  vaulting. Weapon, unarmed and spell attack rolls automatically receive
  disadvantage; an independently selected advantage cancels it. Advantage or
  disadvantage for attacks _against_ a prone target remains manual targeting.
- In free play, standing reduces the **next per-move allowance**. Completing that
  move refreshes the usual allowance. In combat, it reduces the shared turn
  budget and never refreshes that budget.

**Slow Fall:** a level 4+ Monk with an available reaction is prompted **at the
start of the fall**. Choosing it spends the reaction in manual combat and reduces
damage by **five times Monk level**. The airborne animation takes twice as long,
and the landing plays more gently. These are visual timings, not extra movement
or a change to the feature's rules. If damage remains after reduction, the
creature still lands Prone. Declining does not spend the reaction.

**Other protections:** Core has base Flying speed, automatic Can hover,
Feather Fall active, other flat fall-damage reduction and Prone immunity.
Any active flying speed provides hover protection, including while Prone or
incapacitated. Merely owning or preparing a flight spell provides none.
Stunned movement retains the selected edition's rules.
A flight **Drop** deliberately relinquishes flight protection but still
honors Feather Fall and Slow Fall. Feather Fall is an already-applied effect,
slows descent to 60 feet per game round, prevents fall damage, and ends on landing;
its checkbox does not cast or spend a spell slot. Other conditional defenses,
damage-triggered concentration checks, unconsciousness and death resolution
remain manual.

HP, Prone, completed fall rolls and movement costs are committed together with
the safe landing checkpoint. A failed save pauses with an explicit Retry prompt,
reusing the completed roll instead of rerolling or applying damage twice.

The shared [animation catalog](./src/config/HumanoidActionCatalog.js) uses
Mixamo **Fall Flat** for the in-place landing/collapse, **Sleeping Idle**
(face down) for the held pose, **Getting Up** (From Stomach) for recovery, and
**Prone Forward / Crawl Backwards In Prone** for crawling. Exports are FBX Binary,
Without Skin, 30 FPS, no keyframe reduction, retargeted from Yaku J Ignite to the
shared humanoid rigs. Lying bodies are grounded by their actual skin bounds,
not just their feet. The lying clip's heading is matched to the end of the
collapse on each rig, avoiding an authored sideways turn without changing the
creature's logical facing or position. These assets retain [Mixamo's terms](https://www.mixamo.com/);
they are not separately relicensed by the application's code license.

Fall impact uses a balanced 0.18-second blend; transitions between collapse,
lying, getting up and idle use balanced 0.4-second blends. Both clips retain full
combined pose weight, and standing releases the lying-body grounding correction
gradually instead of snapping upward. Refreshing a prone creature does not
restart its held pose. These visual blends do not delay impact damage or spend
additional movement/actions.

## Physical dice rolls

Choose a dice color in **Roll Dice**, then use **Count: 1** and press d4, d6,
d8, d10, d12 or d20. DMs can also press **DM Gold d20** for the original large
gold die; player sessions do not expose that button. Bounces, tumbling,
friction, and quiet-body settling come from a fixed-step physics simulation
rather than a scripted tour and a final face snap.
Dice roll on the map with the normal board camera and lighting. Local throws
bounce off the edges of the visible grid and can collide with terrain or tokens.
The host resolves player throws once using the map's physics. Each authorized
viewer sees that path fitted to their own visible grid, with the same settled
faces and total. When views differ, the replay path can differ; it is not a
second throw.

The displayed result comes from the resting numbered face. D4 results use the
down-facing face corresponding to the upward vertex convention. A die that
gets stuck or doesn't settle is automatically thrown again, up to two times,
without rerolling dice that already settled. If it is still unreadable, no
result is selected, and you can try the roll again.
Click a locally thrown die to dismiss it. Dismissing it before it settles
cancels the throw; watching a shared replay does not change its result.

Only an unavailable 3D renderer uses the existing 2D fallback. A failed or
unreadable physical roll never silently becomes a random result. Host player
commands replay the verified model geometry and trajectories.

## Exotic biome appearances

All biomes marked `exotic` use biome-specific appearances, including those listed
outside the Exotic menu group. Choose a biome and press **Generate** to apply
its population and appearance.

| Biome             | Generated asset appearance                                                | Profile opacity |
| ----------------- | ------------------------------------------------------------------------- | --------------- |
| Blood Marsh       | Crimson, burgundy, and muted red tones; suitable shallow-marsh vegetation | 65-85%          |
| Mystic Grove      | Teal, mint, lavender, and pale gold                                       | 60-80%          |
| Feywild Bloom     | Pink, aqua, lilac, and lime                                               | 50-75%          |
| Shadowfell Forest | Muted blue-violet and ghostly gray dead trees                             | 30-60%          |
| Crystal Spires    | Blue-purple stalagmite spires                                             | 45-80%          |
| Eldritch Rift     | Violet and eerie teal dead trees, fungi, and rocks                        | 30-65%          |
| Lava Fields       | Dark ember-tinted rocks and pebbles only; no plants or foliage            | 80-95%          |
| Astral Plateau    | Original natural texture colors, with transparency only                   | 35-65%          |
| Arcane Ley Nexus  | Unnatural magenta, cyan, violet, and blue tones                           | 35-70%          |

Lower opacity means more see-through. Variation is stable for the same biome,
seed, model, and position, so locking the seed also preserves the appearance
pattern. The palettes and opacity levels are defined in
[ExoticBiomeAppearance.js](./src/config/biome/ExoticBiomeAppearance.js).
Crystal formations resolve the nearest surface before blending their translucent
color, so overlapping formations no longer appear to change depth as the camera
turns. Their rendered opacity combines the former front/back contributions to
preserve their appearance. This visual approximation does not change movement or
character sight.

Fantasy tinting retains the original texture detail and cutouts rather than
substituting the generic multicolored atlas. Astral retains the original texture
colors as well. Material copies are isolated from cached assets, so generating
an exotic biome does not tint or fade a later ordinary biome.

Where available, **Asset Density** scales generated trees, plants, and rocks.
Changing the biome through **Apply palette only** recolors the ground; regenerate
to replace the assets.

## Biome plant placement

Oasis uses individual palm, banana, Monstera, and fern models, not the complete
tropical asset pack. Instancing preserves their calibrated size, authored
transforms, materials, and ground-level root anchor. Monstera leaves use the
cutouts already present in the supplied color textures.

Generated trees keep their normal size wherever the trunk base fits supported
ground. Near a terrain drop or map edge, generation uniformly shrinks a tree
only as much as needed, down to **65% of its normal size**. If that is still too
large, the site is skipped. Canopies may naturally overhang; they do not determine
the required ground footprint.

Manual placement is not automatically resized. The fit is calculated during
generation; later terrain carving does not automatically refit existing trees.
Hard-refresh and regenerate to apply these changes to a new map.

## Development commands

`npm run test:cloud` is the separate real-SDK emulator integration gate described
above. It requires Java 21+; it does not deploy or test against production.
`npm run test:node` runs service-independent packaging, host startup, projection
and protected-model checks with Node's native runner, without Firebase emulators.

| Command                                | Purpose                                                                         |
| -------------------------------------- | ------------------------------------------------------------------------------- |
| `npm test`                             | Run the full Jest suite, including real-asset integration tests                 |
| `npm run test:unit`                    | Run fast unit and mocked-boundary tests without the real-model suites           |
| `npm run test:integration`             | Run integration tests that load actual FBX, OBJ, and GLB model assets           |
| `npm run test:node`                    | Run service-independent native Node integration checks                          |
| `npm run test:cloud`                   | Run the automatic real-SDK emulator integration suite                           |
| `npm run test:browser`                 | Run automatic current-user-flow Chrome/WebGL checks                             |
| `npm run test:stable -- --watch=false` | Run the full Jest suite serially with open-handle detection                     |
| `npm run test:watch`                   | Run tests in watch mode                                                         |
| `npm run test:coverage`                | Generate a new coverage report                                                  |
| `npm run lint:all`                     | Run JavaScript, stylesheet, and architecture-layer checks                       |
| `npm run format:check`                 | Check formatting of configured source, test, tool, and documentation data files |
| `npm run format`                       | Format those files                                                              |

Run commands from the project root. The root package manifest is the only
package manifest for this app; lint configuration remains under
[tools](./tools/).

### Test suite organization

- [tests/unit](./tests/unit/): deterministic logic, UI, and mocked-boundary checks.
- [tests/integration](./tests/integration/): real-model contracts and simulations,
  including humanoid retargeting/motion, rendered facing, generated tree support,
  tropical model calibration, and the physical d20.
- [tests/helpers](./tests/helpers/): shared fixtures used by either group.
- [tests/cloud](./tests/cloud/): explicit demo-only native SDK integration checks,
  run with `npm run test:cloud`, not the ordinary Jest command.
- [tests/node](./tests/node/): service-independent native Node integration checks,
  run with `npm run test:node`; neither Jest nor the emulator runner collects them.
- [tests/browser](./tests/browser/): real Chrome/WebGL acceptance checks, run
  with `npm run test:browser`, not Jest.
- [tools/manual](./tools/manual/): explicitly invoked diagnostics, design
  checklists and source inventories, outside all automatic discovery roots.

### Deliberately manual checks

| Command                             | Purpose                                                            |
| ----------------------------------- | ------------------------------------------------------------------ |
| `npm run manual:live-play`          | Local nine-player-plus-DM live-play/latency exercises              |
| `npm run manual:live-play:cloud`    | The ten-managed-SDK-client cloud live-play exercise                |
| `npm run manual:design:unit`        | Fixed building/pilot design approval checklists                    |
| `npm run manual:design:browser`     | Browser building approvals and the broad scenery screenshot survey |
| `npm run manual:assets`             | Downloaded-pack and source-CSV ingestion inventory                 |
| `npm run manual:recovery`           | Broad multi-worker/process-loss qualification                      |
| `npm run manual:capacity`           | The exact maximum-size complete-file transfer exercise             |
| `npm run manual:projection-profile` | Explicit projection CPU qualification                              |

These are not CI, hook, scheduled, default-test or automatic-verifier requirements.
Do not split or rename the ten-participant drill into replacement automatic tests.
Run a design checklist while that design is being built, then retire superseded
stages after actual signoff. Keep concise current geometry/rendering/gameplay
regressions; screenshots without comparisons do not constitute visual approval.

Tests follow current application behavior. Retiring a workflow also retires its
acceptance scenarios and exclusive fixtures; do not keep an old visual workflow
alive by invoking it through an API after its controls have been removed.
Exercise useful rendering, travel, saving and rejection coverage through current
workflows instead. Format, protocol and migration checks remain relevant only
where current loaders and endpoints still handle those inputs.

Use `npm run test:unit` for quick local feedback. Before pushing, run the focused
quality and behavioral checks needed for the changed code and its integration;
do not replay every CI job locally. Before merging, require the current CI result,
including its configured real-asset regressions.
The existing stable, watch, coverage, and CI commands still include both groups.
Both test directories mirror the corresponding source paths.

The [repository Husky pre-commit hook](./.husky/pre-commit) checks architecture
layering and staged sources. The experimental PC-wide blocking verifier is
retired for TavernTable; do not re-enable it without owner approval. This does
not remove project checks, required GitHub CI or branch protections.

GitHub CI runs on pull requests, pushes to `main`, and explicit workflow dispatch.
Other branch pushes do not start a duplicate full pipeline. Local edits and
unpushed commits never start GitHub CI.
CI uses the project Node version in [.nvmrc](.nvmrc). The first-party checkout,
setup and artifact actions separately use Node 24 runtimes; updating the project
version alone does not update those actions.
Its **CI result** job fails if any required quality, installation, test, emulator
or browser job fails, is cancelled or is skipped. Read that revision's result
before merging; a green run on an older commit does not validate later work.
Main branch protection requires a pull request, an up-to-date branch and the
**CI result** check from GitHub Actions before merging, including for
administrators. No reviewer approval is required. Force pushes and deletion of
main are blocked. These repository-wide safeguards apply to every session;
individual sessions do not need to enable CI.
Real-asset integration files run across two isolated hosted shards, serially
within each shard. Their combined selection covers the complete integration
suite, and both are required by the aggregate result.
Trusted browser CI uses the private repository Actions secret
`TAVERNTABLE_HEARTHFOLD_KEY`: the base64 value for `hearthfold-v1` from the existing
private keyring, not the whole JSON file. Never commit that value or paste it into
an issue, pull request or chat; private editor selections can also be attached to
chat automatically. The workflow creates a validated, permission-limited
keyring under the runner's temporary directory and deletes it before uploading
failure or cancellation artifacts. Missing or invalid configuration fails explicitly.

Key-bearing browser runs disable Playwright network traces, which could otherwise
capture the authenticated asset-key response. Do not override that protection with
`--trace=on` or record HAR files when running with a real private keyring.
Ordinary browser actions have a 30-second deadline so missing controls fail
promptly; longer generation/render waits must declare their own bounded budgets.
Player startup waits for the real application and its opening dialog to finish,
not just the first model to appear. The broad per-family Hearthfold scenery
survey is an explicit manual design tool, not permanent automated visual approval.
Current functional rendering and error checks remain automatic. CI uses the existing
half-device-pixel-ratio software-rendering profile consistently for host and
player contexts. The 1280x900 CSS viewport, physical geometry, UI bounds and
fixed-size offscreen pixel assertions are unchanged; local desktop checks retain
the normal pixel ratio and shadows. Functional software-WebGL CI disables shadow
maps, as the Wetlands check already did; it does not certify shadow quality or GPU
performance. Initial player loading and saved-host readiness checks without an
explicit scene-specific budget use a bounded 120-second CI model-loading budget,
or 60 seconds locally, rather than inheriting the action deadline. Existing
scene-specific budgets remain unchanged. Player reloads reuse the same completed
application/model-opening guard as initial navigation. Reopening switches back
to the host before interacting with its campaign picker. The ordinary default action
deadline remains 30 seconds.
Software WebGL is supported. Scene-diagnostic assertions allow only the known
renderer-fallback warning; unexpected warnings, asset failures and application
errors still fail acceptance.
Fork pull requests do not receive the secret; their skipped browser gate cannot
produce a full **CI result** success. A maintainer must review and validate those
changes on a trusted branch before merging. Other protected artwork/rig packs
still need separate authorized validation; the CI summary states that coverage
limit instead of claiming every private pack was tested.

Prefer assertions about observable results and exact boundaries over permissive
smoke checks. Consolidate overlapping cases around the public behavior they
protect; keep meaningful table-driven inputs and remove obsolete coverage
alongside its unused production code.

Coverage is an on-demand diagnostic. The configured 60% global thresholds apply
when coverage is requested through `test:coverage` or the coverage-enabled Jest
`test:ci` script. GitHub CI's selected unit/integration commands do not request
coverage; that package script is not the complete GitHub CI workflow. Do not
interpret a test-only PASS as a coverage PASS or chase a percentage by adding
low-value tests. Historical snapshots below do not verify a newer candidate.

### Verification snapshot: November 19, 2026

- Last full Jest baseline: **306 suites, 4,083 tests passing**.
- JavaScript lint, stylesheet lint and the architecture-layer check: **passing
  with zero warnings**.
- [.github/workflows/ci.yml](./.github/workflows/ci.yml) mirrors the quality,
  production-install, parallel test and Firebase-emulator gates; the latest
  complete run passed 262 unit suites, 44 integration suites and 270 cloud
  emulator tests.
- Full and production-only `npm audit`: **0 high-severity vulnerabilities**.
- Clean full and production-only `npm ci` installs pass with only the intended
  direct production dependencies.
- Cloud frontend packaging and production-host checks: **9/9 passing**.
- The frontend packager traces runtime model/action/texture references and
  excludes unreachable assets without recompressing or modifying selected files.
- The [archived handoff](./.attic/HANDOFF.md) contains historical maintenance
  context. Current setup and active work live here and in [TODO.md](./TODO.md).

With the required private-art profile configured, per-appearance contracts
replay actual FBXs for grounding, locomotion, frozen wall poses, two-hand grips,
body bounds and manual actions. Shared gameplay rules, asynchronous failures
and removal/loading races use representative rigs or controlled animation
fixtures. Root-only directional checks use normalization classes; posed-body
and wall-contact checks retain the full per-rig products. A run without the
private profile is not complete artwork coverage. Browser checks
also decoded the imported 2048-pixel textures and exercised body picking and the
eight-action menu. The earlier `webgl_unavailable` result was caused by an
overly strict application startup check, not missing browser support. The
check now accepts working software-backed WebGL, matching the renderer's
default policy. Live grid and character rendering in VS Code is verified.

Cliff-motion regression coverage includes real Three.js hierarchy transforms,
animation/root blending, terrain-edge detection, exact arrival budgets, input
release, and landing clearance. Fresh-load browser replays with the actual FBX
clips also cover walk/run/sprint, both inputs, adjacent height changes, elevation
scales, and 30/60/120 FPS. See the [archived handoff](./.attic/HANDOFF.md) for historical motion invariants and
remaining limits; a green suite alone does not close every older movement report.
Wall-cycle tests use the actual skinned skeleton at 30/60/120 FPS and uneven
frame intervals, checking joint continuity, action weight, and animation/controller
clock alignment rather than only the final token position.
Partial-climb coverage also checks frozen hand poses, smooth up/down resumption,
reversed mantles, live-mode allowance caps, canonical tile ownership, and real
heightfield-face picking.
Fall regressions measure acceleration and airtime independently of recovery,
including different tile/elevation scales, uneven frames, short drops, and actual
FBX foot-contact timing.
Dice tests additionally use the real gold and player GLB geometry to cover every
numbered face, d4 downward-face handling, physical ground contact, bounds/terrain,
frame-rate independence, color selection and authoritative replay, cancellation,
cocked rolls, and result/log consistency.
Camera tests use real Three.js projections to cover near/far edge widths,
landscape/portrait framing, non-unit tiles, stored view modes, cursor zoom,
ground-plane pan math, and picking after projection switches.
Biome placement regressions parse the actual tropical FBX and terrain OBJ assets.
They cover individual species selection, calibrated geometry, root anchors,
compound meshes, reflected transforms, and supported trunk vertices across
generated Oasis, temperate-forest, and exotic scenes.
Character-sheet tests cover duplicate naming, per-token tabs, selection and
removal events, hide/reopen behavior, drag/resize bounds, menu routing, and
preserved emotes. Compendium/character coverage also exercises search/drop/add,
equipment and attunement reversal, effective abilities, proficient magic weapons,
prepared casting, slot depletion, concentration/rests, validated JSON backups,
storage failures, shared dice and keyboard/draft preservation. Browser checks
cover actual placement, token selection, window gestures, map input, native
compendium dragging, derived equipment/spell values and settled-d20 rolls.
Movement-allowance tests additionally cover perimeter geometry and holes, live
gait changes and continuation, exact ten-square boundaries, diagonal
and climbing costs, reachable detours, all four gait combinations, ignored
out-of-range/busy clicks, disabled keyboard input, live range updates, and
overlay cleanup. Actual-FBX replays verify constrained climbs/falls and the
return to idle after arrival.

## Project layout

- [src](./src/): application and rendering code.
- [tests](./tests/): Jest tests and test setup.
- [assets](./assets/): models, textures, animation files, and their licenses.
  Keep these resources and license files intact.
- [tools](./tools/) and [scripts](./scripts/): development and asset-inspection utilities.
- [docs/adr](./docs/adr/): accepted architecture decisions.
- [docs/reviews](./docs/reviews/): dated audit and review reports.

Dependencies and generated coverage output are ignored by Git. Do not use an old
coverage report as evidence of current test health.

## Documentation

- [CONTEXT.md](./CONTEXT.md): shared domain vocabulary.
- [TODO.md](./TODO.md): current engineering follow-ups and feature backlog.
- [CONVENTIONS.md](./CONVENTIONS.md): code organization and conventions.
- [ASSET-INGESTION.md](./docs/ASSET-INGESTION.md): model provenance, support,
  suitability, packaging, and save-identity contract for new asset packs.
- [Archived handoff](./.attic/HANDOFF.md): historical maintenance and cleanup context.
- [November 2026 codebase audit](./.attic/reviews/codebase-audit-2026-11-17.md):
  the cleanup starting point. Completed and outstanding work must be checked
  against the current branch before acting on it.
