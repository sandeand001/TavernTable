# TavernTable — TODO

> Current backlog. Setup and the last verified test baseline are in
> [README.md](./README.md). Historical audits are not the current task list.
> Current platform work:
> [local hosting, JSON backups and multiplayer](#local-hosting-backups-and-multiplayer).
> Next construction priorities:
> [settlements, natural caves and campaign locations](#settlements-natural-caves-and-campaign-locations).

## Task tracking policy

`TODO.md` is the canonical working backlog. The correction-intake document is
historical input, the codebase audit is a review/evidence record, and the cloud
checklist/preparation documents remain specialized release evidence rather than
parallel general-purpose task lists.

Agents must update an item's status before starting work and whenever they stop:

- **In progress**: actively investigating, implementing or validating the item.
  Mark it before starting and identify the agent/workstream when useful.
- **Complete** (`[x]`): the required work, verification and any explicit user
  acceptance are finished. Record concise verification evidence.
- **Needs review** (`[ ]`): implementation and checks are finished, but required
  user, visual or other review is still outstanding. State what needs review.
- **Needs reproduction** (`[ ]`): a reported failure has not been reproduced on
  the current baseline. Record the original scenario and evidence still needed.
- **Blocked**, **Deferred** or **Not started** (`[ ]`): work is not active.
  Record the blocker, next step or remaining work as appropriate.

Never leave paused, handed-off or finished work marked **In progress**. Preserve
other agents' active claims unless a handoff has been agreed.
When implementation is finished but an explicit design/default decision remains,
check the implementation task and track that remaining acceptance separately.
Do not imply that completed implementation is still active, or that unreviewed
artwork has been accepted.

Track each actionable item once. Link to it from related sections rather than
adding another checkbox. Mark tested local work **Verified locally; integration
pending** when it has not shipped, and cite the release for shipped work.
Keep outstanding acceptance unchecked and name the decision or evidence needed.
Superseded items are closed as history, not as verified implementations.
New requests belong here; audits, worktree drafts and release records are evidence,
not parallel backlogs.

---

## Terrain Editing

- [x] **Restore normal colors after Terrain Mode** - Refresh baked mesh colors
      after saving heights, including selected biome colors and delayed exits.
- [x] **Retire the Terrain Mode Wall button** - Remove its menu binding without
      changing existing walls or saved terrain. The remaining buttons and
      height labels fit the sidebar on desktop and narrow screens.
- [x] **Transactional height editing and history** - Raise and Lower
      preview without changing gameplay or saved heights; commit on release and
      cancel safely. Undo/Redo restores whole gestures and Clear Grid, with a
      100-edit session history and explicit load/resize/generation resets.
      Clear Grid removes heights, physical geometry, placeables and linked
      generated building/cavern areas atomically, then permits a smaller grid.
- [x] **Grid sizing, safe biome replacement and transactional generation (core workflow)** - Offer grid
      width and height in every biome-generation review, including already
      generated maps. Honor the chosen size rather than silently expanding it;
      if a recipe cannot fit, ask the DM to adjust the size or options.
      When generating over an existing area, offer replacement or addition.
      For replacement, after warning and confirmation, clear the affected
      terrain, structures, placeables and creature tokens, even when dimensions
      do not change. For addition, preserve existing content except where the
      DM explicitly chooses otherwise. Preserve character sheets and unrelated
      maps, their contents and creatures. Keep valid links to
      separate cavern areas; if an existing dependent area or connection cannot
      remain valid, ask the DM rather than silently deleting it. Make clearing,
      resizing and generation atomic so a failure restores the prior scene.
      Stage and validate biome, geometry, placement, connection and asynchronous
      asset decisions before changing the live scene. Keep TerrainEngine
      authoritative and renderer adapters separate; do not add another persistent
      world model. Cancellation must preserve the scene, generation recipe and
      intentional visual choices; report failures rather than claiming success.
      Verify repeated generation, resizing in both directions, linked areas,
      active combat, player views and save/reopen.
      Progress: every generation review now accepts exact dimensions and warns
      by default before removing active-map content. Terrain, scenery, construction
      models and their required textures are staged before commit; failed commits restore
      the prior scene, camera, selection and terrain Undo/Redo, while uncertain
      save outcomes require a reload. Compatible
      physical cavern passages and linked floors are retained and checked for
      traversal, and individual cavern chambers can be regenerated independently.
      Isolated host tests cover resizing, same-size clearing, character-sheet
      retention, player observer recovery and save/reopen. Connected building
      floors can resize around their existing physical footprint; incompatible
      links, undersized floors or overlapping cavern areas are rejected.
      The implemented size/replace/add/cancel/rollback workflow is complete;
      broader visual generation acceptance and role-aware asset planning remain
      in their dedicated tasks, not as unfinished resizing implementation.
      Planning does not require a renderer or mutate live terrain. Biome choices
      remain drafts until generation or explicit palette-only application;
      canceled reviews preserve the map and changed maps invalidate confirmation.
      Compatible physical/logical links are preflighted, while unsupported
      external links are rejected rather than silently deleting their maps.
      Confirmed whole-interior replacement and named independent additions are
      implemented; broader role-aware asset planning remains tracked separately.
      All 53 configured variants (48 currently selectable) have deterministic
      non-structure planning checks
      at 16 x 13 and 25 x 25 with two seeds; this is not replacement coverage.

---

## Terrain Foundation

- [x] **Complete the accepted terrain-engine migration** - Follow
      [ADR-0001](./docs/adr/ADR-0001-terrain-engine-event-seam.md). Live callers use
      the engine's authoritative state and event seam; the coordinator only wires
      input and scene adapters.
- [x] **Add public-interface integration coverage for the migration** - Verify
      that game height queries and tool selection use the engine, resizing keeps
      game and terrain dimensions consistent, and reset/load trigger scene updates.
      Cover editing input, biome/flora generation, and adapter attach/detach without
      relying on legacy 2D fixtures.
- [x] **Superseded: layered shared-world proof** - Archived direction, not an
      active validation task. Solid/void geometry, multiple
      supports, a bridge/cave/two-storey example and traversal tests are
      implemented. The former final validation was not completed; preserve the
      proof and still-used geometry/support code without extending its numeric
      volume editor. Separate connected grids replace shared-board layering.

---

## Connected-grid Map Building

- [x] **Connected-map records and persistence foundation** - Independent map
      records carry physical anchors, quarter-turn rotation and render scale.
      Version-3 saves/backups preserve one creature collection, map-local poses,
      shared combat and inactive terrain/structure cover. Explicit legacy
      migration preserves positions and existing spell areas/history. Model
      transfers keep physical position and identity without refreshing movement
      or teleporting between floor elevations.
- [x] **Campaign-space targeting foundation** - Target range and obstruction
      queries include unrendered map geometry, finite interior slabs and openings,
      plus unsaved edits from the active terrain owner. Spell picks and overlay
      rendering use inverse physical/view transforms. Test projection eligibility
      in both directions without creating duplicate gameplay tokens.
- [x] **Local map/focus controls** - The **DM menu** browses maps or explicitly
      focuses/centers an existing creature. Preserve canonical identity, positions,
      resources, turn budgets and shared roll history without creature transfers.
      Persist independent per-map cameras across reopening. Guard unfinished
      movement/actions/terrain gestures, roll back failed switches and never save
      a partial map load. Same-map refocusing keeps terrain Undo intact.
      The shipped **Center map** command (`8025d4a`) pans to the current map's
      midpoint without changing zoom, angle, creature focus or player views.
- [x] **Independent participant views** - Separate shared creature locations
      from each participant's focused character, displayed map and camera. A
      player follows their own character; the DM can focus any character on any
      map without moving other viewers. Authenticated per-session observers,
      assigned-character following, independent DM focus and shared-session
      synchronization are implemented.
      Native multi-client, authority/reconnect and per-map camera tests cover
      ownership, viewpoint changes and revoked or replaced observers. Remaining
      gameplay regressions, exploration and release acceptance are tracked under
      [Local Hosting, Backups and Multiplayer](#local-hosting-backups-and-multiplayer).
      Generic placement now waits for its first connected-world checkpoint before
      focusing; a real browser regression verifies the placement path.
- [x] **Render synchronized cross-grid projections** - Render visible off-map
      characters at their translated position, facing and animation. Resolve
      clicks and targeting to their original ID; do not duplicate state or grant
      sight through walls, floors or visually hidden roofs. Model loads are
      shared across refreshes and stale loads cannot reveal hidden/removed actors.
- [x] **Map-aware creature occupancy** - Translate foreign cells and body heights
      for supported, heightfield and flight movement. Preserve actual physical
      blockers without leaking local interior coordinates into exterior ranges.
      Keep local placement/selection lookups scoped to their map.
- [x] **Canonical character-sheet focus** - Opening a sheet, clicking/keyboard
      switching its tabs or focusing the remaining neighboring tab switches to
      the creature's actual map and position. Keep passive projected-token
      selection separate, preserve state, and refresh/unlock view controls.
      Report failed focus visibly without claiming success.
      Publish busy/ready combat availability for tab/view transitions so End Turn
      does not remain disabled after returning to the active creature. Exercise
      production services, same/cross-map tabs, keyboard and pop-out controls.
- [x] **Supporting terrain for visible projections** - Render a bounded preview
      of actual source-map terrain along character sight lines, including real
      support at narrow window edges. Preserve elevations/rotation/scale, avoid
      overlapping the active floor, remove hidden contexts and dispose resources.
      Keep this visual context separate from editable/navigation terrain.
- [x] **Roofless interior wall views** - Show shared physical walls and actual
      window/door openings on interior grids, including unfocused/empty maps.
      Keep upper storeys and ceiling/roof coverage out of the current view,
      preserve map rotations/scales, and handle interior-owned structures too.
      Retain original exterior roofs, physics/sight data and source ownership;
      cutaway meshes are cached, cleaned up and never saved as new geometry.
- [x] **Clickable physical doorway and stair transfers** - Click an actual
      opening/staircase for an Enter / Use stairs confirmation popup, not a radial
      action or proximity trigger. Persist validated geometry references and
      supported routes, charge approach/elevation/prone costs, reject blockers and
      unaffordable travel, and preserve canonical actors, resources, turn and other
      views. Save the destination with its paid ledger; roll back/refund failures.
      Include the two-floor proof, grid-aligned landings, actual treads visible
      through the upper stairwell, and centre/head sight through upper windows
      without losing solid floor/roof occlusion.
- [x] **Automatic entrance approach** - A distant door/stair click uses normal
      pathing to walk toward its source entrance, stopping at the closest point
      reachable with the remaining movement. Offer explicit traversal only when
      close enough and affordable; otherwise stop without crossing or resetting
      the turn. Preserve obstacle/occupancy rules and charge walking normally.
      New destinations, actor selections and Escape cancel the pending offer
      without refunding walking. Retain the existing free-play per-move allowance
      refresh. Verify actual animated movement and exact costs.
- [x] **Physical flight, windows, balconies and falls** - Confirm Fly through
      after paid 3D approach alignment, preserving physical altitude and flight.
      Add low/high window and bare-opening climbing, supported balcony landings,
      saved exterior holds, partial ascents/descents and free Drop through the
      shared falling pipeline. Preserve real wall/floor clearance and movement
      ledgers without granting a free turn or elevation jump. Commit cross-floor
      landing and fall damage together; retry failed saves without double damage.
      Include the three-floor/balcony proof and actual humanoid animation tests.
      Cross-map crossings remain explicit atomic save operations, not seamless
      automatic transfers.
- [x] **Surface-based flight and wall controls** - Route real ground/balcony picks
      into normal flying movement. Replace window-bound hold controls with wall
      targets and ground/platform Climb / Drop choices. Animate physical wall
      travel, partial progress, safe redirects, platform mantles and confirmed
      window-gap drops/re-grabs. Save independent physical grips and atomic catch
      damage, retain exact movement costs, allow Take flight from a grip, and
      render empty interiors' physical floors. Wait for in-flight saves on focus
      changes without latching Changing map on an invalid checkpoint.
- [x] **Short animated window crossings** - Charge 5 ft to enter/exit when already
      at the opening, with genuine approach/ascent charged separately. Avoid
      synthetic hoist/settling charges and unnecessary centring detours. Switch
      a following view to the destination, animate with existing climb/recovery
      clips, then persist the final pose and movement. Keep confirmations brief
      and retain clear insufficient-movement/blocker errors.
- [ ] **Dedicated lateral climbing and corner routes** - Add suitable sideways
      clips and broader multi-face routing; current supported same-wall movement
      reuses available climb animations and never treats gaps as solid handholds.
- [x] **Curved shape foundation and playable proof** - Shared clipped ellipsoid
      and cylinder volumes support real cave chambers, arched tubes, hollow domes,
      walkable crenellated walls and round towers. Preserve physical support,
      ceiling/body clearance, sight, flight, connected-map transforms, cutaways,
      normal movement costs, Undo/Redo and legacy-compatible saving.
- [x] **Action-boundary routine autosave** - Retain safe movement waypoints in
      memory, but write routine scene changes only after the full action stops or
      finishes. Wait truthfully during movement, recheck queued/async captures,
      preserve atomic damage/resource/scene commits and derive saved local cells
      from the actual physical position rather than a transient movement target.
- [x] **Visual structure builder and resizing** - Replace numeric construction
      with illustrated cards, shared plain/battlement walls, arbitrary-angle drag
      previews and selectable diameter/height edits. Commit complete groups with
      undo, persistence, creature/connection guards and paid angled-wall climbing.
- [x] **Complete parametric building assemblies** - Generate a finite connected
      floor every 10 feet for new buildings/turrets, real switchback stairs,
      automatic editable windows, manually wall-dragged balconies with doors and
      rails, and physical roof/deck choices. Add anchored side/corner/height
      handles, 5-foot sizing with Shift fine adjustment, compound topology
      Undo/Redo and an explicit legacy-shell upgrade. Preserve interior edits,
      canonical actors/resources, independent views and action-boundary saves;
      cache unchanged floor geometry instead of rebuilding it on idle frames.
- [x] **Footprint-matched roofs and resizable wall features** - Offer rectangular
      and round building bases, square-fitting dome/pyramid profiles and round
      caps, with legacy-profile preservation. Add post-placement window
      width/height/sill and balcony width/depth handles, numeric sizing, true
      selection without edits, cancellation and release-only commits. Support
      small and multi-storey windows with floor-specific interactions, real slab
      grips, clearance denials, nearest wide-window entry and persisted Undo/Redo.
- [x] **Flexible floors, tall rooms and underground construction** - Add stable
      custom levels, 5-foot room-height increments, whole upper-slab removal,
      multiple rectangular floor openings/fill, and real supported stair flights
      for larger gaps. Add independent cellars extending beyond building bounds
      with optional connected stairs or animated ladders. Protect occupied edits,
      preserve interior data and movement/resources through Undo/save, and use
      real lower-floor falls. Restore the Castle wall preset with parallel flush
      stairs and castle-style Turret defaults with a playable crenellated deck.
- [x] **Movable battlement stairs and underground editor visibility** - Add
      independent stair direction/side/position, direct position handle and
      compact automatic switchbacks for tall walls. Preserve real tread/landing
      navigation, step/headroom checks and paid movement. Add Show underground
      before cellar selection, through-ground ghosts, selectable outlines and
      chosen-level handles with reversible render-only materials and cached
      previews. Identify structures on-map and highlight cellar targets in gold;
      filter targets by actual access/inner-footprint fit.
- [x] **Whole-structure movement and solid switchbacks** - Add centre drag handles
      for placed buildings and other shapes. Carry interior maps/lattice/content,
      but preserve all creatures' world positions and reject occupied-structure
      edits. Make new switchbacks solid masonry with the highest flight nearest
      the wall; spread higher flights outward instead of floating above or burying
      lower runs. Preserve earlier saved recipes until explicit editing.
- [x] **Generated castle cellars and dungeon wings** - Use the native Cellar
      feature for intact, cliffside, mountain and ruined castles. Add connected
      storage and deeper multi-room dungeon levels extending beyond the keep,
      with real editable walls, doorways and supported stairs. Keep compact sites
      usable, preserve map/landform bounds and existing underground structures,
      save the layout recipe and refuse generation that would erase authored
      underground rooms.
- [x] **Snap buildings into compound structures** - Snap compatible building
      faces/edges together to create connected wings, L/U-shaped buildings,
      courtyards and other interesting footprints instead of isolated boxes.
      Preview alignment and allow cancellation before committing. Define
      shared-wall/opening handling and floor-height connections explicitly so
      joined buildings are usable spaces, not overlapping sealed shells.
      Reuse existing construction parts; preserve editing, Undo/Redo, interiors
      and campaign persistence. Do not silently move occupied structures or
      replace existing manual work.
      Rectangular same-elevation joins now have real shared-wall cuts, immutable
      floor/topology previews, actor-safe atomic history and stable saved floor
      identities. Public controls support Cancel, Apply and disconnect/edit;
      real paid walking and five-foot member-floor crossings are verified.
      Public cutaways consume exact authorized floorContext references and
      preserve each joined room's ceiling without private building records.
- [x] **Biome geometry features** - Seed bounded caves/tunnels, dedicated town,
      city, fortress and ruined-city layouts, and occasional forest/desert castle
      ruins. Theme masonry/roofs/rock, preserve manual work and avoid flora overlap.
- [x] **Biome-family generation review** - Condense the terrain picker from the
      legacy 58-item taxonomy to 13 family buttons while retaining every old
      biome key as a selectable variant. Review the variant and only the choices
      supported by that family before generation, including terrain character,
      settlement footprint, castle topology/outskirts, cavern entrances and
      asset density. Persist the resolved versioned recipe so locked seeds and
      saved maps can reopen the same review defaults. Cancel remains atomic, and
      legacy saved biome identifiers continue to load without migration.
- [ ] **Connected-floor outline authoring (later)** - Add a closed straight-line
      native-building footprint through the current manual-planning workflow or
      its exterior-authoring extension, not the removed Build menu. Generate a
      hollow exterior and separate floor grids from that
      outline. Complete when the endpoints meet; support preview/cancellation
      and an atomic build without partial structures or maps.
- [x] **Portal connections and transfers** - Add a portal with an entrance and
      exit at arbitrary locations: on the same floor, across floors, outside,
      or on a separate map in the same campaign. Unlike physical connectors,
      portal endpoints do not require aligned walls, floors or a physical route.
      Support creation, editing and removal from the planner, safe authorized
      travel and landings, persistence and existing campaigns. Snap endpoints
      to the five-foot grid, allow one-way or bidirectional travel per portal
      with no additional movement cost, and keep portals opaque: no seeing or
      targeting through them.
      Implemented: the planner supports same-room, cross-floor, outside and
      existing-map portals, one-way in either direction or bidirectional, with
      editable endpoints and safe saves. DM viewing needs no creature; player
      travel is host-authorized and does not expose the hidden destination.
- [ ] **Native building authoring extensions (later)** - Add curved exterior
      outline/circle authoring and further shape editing after the connected-floor
      footprint workflow. Shaped interior rooms do not complete native exterior
      authoring. Existing parametric footprint/diameter/storey resizing, windows,
      balconies, roof styles and any-angle straight walls are implemented.
      Tall rooms, floor removal/cutouts and independent cellars are implemented.
      Editing/removing the exterior of an opt-in enlarged Hearthfold interior
      also remains an authoring follow-up, not unfinished pilot furnishing.
      Cut/carving remains undecided and is not required for the first builder.

---

## Settlements, Natural Caves and Campaign Locations

Captured 2026-11-05. These are open improvements, not claims that the current
building/map foundations already provide the finished experience. Check an item
only after its acceptance criteria are verified.

Confirmed direction: start with S1 (restrained windows) and S2 (actual castle
layout variation). S1b window composition is implemented. S4 has been reopened
after a second visual rejection; passing traversal tests did not establish
convincing castles or landforms. S3 and the independent S5 location branch remain open,
with S6 after S5. Use a hybrid interior model: ordinary floors stay physically aligned;
special castle/dungeon interiors may be explicitly separate, larger encounter
maps. This does not convert existing buildings or authorize automatic creature
transfers.

### Near-term generation and architecture

Replace generated biome assets across the 48 selectable variants with a cohesive
Hearthfold style. Five more variants are temporarily hidden pending their asset
gaps. Retain the playable grid, physical terrain, connected rooms and editing
tools while reassessing each biome's appearance. The user said the initial
Temperate Forest preview looks good; its density remains unchanged. Cave tiles
should follow the asset pack's modular design. The current scope is biome
generation; replacing non-biome assets is undecided.

New buildings and intentional revisions follow the approved
[building composition/playability standard](docs/BUILDING-STANDARDS.md).
Its color rules permit and encourage suitable variation in merchandise and
props, not just the four initial shelf finishes.

- [ ] **Hearthfold v2 replacement pilot** - **Audit complete locally; pilot
      needs approval.** The inventory assessed 533 runtime and source records
      outside Alder Court. Start with the six recommended decorative assets
      (bread loaf, gold ingots, shelf jars, grass tuft, armor pile and wine
      bottles). Verify protected source/license, fit, materials, contacts and
      saved-placement compatibility before replacing anything. Keep Alder and
      shared assets it depends on unchanged. The wider biome and Camps rollouts
      remain separate; no models were replaced by the audit.
- [ ] **Hearthfold-native generation rebuild (remaining rollout; paused)** - Replace
      the old asset-driven generation approach with new composition designed
      around the Hearthfold kits, not new cladding on old layouts. Owner:
      [HF-BIOMES session](agent-host-session://ahp-session/df72c958-e7e9-48fc-bf03-11dc68edf61a).
      Working area: protected kit metadata, building/scene generation, physical
      construction and interior integration, rendering and focused tests.
      Keep saved maps and shared gameplay systems intact; movement and tactical
      views are owned by separate work. Do not silently fall back to the old
      generator for new Hearthfold construction. The building pilots below are
      implemented; automatic Village/City/Castle composition and the remaining
      visual rollout are still open. This is not an active archived-session claim.
  - [x] **Furnished cottage pilot** - Build one
        authentic Hearthfold cottage with an aligned, enterable and furnished
        interior. Match actual kit proportions, openings and gameplay geometry;
        verify host/player appearance, navigation, visibility and save/reopen.
        Prepare a separate preview without replacing the user's maps, then stop
        for the user's visual and interaction review before expanding.
        Progress: a separate **Hearthfold Native Cottage Pilot** campaign now
        contains one 6 m x 6 m modular cottage, a furnished connected floor and
        a test creature. Its authored modules retain their proportions; the
        doorway, landing and connected floor are physically aligned. Real-model
        checks cover host and player rendering, creature entry, furnishing
        clearance, door state and save/reopen. The pilot has a fixed footprint,
        uses the existing functional door leaf, and treats the kit's opaque
        window panes as closed, non-traversable walls. It is not yet a new
        selectable village generator. User likes the overall cottage and noted
        that the rug clashes, the door fit could improve, and the entrance looks
        raised. A separate **Hearthfold Cottage Refined** preview uses a grounded
        intermediate step and a woven rug, and its procedural door sits at the
        opening's outside face. The matching kit door remains pending; its visual
        must follow physical door state and player visibility, not remain closed
        when opened. The user approved the refined cottage.
        Test follow-up complete: the cavern renderer fixtures now use current
        terrain metadata; the full 280-suite unit selection passes.
  - [x] **Two additional native buildings** - Create
        a compact log home and a village shop with genuinely distinct silhouettes,
        furnishings and enterable interiors. Show both together for user review,
        preserving the approved cottage and existing maps. Owner:
        [HF-BIOMES session](agent-host-session://ahp-session/df72c958-e7e9-48fc-bf03-11dc68edf61a).
        Working area: kit-native composition, linked interiors, protected assets,
        collision, player visibility, persistence and focused tests.
        Progress: **Hearthfold Village Building Showcase** places the log home,
        approved cottage and shop on one separate map. Each has a furnished
        connected floor and aligned doorway; real-model host/player, travel and
        save/reopen checks pass. The user liked both examples.
  - [x] **Two-storey native townhouse pilot** - Build
        a distinct Hearthfold townhouse with furnished connected floors, a real
        usable staircase and physically aligned shell. Show it alongside the
        approved examples on a separate preview map. Owner:
        [HF-BIOMES session](agent-host-session://ahp-session/df72c958-e7e9-48fc-bf03-11dc68edf61a).
        Working area: native storey/roof composition, stair openings and
        traversal, interior furnishings, protected assets and host/player views.
        Progress: a brick-and-timber townhouse now has two furnished connected
        floors, a tile-aligned opening and a matching 15-tread straight stair.
        Host/player travel, loading fallback and save/reopen checks pass;
        **Hearthfold Townhouse Showcase** was reviewed and approved. Nearby buildings can
        still appear as simplified legacy shells while viewing an interior;
        native exterior context for neighboring structures remains to be done.
        Test follow-up complete: the rotated spell fixture uses supported
        map-local walls/openings and passes; see the completed rotated-origin
        spell regression below.
  - [x] **Native village blacksmith pilot** - Create a
        distinct, enterable workshop using the Hearthfold smithy and construction
        kits, with an authentic forge, anvil and working space. Preserve existing
        maps and prepare a separate preview for user inspection. Owner:
        [HF-BIOMES session](agent-host-session://ahp-session/df72c958-e7e9-48fc-bf03-11dc68edf61a).
        Working area: kit composition, protected crafting assets, physical
        geometry, host/player views, furnishings and focused tests.
        Progress: the Village kit's open-sided workshop has two traversable
        bays, a roofless interior view, aligned posts and forge/workbench
        collision, and a Crafting kit quench trough. Built-in workstations are
        static, fixed fixtures rather than independently editable objects.
        **Hearthfold Blacksmith Showcase** was reviewed and approved.
  - [x] **Three village trade pilots** - Create a
        bakery, carpenter workshop and cooper workshop with distinct kit-native
        structures, relevant furnishings and connected, playable interiors.
        Preserve existing maps and prepare a separate showcase for review. Owner:
        [HF-BIOMES session](agent-host-session://ahp-session/df72c958-e7e9-48fc-bf03-11dc68edf61a).
        Working area: protected kit metadata and assets, building composition,
        physical construction, interior integration, host/player views and tests.
        Progress: a brick bakery with a storefront and oven, a wide-opening
        carpenter workshop with lumber storage, and a hipped-roof cooper shed
        with barrel-making equipment now have separate connected interiors.
        The workstations are static models. Host/player entry, physical
        alignment and save/reopen checks pass. **Hearthfold Village Trades
        Showcase** was reviewed and approved; existing campaigns are unchanged.
  - [x] **Weaver, tailor and herbalist pilots** -
        Build three distinct kit-native buildings with their trade-specific
        work areas, connected playable interiors and a separate review showcase.
        Owner: [HF-BIOMES session](agent-host-session://ahp-session/df72c958-e7e9-48fc-bf03-11dc68edf61a).
        Working area: protected kit assets, building composition and geometry,
        furnishings, connected floors, host/player rendering and focused tests.
        Progress: a two-storey weaver with a loom and usable straight stairs, a
        hipped-roof tailor with fabric and a worktable, and a stone herbalist
        cottage with drying herbs and a garden now have connected interiors.
        Workstations are static models. Host/player entry, stair travel,
        physical roof and doorway checks, and save/reopen pass. **Hearthfold
        Village Workshop Showcase** was reviewed and approved.
  - [x] **Healer, inn and tavern pilot implementation** -
        Build three distinct kit-native buildings with connected playable
        interiors, including guest rooms and a tavern common room. The inn
        should have a physically supported overhanging upper storey and the
        tavern a playable L-shaped footprint, following the kit reference.
        Preserve existing maps and prepare a separate review showcase. Owner:
        [HF-BIOMES session](agent-host-session://ahp-session/df72c958-e7e9-48fc-bf03-11dc68edf61a).
        Working area: protected kit assets, building composition, internal
        rooms and passages, furnishings, collision, host/player views and tests.
        Progress: three distinct pilots are assembled and validated for
        host/player use, including real-model stairs, roof, jetty, furnished
        routes, fallback and save/reopen. **Hearthfold Village Venue Showcase**
        preserves these pilots. The subsequent enlarged inn and L-shaped tavern
        resolve the original size/layout follow-ups; the inn has four working
        guest-room doors. Later seating, stock and lounge implementation is
        complete below. Final whole-room furnishing acceptance is separate.
  - [x] **Playable-scale building interior implementation** -
        Keep the existing exterior models as representations while making
        interiors large enough to explore and play in, according to each
        building's purpose. Start with one inn: a tavern-like ground floor and
        an upstairs hallway with multiple small guest rooms. The user chose
        doorway transitions to separate interiors; direct sight and spell
        targeting across the exterior boundary are not supported in this pilot.
        Progress: the original **Hearthfold Playable Inn Pilot** remains saved.
        In response to review, its revised generator uses the Furniture &
        Interiors straight stair, a guarded one-square upper opening, continuous
        plaster-and-timber walls, four working doors and varied guest rooms.
        The straight stair costs 20 ft from its lower landing. Real-model
        host/player door and stair travel, safe descent, room routes and
        save/reopen have passed. The separate **Hearthfold Revised Inn Test**
        campaign remains saved. Follow-up fixes remove individual stair
        movement outlines, limit the native straight staircase's lower-floor
        selection to its foot, and correct the desk and padded chairs. Focused
        tests and real-model host/player travel pass; the user said the separate
        **Hearthfold Inn Follow-up Test** looks good. A proportional overview
        now prepares separate interiors for all 14 enclosed starter buildings;
        the smithy, carpenter and barn retain native/open floors. Final
        furnishing acceptance is tracked below. Linked-exterior authoring
        remains in Native building authoring extensions. Preserve existing saves.
        Owner: [HF-BIOMES session](agent-host-session://ahp-session/df72c958-e7e9-48fc-bf03-11dc68edf61a).
  - [ ] **Existing interior review (implementation complete; final visual signoff pending)** -
        Review built pilots for playable scale, furnishings and traversal before
        adding more building types. Start with the unreviewed L-shaped tavern,
        then the revised chapel. Preserve existing campaigns and pause for user
        inspection in small batches; resize only where the review warrants it.
        Progress: the original L-shaped tavern is open with a visitor inside;
        host/player entry and interior routes pass with real models. The user
        requested a larger L-shaped interior after reviewing its roughly
        27-by-27-foot footprint and 13-foot-wide arms. The approved replacement
        is a single-floor 60-by-45-foot L with 20-foot-wide arms, linked to the
        existing exterior representation by a doorway. An opt-in furnished
        pilot now passes real-model host/player movement and save/reopen checks;
        **Hearthfold Larger Tavern Review** is open as a separate campaign with
        a visitor inside. The user reported missing interior windows and a
        misoriented shelf; a tested follow-up adds opaque Hearthfold interior
        windows and turns the shelf toward the room. The existing review
        campaign has been updated and reopened for inspection. Editing or
        replacing its linked interior through the planner remains blocked. The
        user requested an inn window review followed by an assessment of the
        remaining existing interiors: enlarge only where needed for play, with
        suitable furnishings, inward-facing furniture and logically aligned
        interior/exterior windows. The separate inn now has matching windows on
        both floors, including windows in all four guest rooms; its east-wall
        shelf faces inward. The guarded update was applied and saved in
        **Hearthfold Inn Follow-up Test**. New opt-in 50-by-40-foot
        chapel and 35-by-25-foot village-shop interiors retain their exterior
        representations and add appropriate furnishings and matching windows.
        Separate **Hearthfold Larger Chapel Review** and **Hearthfold Larger
        Shop Review** campaigns are saved for user inspection. Real-model
        host/player movement, window visibility and save/reopen checks pass.
        The chapel review now has its candle racks facing the pews and twelve
        pews in six side-by-side pairs; the existing campaign was updated and
        saved without replacing other content.
        The log home, cooper and herbalist now have separate furnished
        35-by-25, 40-by-25 and 35-by-30-foot interiors, with windows projected
        from their exterior facades and reachable work areas. Their original
        compact versions remain unchanged. **Hearthfold Compact Interiors
        Review** contains all three and awaits user inspection; real-model
        host/player movement, wall cutaways, location switching and
        save/reopen checks pass. The earlier compact-review campaign retains
        these original dimensions.
        **Hearthfold All Buildings Review** places all
        17 existing building exteriors on one sprite-free DM map. Each entrance
        opens its existing or enlarged interior for viewing without a creature;
        all entrances and save/reopen pass real-model browser checks. A separate
        **Hearthfold Grouped Buildings Review** now groups the seven expanded
        interiors apart from the ten not yet expanded, with no creatures.
        All entrances and save/reopen were rechecked. The user requested a
        consistent expansion proportional to exterior size for enclosed
        buildings, no expansion for open workshops or barns, removal of
        unnecessary entrance steps, and investigation of the barn roof gap.
        A new proportional overview generator now groups 14 enclosed interiors
        separately from the open blacksmith, carpenter and barn. New versions use
        level entrances except the chapel, which keeps its native steps. The
        approximate guideline is 1.75 times exterior dimensions, adjusted for
        purpose: cottage 30 by 25 ft, log home 30 by 20, shop 35 by 25, tailor
        40 by 25, herbalist and cooper 35 by 25, healer 35 by 30, bakery,
        townhouse and weaver 45 by 30, and merchant 55 by 35. The accepted inn,
        L-shaped tavern and chapel layouts remain 60 by 40, 60 by 45 and
        50 by 40 ft, respectively. The townhouse, weaver and merchant have
        furnished upper floors with guarded straight stairs; new windows follow
        their facade positions. The barn
        uses full-width gables. Existing campaigns are unchanged. Unit and
        real-model checks cover entrance travel, furniture access, window
        cutaways, player stair travel and save/reopen. The separate
        **Hearthfold Proportional Buildings Review** campaign is open for
        visual inspection. The next overview now furnishes each building for its
        purpose, including stocked trade interiors, tavern booths and bars, six
        healer beds, herbs and bakery equipment. Homes remain modest and the
        chapel keeps its twelve pews. Real-model checks cover clear entrances
        and furniture access in all 17 buildings, and five-foot window reach in
        the 14 enclosed interiors, including the inn's upper floor. The chapel
        also has interior panes for the four narrow gable windows. The separate,
        sprite-free **Hearthfold Furnished Buildings Review** campaign is open
        for user inspection, with 14 expanded buildings grouped apart from the
        three open buildings.
        Latest review (2026-11-29): interior windows are reported misplaced
        across the buildings, with chapel panes facing incorrectly and
        protruding from the walls. The furnished rooms still look too sparse.
        The correction plan was approved and its implementation is complete. Keep the accepted room
        sizes and preserve existing campaigns. Start with chapel, merchant and
        herbalist models for review before rolling the furnishing baseline
        across all 17 buildings. Traversal checks alone do not constitute
        visual approval. The first three buildings are approved. The reported
        missing wall around the chapel window opposite the entrance is now
        corrected with physical masonry around its measured arch, while
        preserving a clear centred climbing reveal and exterior window heights.
        The first correction batch remains intact: window
        panes now share their playable opening centres, face into the rooms
        from glass-plane pivots, and mount on the actual wall envelope. Chapel
        interior trim is shallow without changing the exterior or window
        traversal rules. The merchant now has 34 stocked shelf units, two
        product aisles, display tables and a back-wall sales counter; its
        cross-aisle, stairs and windows remain accessible. The herbalist has
        twelve hanging drying racks, five stocked shelves, preparation tables
        and additional supplies. Real-model access checks pass for both
        merchant floors, the herbalist and chapel. A separate, persisted
        **Hearthfold Interior Correction Review** retains all 17 exteriors
        without creatures. The remaining furnishing rollout is implemented and validated:
        five booths span the tavern's usable left
        wall, the inn has seven fully seated downstairs tables and a small
        upstairs shared lounge without changing its four guest rooms. The
        tailor has substantial fabric and yarn stock; both weaver floors are
        deliberately cluttered with work supplies and domestic possessions,
        including an upstairs central stock island and sorting tables.
        Bakery, village shop, cooper, healer and homes have purpose-specific
        additions. Carpenter and barn stock is increased vertically without
        closing their small existing routes; the smithy's already occupied
        forge, anvil, quench, grindstone and workbench layout remains intact.
        Actual model bounds and five-foot circulation checks pass on every
        floor, including doors, windows, stairs and the central shelves' front
        access. Validation: 414 focused unit checks, the real-model chapel
        regression and two isolated browser checks pass; lint, layering and
        type contracts pass. The separate **Hearthfold Full Interior Review**
        contains all 17 exteriors and 22 maps without creatures. Its portable
        backup and exact database close/reopen persistence are verified.
        Whole-room rendered views have been inspected. The full review is open
        in VS Code for user inspection; visual approval of the rollout remains
        outstanding.
        Adjustable-clutter control is still deferred.
        Remaining work is the explicit final visual signoff below, not another
        active furnishing rollout.
    - [x] **Correct interior windows (implemented)** - Author windows against
          actual interior walls, with correct model facing, alignment and depth,
          especially the chapel pieces. Retain the exterior's general wall/floor
          arrangement rather than exact projected coordinates. Keep access
          pairing independent from decorative placement and preserve creature
          size checks, climbing, falling and bidirectional travel. The placement
          correction is accepted. The chapel surround is sealed and verified
          with 2,000 real-model samples and host/player window traversal.
    - [x] **Fill merchant retail space (approved)** - Stock most usable wall
          sections, add substantial grouped goods, crates, barrels and central
          displays, and furnish the sales counter as a working area. Keep the
          upper residence lived-in rather than treating it as a warehouse.
    - [x] **Fill herbalist work areas (approved)** - Repeat hanging drying
          racks across usable wall sections and around preparation areas, with
          abundant herbs, jars, plants and purpose-specific supplies.
    - [x] **Full-length left-wall tavern booth implementation** - Place repeated booths against
          the full usable left wall from the entrance, with facing benches,
          back-to-back dividers and tables. Fill the other seating areas
          appropriately and retain a stocked bar.
    - [x] **Increase inn seating and add an upstairs shared lounge** - Add fully
          seated tables downstairs and furnish the bar more completely. Fit a
          small shared sitting area upstairs while retaining all four guest
          rooms and safe stair access; present any required structural change
          before applying it.
    - [x] **Stock the tailor** - Add substantial fabric, yarn, baskets, stocked
          shelves and cutting-table supplies rather than isolated bundles.
    - [x] **Clutter both weaver floors** - Make this the deliberately crowded
          house, with yarn, fabric, work supplies, storage and domestic
          possessions on both floors, while preserving usable work and access.
    - [x] **Complete the remaining purpose-specific furnishing implementation** - Stock
          bakery flour, preparation equipment and bread displays; fill village
          shop shelves and grouped wares; cluster cooper, carpenter, smithy and
          barn materials around their work areas. Preserve the healer's six-bed
          treatment layout and strengthen medicine, bedding and treatment
          supplies. Keep homes and townhouse interiors modest but lived-in;
          preserve the chapel's approved pews, candles, aisle and altar.
    - [ ] **Final visual acceptance of furnished interiors and palettes** - Reserve five-foot
          circulation before filling storage, work, sales and seating zones.
          Verify furniture facing, wall placement and supported surface clutter,
          then inspect whole-room and closer views of every floor. Recheck
          DM/player windows, routes and save/reopen. Prepare a separate revised
          review campaign. Technical checks, whole-room inspection, saved
          reviews and backups are complete. Remaining: the user's final visual
          signoff on the full furnishing rollout and its shelf/fabric colors.
          Completed implementation above is not a claim that this signoff occurred.
    - [x] **Restrained standing-shelf finish implementation** -
          Replace the repeated green paint with saved natural-wood, original
          green, dusty-blue and muted-burgundy finishes. Recolor painted timber
          only; preserve the merchandise, unpainted wood, texture detail and
          existing geometry. Herbalist shelves should be mostly green with some
          wood, weaver shelves a stable mixed palette, and merchant/village-shop
          sections coordinated by color. Other homes and venues should remain
          mostly wood with restrained accents. Verify real rendered pixels and
          save/reopen without reshuffling finishes. Prepare a separate palette
          copy of the furnished review; do not regenerate or move furnishings.
          Implemented on 103 standing shelves in the separate **Hearthfold Shelf
          Palette Review**, open in VS Code. Real-model pixel comparisons retain
          merchandise, unpainted wood and alpha exactly. Building themes,
          unchanged furniture poses, the live saved choices and exact database
          close/reopen persistence are verified. The original furnished review
          remains unchanged; the palette review has its own portable backup.
          Validation: 171 unit checks and two isolated browser checks pass;
          scoped lint, layering and type contracts pass. Final color acceptance
          is consolidated in the visual-signoff item above.
    - [x] **Tailor cloth-bolt variety implementation** - Give fabric
          stock purpose-appropriate, saved color combinations rather than the
          same repeated source colors. Recolor the cloth selectively; preserve
          its supporting crate, texture detail, geometry and existing placements.
          Verify real rendered variation and save/reopen in a separate review.
          Four saved combinations now vary the upright and unrolled fabrics
          without changing the crate, hardware, geometry or placements.
          Real-model pixel checks verify every main fabric color changes while
          crate pixels and alpha remain identical. The separate **Hearthfold
          Tailor Fabric Review** preserves the palette review and all original
          buildings, with its own portable backup and exact close/reopen
          verification. Validation: 172 unit checks and two targeted browser
          checks pass; scoped lint, layering and type contracts pass. Final
          color acceptance is consolidated in the visual-signoff item above.
  - [ ] **Usable Hearthfold building windows (opt-in implementation complete; wider integration pending)** -
        Make every visible window an
        entrance and exit, including open workshops, shopfronts, chapel glass,
        and upper floors. Match clearance to creature size: normal windows fit
        Medium or smaller creatures, small windows fit Small or Tiny creatures,
        and Large creatures require larger windows. Keep each separate-interior
        representation linked to its corresponding exterior access point,
        without requiring perfect position matching. Interior panes should
        follow the same general wall/floor layout, face into the room and sit
        flush against the actual interior walls. Preserve actual exterior
        window height, climbing, falling, player visibility and saved campaigns.
        Ensure furnishings do not block access and verify both directions for
        host and player. Existing physical windows now check creature size. An opt-in
        review prototype connects the registered separate-interior windows,
        the chapel's four narrow gable panes, and the smithy, carpenter and barn
        windows. Small windows admit Small or Tiny creatures; climbing, flying,
        holds, descending, falls, player commands and save/reopen are exercised
        against real models. Upper windows behind an overhang require flying or
        another physically supported approach rather than climbing through the
        overhang. Direct sight and targeting through separate interiors and
        broader generation integration remain unfinished; keep this prototype
        explicitly opt-in until those are addressed and the review is complete.
  - [ ] **Adjustable building supplies and clutter** - Allow the DM to vary the
        amount of supplies, merchandise and clutter in an individual building
        without changing its floor plan. Retain purpose-appropriate props,
        essential fixtures and clear routes to doors, windows, stairs and work
        areas. Defer this control until the default furnished layouts have been
        visually approved; do not implement it as part of the current correction.
  - [ ] **Massively expanded interior exceptions** - Add one or more buildings
        that intentionally depart from the normal proportional interior scale
        and expand massively inside.
  - [ ] **Multi-storey and cellar variants (paused; hatch pilot pending)** -
        Include varied numbers of above-ground floors and optional playable
        cellars rather than giving every building the same layout. Inspect the
        Hearthfold `HF_Mod_Found_CellarHatch_2m_01` source candidate and use
        appropriate cellar doors, supported access and purpose-specific rooms in
        a small review pilot. The kit reference describes an animated open/close
        hatch; it is currently a source-only asset, not a runtime model. Keep
        protected assets, door state, host/player traversal and existing saved
        maps safe; do not roll out before review.
        Owner: [HF-BIOMES session](agent-host-session://ahp-session/df72c958-e7e9-48fc-bf03-11dc68edf61a).
  - [x] **Merchant residence, barn and chapel pilot implementation** -
        Build three distinct kit-native buildings with connected playable
        interiors. The merchant's shop should have an overhanging upper
        residence; the barn and chapel should use their own agricultural and
        sacred layouts and props. Preserve existing campaigns and prepare a
        separate review showcase. Owner:
        [HF-BIOMES session](agent-host-session://ahp-session/df72c958-e7e9-48fc-bf03-11dc68edf61a).
        Working area: protected kit assets, building composition, collision,
        furnishings, connected floors, host/player views and focused tests.
        Progress: three separate structures are assembled and validated for
        host/player use, including real-model roofs, chapel doorway and steps,
        barn entrance, merchant stairs, furniture support and save/reopen.
        **Hearthfold Village Landmark Showcase** preserves these pilots.
        The user flagged the chapel's corner protrusions and green details.
        The corner post now omits the separate oversized, mossy buttress
        components; host/player rendering and fallback are tested, and the
        revised appearance was followed by the approved chapel/window correction
        batch above. The barn retains its native open passage; closable barn
        doors would be a separate feature, not unfinished pilot construction.
  - [x] **Hearthfold Interiors pack integration for the city batch** - Surveyed
        all 244 static originals and 18 animated variants from the new dedicated
        pack. Selected and protected 16 suitable domestic/noble fixtures for
        all four city residences without replacing their approved layouts or
        shared interactions. Real model loading, save/reopen and measured
        furnishing/approach checks pass on all ten floors. Future buildings
        must consider this pack alongside the existing full source collection.
        The completed-building catalogue review below remains separate work.
  - [ ] **Completed-building interior catalogue and sprite walkthrough** -
        Review built Hearthfold buildings for useful, relevant assets from the new
        Interiors pack: original homes/trades/venues, farm buildings,
        source-native village support, homes and mills, and the city residences.
        Check purpose, capacity, furnishing density, architectural identity,
        functional faces and circulation; propose selective improvements rather
        than replacing everything. For sites still awaiting signoff, walk the
        healer, inn, tavern, farm buildings and city interiors at sprite height
        as DM and assigned player. Check doors, windows, stairs, clearance and
        reconnect; reuse accepted cottage, longhouse and mill evidence. Keep
        guardhouse, stable, gatehouse and city-wall signoff in their entries
        below. Preserve saved user content; do not regenerate existing campaigns.
  - [ ] **Village and city building backlog** - Generate appropriate buildings
        by settlement size and purpose; no settlement needs every entry. Each
        type needs genuine structural and interior variation, not just a reskin.
        Completed village batch: family cottage, longhouse, windmill and watermill.
        All four source-backed exterior/layout concepts are approved: a
        4-6-person family home with a sleeping loft, a 10-12-person communal
        longhouse and two grain mills for 2-3 workers each. Four exteriors,
        eight furnished floors, seven linked entrances, 25 mapped windows,
        full-size static milling equipment and animated sails/wheel are
        implemented. Review corrections fit interior glazing and full-frame
        interaction, remove opaque window shadows and duplicate terrain water,
        retain walls below mill windows, fit the windmill arch and longhouse
        loading doorway, and vary saved blanket colours. Upper stair openings
        show only three descending, uncompressed treads rather than a full
        lower flight. Redundant flat-room geometry subdivision is removed;
        measured mill transitions are approximately 0.3-0.5 seconds.
        Physical access, portable backup and real save/reopen checks pass.
        The corrected playable review is saved separately from the original;
        this batch and its review corrections are accepted.
        Shared interaction consistency: old/new window frames and staircase
        bottom areas use the same host/player hit-target path, not separate
        building-specific controls.
        Interior movement, including flat rooms without terrain volumes, now
        selects the shared collision-aware route around existing furniture
        bounds. Regression checks exercise click-to-walk and the animated path,
        not only a directly invoked route planner.
        Routing now includes fractional clear-space waypoints and exact floor
        approaches around furniture rather than excluding partially occupied
        squares. The blue outer reachability perimeter remains, without outlines
        around enclosed obstacle holes.
        Completed city-residence group: all four city residences below are
        implemented and reviewed.
        Full-pack audit found modular components rather than dedicated urban
        prefabs. Four distinct source-backed compositions and capacity briefs
        received architectural and capacity approval, including matching native
        railings on both ends of the tenement galleries. Ten furnished floors,
        eight independently entered rented rooms, six self-contained flats,
        13 exterior doors, six stair flights and 95 mapped windows are saved in
        a separate city review. All 48 bounded passage checks and isolated player
        assets on all ten floors pass. Measured furnishings have no overlaps,
        blocked door/window approaches or frame intersections. Type, layering
        and focused shared/legacy behaviour checks pass. The new Interiors
        pack supplies 16 suitable fixtures. Review corrections move the first
        apartment stair and landing guards clear of the hall wall, restrict
        same-map doors to state controls, and clear the full widths of internal
        doorways with targeted furnishing adjustments. Saved review content is
        preserved rather than regenerated. The user accepted the current city
        review and requested committing this batch;
        the original village campaign and its current user state are untouched.
        Illustrative candidates and distinguishing needs:
    - **Village residential**
      - [x] Modest cottage.
      - [x] Compact log home.
      - [x] Family cottage (completed and reviewed).
      - [x] Farmhouse with food storage and a yard (visually accepted).
      - [x] Longhouse with shared living space (completed and reviewed).
    - **Village trades**
      - [x] General shop with counter and goods.
      - [x] Blacksmith with forge and anvil.
      - [x] Bakery with oven.
      - [x] Carpenter workshop.
      - [x] Cooper workshop.
      - [x] Weaver workshop with loom.
      - [x] Tailor shop.
      - [x] Herbalist cottage with supplies.
      - [x] Healer's cottage.
    - **Village support**
      - [x] Inn with guest rooms (enlarged pilot and four working doors implemented).
      - [x] Tavern with common room (60-by-45-foot L-shaped pilot implemented).
      - [x] Barn with hay and equipment (native/open pilot implemented).
      - [x] Stable with animal stalls (visually accepted).
      - [x] Granary (visually accepted).
      - [x] Storehouse (visually accepted: 2–4 workers,
            substantial mixed stock, delivery aisle, packing and tally desk).
      - [x] Shrine (visually accepted: covered columned
            rotunda for about six, apsidal neighborhood shrine for 8–12, and
            an uncovered ribboned cairn/wayside altar).
      - [x] Chapel (enlarged pilot, furnishings and window-surround corrections implemented).
      - [x] Watch post (visually accepted: native Village tower
            for 2–4 guards, roofed Camps lookout for two, and a palisade
            gate/checkpoint with a single-level staff shelter).
      - [x] Windmill with machinery and surroundings (completed and reviewed).
      - [x] Watermill with machinery and surroundings (completed and reviewed).
    - **City residential**
      - [x] Compact row house (completed and reviewed).
      - [x] Multi-storey townhouse.
      - [x] Tenement with independent rooms (railed galleries and eight rented rooms completed and reviewed).
      - [x] Apartment building with independent rooms (six self-contained flats completed and reviewed).
      - [x] Shop with a residence above (merchant pilot implemented; city-generation variation is separate).
      - [x] Larger merchant residence (courtyard house completed and reviewed).
    - **City commerce and trades**
      - [x] **Four-design batch — implemented, reviewed and accepted**:
            market hall, apothecary, butcher shop and city tailor. The six-pack
            survey and distinct source-backed exterior/interior concepts and
            capacity briefs are approved. Four exteriors and six purposeful
            floors now use shared assembly, partitions, doors, windows, stairs
            and furnishing helpers. Real-model placement, save/reopen and portable
            export are verified. Local QA covers 128 regression cases, 114
            traversable passage checks and six isolated player-floor exports.
            The two rear upper apothecary windows retain the approved lower-wing
            roof obstruction; climbing remains unavailable there by user choice.
            Earlier accepted designs and saved campaigns are untouched.
      - [x] Wall-fixture review corrections: all 21 intended wall-backed shelves,
            cabinets and fitting mirrors use measured backs against their real
            wall faces. Clear wall sections avoid window trim; fixture counts,
            room programmes, unrelated furnishings and the user's view are
            preserved. Corrected review and portable backup are saved and reopen.
      - [x] User walkthrough of the separate four-building commerce review:
            final wall-fixture corrections accepted; local commit requested.
      - [x] Market hall.
      - [x] Apothecary.
      - [x] Butcher shop.
      - [x] Tailor shop.
      - [x] **Next four-design batch - source survey and concepts prepared**:
            jeweler, larger bakery, city smithy and city carpenter. The seven-pack
            inventory covers 763 static originals, including Interiors and Loot
            Items; 410 relevant pieces were rendered and hash-verified. The
            proposal contains eight native exterior views, twelve furnished
            views and six activity plans. All six floors pass strict fixture-bound,
            aisle, floor-edge and stair-opening checks; 37 wall fixtures have
            measured backs about 0.01 foot from their walls and 56 tabletop
            stock placements use actual support surfaces. The script-free
            offline board passes desktop and 390-pixel mobile checks.
            Shared presentation helpers replace the duplicated legacy loop;
            legacy recipes and the earlier accepted export are unchanged.
      - [x] **Next batch architecture approval**: the user approved the jewelhouse,
            T-plan bakery, native-scale smithy and stepped carpenter office/workhall,
            their purposeful floor programmes and capacities, and requested
            implementation.
      - [x] **Next four city trades - implemented and locally qualified**:
            70 existing mappings reused and 54 missing originals protected
            (361 protected originals total). Shared composition and staging produce
            four sites and six playing floors in a separate seven-map campaign.
            The smithy retains its exact native footprint; enclosed dimensions
            and purposeful programmes match the approved concepts.
            All 118 focused regressions, layering, lint and typed contracts pass.
            Real qualification covers 76 passage checks, six isolated player
            floors, zero furniture/frame clashes or blocked approaches, and all
            37 intended wall fixtures within about 0.01 foot of their backing
            surfaces. Measured new stool contacts use existing seating actions.
            Exact save/reopen and the portable campaign backup are verified.
            Earlier accepted campaigns remain untouched; no push was requested.
      - [x] **City-craft playable walkthrough**: the user accepted the separate
            jeweler, bakery, smithy and carpenter review and requested a local
            commit. Both the concepts and the playable result are accepted;
            publication remains a separate request.
      - [x] Jeweler's shop (implemented, reviewed and accepted).
      - [x] Larger bakery (implemented, reviewed and accepted).
      - [x] City smithy (implemented, reviewed and accepted).
      - [x] Carpenter workshop (implemented, reviewed and accepted).
      - [x] **Storage and hospitality batch - implemented, qualified and accepted**:
            warehouse, counting house, city inn and city tavern. Reused the
            complete 763-original seven-pack catalogue; rendered and hash-verified
            642 relevant candidates and inspected the source families needed
            for loading, records, hospitality, guest rooms and architecture.
            The private board presents four distinct source-native silhouettes,
            all nine furnished floors, 26 views and nine readable activity plans.
            All 128 selected originals are SHA-verified; measured fixture,
            ceiling, partition, aisle, stair-opening and capacity checks pass.
            The inn proposes ten private rooms for 18 guests and a real upper
            common room; the tavern proposes 46 ground and 20 upper seats with
            the full usable entrance-left booth run. The warehouse's upper
            loading dock now has no front rail or posts, as requested; every
            original deck/support face is retained. The other three designs
            and warehouse interiors remain exactly unchanged. All four revised
            architectures and capacities are approved. The user explicitly
            retained the tavern orientation as drawn rather than mirroring it.
            Reused 87 compatible source mappings and protected 41 missing
            originals (402 protected originals total), with the open loading
            platform derived in memory. All four buildings and nine floors use
            shared composition, doors, windows, stairs, furniture and persistence.
            The separate saved playable review and portable backup pass exact
            reopening; 131 available passage checks and nine isolated player
            floors pass. The user retained six physical lower-roof climbing
            constraints: two upper counting-house windows, two inn middle-floor
            side windows and two upper tavern side windows. Measured placement
            checks find no furniture intersections or blocked approaches; all
            75 visible frames are clear, 165 intended wall mounts meet their
            walls within 0.02 foot, and all 109 live seat/bed targets are pickable.
            All 198 focused regressions across seven suites, including the
            protected-source cases, pass; lint, layering and typed contracts pass.
            The user accepted the playable walkthrough and requested a local
            commit and the next building batch. Publication remains a separate
            request; no push or merge is included.
            The accepted craft commit and all earlier playable reviews remain untouched.
      - [x] Warehouse (implemented, reviewed and accepted).
      - [x] Counting house (implemented, reviewed and accepted).
      - [x] City inn (implemented, reviewed and accepted).
      - [x] City tavern (implemented, reviewed and accepted).
    - **City civic and landmarks**
      - [x] **Civic batch - source survey and concepts ready**:
            guildhall, town hall, courthouse and temple. The complete nine-pack
            catalogue contains 925 static originals, including all Temple and
            Castle pieces; 727 candidates across 54 families were rendered and
            hash-verified. Four distinct exteriors and seven furnished floors
            now have 22 views and seven activity plans using 104 selected
            originals. All floor, capacity, ceiling, stock-support, fixture,
            partition, aisle and stair checks pass. All 37 plan labels fit;
            the script-free offline board fits mobile and makes no external
            requests. Disposable legacy validation preserves the accepted
            20-view/six-floor recipes and furnishing counts exactly.
      - [x] **Civic batch - architecture/capacity approved**:
            the user approved all four complete proposals before source
            ingestion and implementation. Guildhall: 24 assembly and eight board
            seats; town hall: 24 public and eight council seats; courthouse:
            18 gallery, ten waiting/interview and four counsel seats; temple:
            48 nave and two quiet-prayer seats. Staffing, service, archive and
            ceremonial areas are furnished separately. Preserve all accepted
            buildings, campaigns and live previews; retain physical roof and
            creature-clearance constraints.
      - [x] **Civic batch - saved playable qualification complete**:
            implemented four approved exteriors and seven furnished floors using
            shared composition, doors, windows, stairs, mounting and seating.
            Reused 79 compatible mappings, protected 25 missing originals and
            restored the compact chapel corner post instead of retaining an
            uncropped buttress alias. Separate review: http://127.0.0.1:53482, campaign
            `c2d833b8-3555-4837-84cd-f8686a41f4ad`. Exact post-interaction reopen
            and portable backup pass. All 124 available passage checks, seven
            isolated player floors, 90 window picks, seven same-floor door picks,
            85 seating picks and 63 wall mounts pass; maximum mounting gap is
            0.0100000181 foot against a 0.02-foot limit. No captured furniture,
            frame or approach conflicts remain. Four upper guildhall windows
            retain the real lower assembly-roof constraint; physics is not
            weakened. All 104 original/envelope fingerprints, 230 initially selected local
            tests, lint, typed contracts and layering pass.
      - [x] **Civic batch - temple corner and shared floor corrections**:
            removed the oversized mossy corner projections using the established
            chapel post and its smaller measured collision. The latest live
            campaign was backed up, then only its eight generated corner bounds
            were changed; furnishings, creatures, maps, interactions and cameras
            were not regenerated. Exact reopen and refreshed portable backup pass.
            Shared timber-floor skin separation fixes the zoom-dependent overlap
            with its support while preserving saved transforms and collision;
            real furnishing shadows remain. Eight zooms on the temple, guildhall
            and town hall are captured, and all 261 unobstructed temple pixel
            samples match the native-floor reference. All 171 related tests pass
            without skips; 124 passages and seven isolated player floors pass,
            retaining all four real guildhall roof constraints.
      - [x] **Civic batch - user playable walkthrough accepted**:
            the user approved the corrected temple corners and shared floor
            rendering, accepted all four buildings and requested a local commit.
            Earlier accepted campaigns and previews remain intact; publication
            remains a separate request.
      - [x] Guildhall (implemented and visually accepted).
      - [x] Town hall (implemented and visually accepted).
      - [x] Courthouse (implemented and visually accepted).
      - [x] Temple (implemented and visually accepted).
      - [x] **City services batch - source survey and concepts ready**:
            library, school, infirmary and barracks. The complete twelve-pack
            survey rendered and fingerprinted all 1,183 static originals across
            91 contact families, including Camps, Armour and Weapons. Four
            distinct source-native exteriors and six furnished floors provide
            20 views and six activity plans using 94 selected originals.
            Proposed capacities: 16 library readers with an upper archive and
            copying/binding work; 24 pupils across two classrooms; eight ward
            beds plus two treatment cots, waiting and bedside visitor seating;
            16 barracks berths with 16 mess seats, an equipped armoury, kitchen
            and an intentionally open drill court. Two real shared-system stairs
            serve only the declared upper ranges. Floor/ceiling fit, measured
            fixture backs, supported stock, circulation, windows, partitions,
            stairs and capacities pass. All 31 activity labels fit; the portable
            board is script-free, makes no external requests and fits 390 pixels.
            No runtime assets were ingested during concept review.
      - [x] **City services batch - architecture/capacity approved**:
            the user reviewed all four complete concepts at
            http://127.0.0.1:61252 and approved the architecture and capacities
            before source ingestion and playable implementation.
      - [x] **City services batch - implementation and saved qualification**:
            reused 78 compatible mappings and protected 16 missing originals
            without changing source scale. All six approved playing floors,
            two stairs, nine exterior entrances, six same-floor room doors and
            96 source-bound window representations use shared systems.
            The treatment cot has measured rest contacts; both bunk mattresses
            are independently pickable. Parallel/recessed wall frames bind to
            their actual plane rather than another pane in the same slot.
            All 125 available passage checks, six isolated player floors,
            102 window/room-door picks and 84 furniture/rest picks pass.
            All 110 wall mounts meet real backing within 0.02 foot, all 100 stock
            items rest on their actual support surfaces, and no measured
            furniture/frame/approach conflicts remain. One library and four
            barracks upper windows retain real lower-roof climbing limits.
            Exact post-interaction reopen, portable backup and all 94 original/
            envelope/decrypted-original fingerprints pass. All 229 selected
            local tests pass without skips, with lint, typed contracts and
            layering. Separate review: http://127.0.0.1:53501, campaign
            `81e4428f-c29b-4d3c-afac-a36b3a4bf480`. Accepted buildings, campaigns
            and earlier previews remain intact.
      - [x] **Barracks bunk chest access correction**:
            one personal chest sits at each bunk foot, facing the central aisle,
            rather than blocking the routes between beds. All eight side and
            ladder approaches, all 14 upper-floor window approaches and the
            full five-foot central aisle remain clear. Only eight chest
            positions changed in the latest live campaign; all other campaign
            state is preserved. Exact reopen and refreshed portable backup pass,
            alongside 40 focused city/bunk regressions.
      - [x] **City services batch - user playable walkthrough accepted**:
            the user approved all four buildings after the bunk-foot chest
            correction and requested a local commit. The dense castle archive
            remains queued with castle interiors. Earlier accepted campaigns
            and previews remain intact; publication is a separate request.
      - [x] Library (implemented and visually accepted).
      - [x] School (implemented and visually accepted).
      - [x] Infirmary (implemented and visually accepted).
      - [x] Barracks (implemented and visually accepted).
      - [x] **City defences batch - initial full-source concepts**:
            surveyed and fingerprinted all 1,183 static originals across twelve
            packs and 91 original contact families, with separate native
            gatehouse section/headroom inspection. Four distinct exteriors and
            eight furnished playing levels provide 24 views and eight activity
            plans using 78 unscaled originals. The guardhouse combines a native
            square watch tower and public duty hall, with six briefing places,
            four waiting seats and four relief berths. The native-scale public
            stable has eight fitted stalls, a broad handling court and separate
            supplied feed and tack/booking bays. The twin-tower gatehouse has a
            clear road, staffed duty rooms, four relief berths and a roofed
            operating-house representation. Its full-size capstan has a complete
            clear operator circuit rather than an unusable exterior placement.
            The native curtain uses a correctly facing returned corner and end
            cap, two actual source stairs and a continuously supported, clear
            12.5-metre by five-foot main patrol strip. All 57 measured working
            faces, four bunk sides/ladders, wall backs, supported stock, floor/
            ceiling fit, partitions and declared capacities pass. Five shared
            spiral flights and both accepted legacy straight-flight displays
            retain three descending upper treads. All 37 activity labels fit;
            the portable board has no scripts or external requests and fits
            desktop and 390-pixel mobile layouts. No runtime source ingestion,
            accepted campaign changes, commit or publication was performed.
      - [x] **City defences concept corrections - compact stairs / outdoor wall**:
            replaces the initial generic spirals and duplicate wall-floor
            representation above, without changing room dimensions or
            capacities. Five six-foot round spiral wells use approximately
            seven-inch risers, a solid floor-level top landing and a circular
            guard open toward the actual exit. Three descending treads remain
            visible upstairs. Real entrance/exit support, guard clearance and
            6.5-foot stair headroom pass; both accepted straight-stair displays
            remain unchanged. The board retains its historical proposed geometry; the approved
            opt-in compact profile is now integrated in the shared runtime,
            including real circular floor openings, full-size stepping,
            upper landings, exit-aligned guards and correct three-tread relief.
            The city wall now has one original full exterior stair, moved clear
            of the returned corner and joined to the actual walk. All sixteen
            source tread contacts and the top transfer pass with no missing
            support or body conflicts. Ground, stair and patrol walk share the
            same outdoor scene; there is no wall interior map or enclosed room.
            All four wall views use that one actual assembly. The continuous
            five-foot patrol strip, all 57 working faces, four bunk sides/
            ladders and the full-size capstan circuit pass. The revised board
            has 24 views, seven furnished playing levels plus the outdoor wall,
            eight plans, 77 unscaled originals and 40 fitted activity labels.
            Desktop/mobile and script-free portable checks pass. Saved
            campaigns, accepted buildings and runtime stair behavior are
            untouched; no commit or push was requested.
      - [x] **City walls - connected runs and non-right-angle junctions**:
            user positively reviewed the revised concepts and additionally
            requires longer joined runs and bends beyond 90 degrees. Treat
            native full-width straight bays as the repeatable unit, not the
            entire capped/stair-equipped demonstration. Exposed ends receive
            caps/returns; connected ends and closed runs do not. Stairs remain
            optional deliberately placed attachments, never duplicated simply
            by adding a bay. Use actual source pitch and preserve proportions.
            Non-right-angle bends need matching joint/deck/parapet geometry:
            do not rotate a 90-degree block into a gap, overlap sealed end
            walls, force a tower at every turn or silently snap headings to
            right angles. Maintain a continuous five-foot route, level support,
            collision and visibility through joins; explicitly reject a tight
            or intersecting placement that cannot fit. Reuse shared outdoor
            wall construction, rotation/snapping and edit/Undo behavior rather
            than the cardinal rectangular-building interior-join path.
            Acceptance includes multiple collinear bays, added/removed segments,
            exposed and closed ends, representative 30/45/135-degree turns and
            a non-snap angle, both turn directions, stair landing preservation
            and save/reopen. All pieces share the exterior map.
            **Implemented and locally qualified:** native body, deck and parapet
            miters, exposed-only caps and optional single stairs pass seventeen
            physics/topology tests, including both-direction 30/45/135-degree
            and free 17-degree bends, full five-foot routes, closed runs,
            obstructed access rejection, atomic edits, Undo and saved reopening.
            Ordinary full-size movement follows the actual mitered patrol
            centreline, including free-angle bends, rather than relying on
            unreachable five-foot grid centres.
            Native originals render at source scale with actual miter clipping.
            The Terrain panel now provides real placement, free-angle extension,
            stair edits, move/snap, immutable wireframe preview/Cancel/Escape,
            removal and ordinary history/autosave; two UI transaction tests pass.
            Real Chrome controls also save a 17.5-degree extension and optional
            stair, show/cancel the immutable wireframe, remove a segment and
            restore the exact original saved geometry with Undo.
      - [x] **City defences batch - architecture/capacity approval**:
            user approved proceeding, requiring working long-run and angled
            wall abilities before the separate playable handoff. The accepted
            proposal board remains at http://127.0.0.1:61222. Guardhouse/gatehouse playing
            plans are explicitly expanded representations; the stable and
            native curtain retain their actual working scale. The unenclosed
            wall and its optional access stair remain in the exterior map.
            The dense castle archive remains separate queued work.
      - [x] **City defences batch - runtime integration and playable qualification**:
            **Implemented; user visual acceptance remains pending below.**
            Protected originals increase from 443 to 469;
            the 77 approved originals comprise 51 reused and 26 newly protected
            sources. Guardhouse, native eight-stall open stable, gatehouse and
            outdoor wall networks share the existing assets/construction systems.
            Guardhouse and gatehouse preserve four-metre source level spacing;
            the two gate middle rooms remain separate maps at the same actual
            elevation, not a disconnected room or invented offset floors.
            All five compact spirals transfer both ways; normal full-size
            movement reaches all eight original stable gates using measured
            frame/leaf collision and source-aligned clearance guides rather than
            whole-bay blockers or a smaller creature. Gate road entrances are
            real open passages beneath the approved raised portcullis, not
            additional opaque timber gates. Native raised thresholds are explicit.
            Source floor skins now clip the actual circular shaft while retaining
            supported corner flooring; upper views reveal the real final three
            treads and solid landing. Dense native stair points charge physical
            travel, not five feet per sample; a linked Medium creature animates
            up the exterior flight, spends that cost and retains supported
            upper-deck placement.
            All 571 affected regressions, typed contracts, layering and changed-
            file lint pass. Actual Chrome qualifies 29 furnished routes: all five
            spirals both ways, ten windows, eight stalls and ground-to-end travel
            along the complete angled patrol. All nine wall model groups load
            original source meshes rather than procedural proxies. All 469
            encrypted payload hashes and all 77 exact decrypted originals pass.
            The fresh seven-map campaign at http://127.0.0.1:53610 reopens
            exactly, and its independent portable backup validates. Earlier
            campaigns/previews are unchanged; no commit or push was requested.
      - [x] **City defences review - stair clicks, selected-sprite roofs and gate access**:
            compact spirals expose their first three actual lower treads to
            ordinary traversal picking, including shallow views, while keeping
            top access and normal wall/furniture occlusion. Outdoor native
            stable roofs cut away only the connected range over the selected
            or focused sprite. The courtyard, other range and other buildings
            remain rendered; leaving, deselecting or standing on/above the roof
            restores it. Roof physics, instanced originals and saved geometry
            are unchanged. Both open gate road arches already provide access:
            click an arch and choose **View area** as a DM without a selected
            sprite, then use the internal doors and stairs. All 87 directly
            affected regressions pass. Actual Chrome in a separate imported
            copy confirms all three entry tread picks, a normal bottom-tread
            popup/upper-room transition, gate entry and selected-roof restoration.
            The user-owned campaign is read/exported only, never regenerated
            or reset; its latest saved state has a separate backup. User visual
            acceptance remains pending; no commit or push was requested.
      - [x] **City defences follow-up - raised entries, outdoor parapet and working capstan**:
            both measured 13.9867-foot side sills now enter the matching
            13.3333-foot tower rooms, while the road arches remain at ground.
            Raised doors retain their wall-walk approach requirement, without
            invented floating porches. The upper view clearly separates the
            stone outdoor walk from the timber machinery house; obsolete wood
            skins were removed outside it and its nine indoor tiles retained.
            Clicking the actual capstan offers Raise/Lower gate, not map travel.
            Saved door state drives the original unscaled portcullis and its
            physical lattice; player commands require the actual nearby visible
            wheel, while DM overrides remain available. Occupants do not block
            lowering, and no automatic displacement or damage is applied.
            Native open roofs no longer intercept normal ground movement clicks;
            actual Chrome replays the saved Medium character into the stable
            courtyard and stall, with real wall and roof collision preserved.
            All 178 affected unit tests, four targeted local-server player-door
            cases, typed contracts, layering and changed-file lint pass.
            Browser checks include both raised-door clicks, durable wheel saves,
            actual blocked/reopened road, native gate poses and unchanged operator.
            The acknowledged campaign was backed up and narrowly upgraded from
            revision 68 to 69, with character revision still 1. Actor, camera,
            combat, ordinary connections, map identities/dimensions and other
            buildings were preserved; exact reopen and a portable backup validate.
            No campaign regeneration, commit or push was performed.
      - [x] **Gate-entry stone, visible gate motion and outdoor walk access**:
            road-entry floors, boundary walls and authored partitions now match
            the stone exterior, without obsolete timber floor skins or changes
            to the upper timber machinery house. Outside host and public-player
            views animate the original unscaled gate, including continuous
            reversal and saved initial poses; the public static duplicate is
            removed. Long snapshot/frame stalls no longer skip visible travel.
            City-wall clicks target the actual exterior walk, with normal
            climbing/flying and DM focus, never a wall interior. Gatehouse access
            requires physically reaching its parapet/coping before entering the
            existing detailed view, with a supported return. Full body clearance,
            movement limits and partial-climb holds remain enforced.
            Verified real pointer-triggered host climb/flight, staged 30-foot
            gatehouse climbs, flight, DM focus, authoritative player commands,
            both return landings, all affected unit suites, 17 targeted server
            integration cases, contracts, layering and changed-file lint.
            A real authenticated outside-player browser observed both gate
            directions with many intermediate heights and no game errors.
            With user approval, only the existing 53610 host was restarted.
            The material-only save advanced revision 86 to 87 with character
            revision 1. Normal browser reopening reaches revision 89 solely
            through existing render-pool prop/cover ordering; exact multisets,
            actors, camera, gate state, all seven maps and furnishings remain
            preserved. Stored reopening and the refreshed portable backup validate.
            No campaign regeneration, commit or push; visual acceptance remains pending.
      - [ ] **Stable access - deferred to a later task**:
            the user explicitly requested revisiting the stable's access later.
            Do not include stable entrance or movement changes in the current
            gate-entry stone materials, animated portcullis and clicked
            city-wall/gatehouse-parapet access batch.
      - [x] **Gatehouse stone rooms, native rooftop and controlled descent**:
            Shipped in the private pilot (`d2e91ea`, `cae5e11`). The user chose
            and approved the size of the actual-scale exterior roof in an
            isolated review before changing any saved layout. Native bounds are
            51.33 x 30.67 ft versus 65 x 30 ft for the enlarged reference; the
            native tower platforms are about 13.5 ft wide versus 25 ft. Normal
            takeoff, landing and surrounding terrain rendering passed in Chrome.
            New generation now uses stone throughout the enclosed gatehouse;
            the narrow tower updater preserves all other maps, props, actors,
            gate state and the wooden machinery house. The snapshot supplies
            two real roof hatches, three control-room doors and the capstan on the
            outdoor map; the enlarged roof remains a reference.
            The source-native curved towers
            have measured half-disc roof support, with prism placement and
            rotation preserving both tower footprints instead of filling
            their bounding-box corners. A real Chrome pointer-driven
            round trip saves a valid wall hold, lands on the visible curved
            roof, and climbs down before walking to the exact clicked
            ground point. Both authored recoveries keep a toe on actual
            support; no damage, Prone, unintended fall or browser error
            occurs. Save/reopen preserves the repaired decks and final
            supported pose without replaying movement.
            Coping uses its real height and outside-edge recovery anchor;
            descent stays in a validated ground-entry column instead of
            projecting the clicked floor across another curved facet.
            Approach steps retain their non-flat playback, and an in-place
            ground-level grip release preserves facing.
            The narrow, idempotent
            [saved-roof updater](./src/campaigns/HearthfoldCityCommerceReview.js)
            adds only missing native deck components before existing owned
            operations, preserving later hatch cuts, all other geometry,
            actors, camera, map identities and gate state. The general
            gatehouse updater reuses that repair; existing saves are not
            silently regenerated.
            Earlier exact 3.25-foot approach/hold, coping/deck walking and
            rejection of damaging walking approaches remain covered.
            Floor contours use physical support bounds rather than seed
            extents, and flat angular coping is no longer treated as a slope.
            All 44 saved-map review tests, 276 affected unit tests, 48 real-FBX
            climbing/fall cases and six browser regressions passed, including the 750-ms
            native indoor outline gate. Formatting, lint, type contracts,
            layering and whitespace checks pass.
            On the actual roof, the yellow ring and blue contour now clear the
            stone without changing the saved pose or wall occlusion. A click
            that would leave the crown offers Climb down or Fall before movement;
            explicit Step off inside/outside actions remain available.
            Existing live saves were not upgraded by the isolated review.
      - [ ] **Character-on-map performance / live-movement follow-up**:
            The [checkpoint-ordering fix](https://github.com/sandeand001/TavernTable/pull/34)
            shipped; slow live movement publications no longer lose their
            ordering to autosave. Separately, the copied stable walkthrough
            exposed repeated 409 live-actor conflicts followed by 422 finish-pose
            errors, despite all twelve ordinary movement legs arriving. Confirm
            whether that original route still reproduces on the deployed baseline
            without weakening live-pose validation.
            Outside-player gate QA also observed long public-snapshot/frame
            stalls. Gate travel stays visible after moving; the FPS problem
            remains unresolved. Use this fixture in the
            [physical-movement rollout checks](#mannequin-movement-polish).
            The separate stale-read/acknowledged-save conflict at the gate is
            fixed and covered by host-update regressions.
      - [ ] Guardhouse (implemented; saved playable review awaiting acceptance).
      - [ ] Public stable (implemented; saved playable review awaiting acceptance).
      - [ ] Gatehouse (**Needs review**): review the native roof, hatches,
            parapets and controlled descent as DM and assigned player. Accepting
            the isolated roof size did not approve applying it to an existing
            live save; upgrade that save only after explicit approval.
      - [ ] City walls (implemented; saved playable review awaiting acceptance).
            The Village, Modular Building, Market, Furniture, Crafting and Castle
            packs provide candidate pieces and props; each type still needs a
            kit-native layout, connected interiors and physical/visibility review.
            The farmhouse, stable and granary review batch is implemented using
            purpose/capacity briefs, native-kit composition and purpose-specific
            stock. The separate, creature-free **Hearthfold Farm Stock and Yard Review**
            applies the realistic-use corrections while preserving earlier review
            campaigns. Real-model checks pass
            for furniture access, all four stalls, every window round trip,
            internal doors, raised granary access, host/player rendering and
            player movement. Save/reopen and a portable backup are verified;
            the original 17-building overview and window-travel regressions also
            pass. This does not enable automatic settlement generation.
            Approved briefs: a single-storey farmhouse for a family of 4-6 with
            cooking/dining, two sleeping areas, pantry storage and a working yard;
            a native covered stable with four stalls plus tack/feed storage and no
            expanded interior; and a raised granary with one storage floor and
            supported entrance access.
    - [x] **Farm batch visual acceptance** - User approved the final
          **Hearthfold Farm Stock and Yard Review** on November 30. The
          farmhouse interior, practical yard grouping, revised stable hay and
          watering, and granary's varied corner/wall stock are accepted.
          Preserve these arrangements during later work.
    - [x] **Village-support source-native batch (visually accepted)** - The user
          accepted all seven replacement designs on December 1 after navigation
          review and the wall/floor corrections. The rejected recycled-shell
          implementation and its exclusive helpers/tests were removed; its
          backup remains rejected reference material only. Earlier accepted
          buildings, farm layouts, CI enforcement and concurrent work are
          preserved. The purpose/capacity briefs and source-design standards are in
          [building standards](docs/BUILDING-STANDARDS.md#11-village-support-source-designs).
          The accepted designs are the T-plan **Storehouse**, columned rotunda,
          apsidal neighborhood shrine, ribboned wayside cairn, native Village
          watchtower, Camps palisade lookout and gate/side-shelter checkpoint.
          **Hearthfold Source Architecture Navigation Review** keeps them in a
          separate six-map campaign: three furnished enclosed interiors, two
          native-height observation decks and the outdoor structures.
          Real-model host/player checks cover navigation, seven shrine windows,
          external ladders, rotunda steps, the checkpoint lane, picking and
          save/reopen. The complete nave/apse wall envelope and single-layer
          floors are checked too. Storehouse flooring uses varied native boards
          within staggered courses, not repeated square panels or colour bands;
          stock, circulation and the optional wire grid are preserved.
          Automatic settlement generation and clutter controls remain disabled.
    - [x] **Farm realistic-use corrections** -
          The first visual review rejected the granary's regular stock rows,
          per-stall stone troughs, a wall-facing hearth and unrealistic bed/
          ladder placement. Replaced rows with distinct sack clusters and
          varied-height supported crate stacks; moved two shared troughs
          outside; wall-placed the beds and hearth by their measured authored
          faces, with both ladders and a bedside physically accessible.
          Preserved footprints, capacity and usable circulation. Strengthened
          the standards and actual-model regression checks; host/player
          rendering, movement, all window round trips and exact save/reopen
          pass. Saved a separate corrected review and portable backup without
          altering any of the four existing campaigns. The final stock/yard
          review was subsequently accepted, as recorded above.
    - [x] **Farm stock and yard revision** -
          The second review still found regimented sack directions, unused
          back corners, barrels away from walls, an implausibly duplicated
          hay-pile stack and detached farmhouse yard furniture. Revised sack
          headings across visibly different directions and asymmetric groups;
          added stacked crates and loose sacks to both back corners; moved
          barrel piles against walls; removed the raised duplicate hay pile;
          and replaced the outdoor table/crockery/open sack with compact
          wall-side crates and a sheaf. The new review copies the accepted
          farmhouse's latest saved interior grid and terrain exactly, rather
          than regenerating its seed, shading or furnishing state.
          Focused unit checks, actual-model stock/wall/corner access checks,
          all farm window round trips and player movement pass, as do scoped
          lint, layering and contracts. Inspected detailed stock/stable/yard
          views. Separate review and portable backup pass exact database
          close/reopen; all five earlier campaigns are unchanged. Latest
          granary, stable hay and farmhouse yard were subsequently accepted.
  - [ ] **Kit metadata and composition (partial; broader rollout paused)** - Catalog required Village, Modular
        Building, Market, Castle and Furniture assets, pivots, dimensions,
        openings, collisions, compatible pieces and animation states. Secure the
        models for the private pilot and calibrate the different kit grids.
        Approved starter, farm and source-native support-building assets are
        registered, encrypted and calibrated. Broader kit-family metadata,
        animation integration and automatic generation coverage remain.
  - [ ] **Village** - Generate varied cottages, landmarks, paths, yards and
        contextual props as a coherent settlement from the new building system.
  - [ ] **City** - Generate urban streets, blocks, shops, markets and varied
        multi-storey structures with their corresponding interiors.
  - [ ] **Castle variants** - Assemble functional curtains, towers, gates,
        keeps, walkways and yards from the castle kit, including cliffside,
        mountain and ruined forms.
        **Source studies - Interior design review reopened December 13**:
        Alder Court, Three-Gate Bailey, Honour Spire, Minster Ward,
        Crownbridge Citadel and Mountain Stair Eyrie replace the rejected
        monolithic castle proposal. The 100-view source review includes
        86 occupied upper storeys, both castle prisons, the dense internal
        archives and Minster's three-layer undercity. The earlier conditional
        visual approval is not permission to carry the current room layouts
        forward. Retain the source studies as references for the reassessment.
        **Runtime source adapter - Implemented**:
        the isolated runtime branch reconciles current application commit
        `b7e91a4` with the already-approved city/physical runtime at `6954ca9`;
        neither active checkout's uncommitted changes are copied.
        All six versioned source packets load with checksum validation and
        original native instance poses. Ninety compatible encrypted originals
        are reused and 64 missing originals are newly protected, bringing the
        manifest to 533. Shared procedural geometry preserves actual curved
        floors and openings while avoiding duplicate mesh payloads; the six
        source packets total about 25.5 MB. Fourteen focused source/geometry
        regressions, lint, architectural layering and typed contracts pass.
        **Linked-room prototype - Technically verified, layout not accepted**:
        The first Alder Court had 19 linked room maps plus its courtyard.
        Enclosed rooms used real doors; open joins shared a board. Host room
        rendering, physical stairs without an overlay, sprite travel and
        save/reopen were reusable evidence, not design approval. Both review
        saves were preserved and the other five conversions paused at that stage.
        **Findings from the original interior review**: the first sprite walkthrough
        found a backwards throne, an underfurnished great hall and direct
        doors from the hall into the archive and a bedroom-like space labelled
        "Council and private range." The hall is 40 by 80 ft in both the
        exterior footprint and the played interior; the source expansion is
        1.0. These findings informed the accepted Alder checkpoint below; use the
        same design checks when the five paused conversions resume:
        - Separate reception and ceremony, council and records work, private
          apartments, and kitchen/service routes. Door locations must serve
          these uses rather than merely connect adjacent walls.
        - Propose deliberately enlarged interior footprints that still read
          like their exteriors. Use the earlier building standards for native
          fixture scale, furnishing density, facing, and five-foot circulation.
          Design the throne's approach and occupied hall zones before stock.
        - Make the great hall expansive in plan and genuinely tall in section.
          Reserve its open upper volume before placing upstairs rooms, stairs,
          galleries, roof structure or suspended lights. Review the intended
          ceiling height and any partial galleries; do not retain the earlier
          occupied-storey count by putting floors through the hall.
        - Furnish it as a grand feasting and court space, not a church: enough
          full-size feast tables and seating for its chosen capacity, a properly
          facing throne/high end, service stations and deliberate clear routes.
          No pews or church-style audience rows. Include coherent household
          livery and heraldry, banners/hangings, candles/candelabra and chandeliers
          with real supports and appropriate mounting heights.
        - Review floor plans and actual room views at sprite height before
          building another playable version. Keep the integrated archive
          programme, distinct castle identities, both prisons and Minster's
          undercity in the review. Minster has 235 room records with a 128-map
          limit; do not raise the limit or split open spaces blindly.
        **Alder 02 - Playable checkpoint accepted**: the reviewed design
        board proposes 1.5x horizontal enlargement, 23 furnished spaces on
        three levels, and a 60-by-103-ft clear hall rising 34 ft to the tie
        beams. Eight native feast tables seat 64; the throne faces reception,
        and four chandeliers hang from the roof. The upper accommodation
        occupies the east wing and round archive rather than the hall void.
        The board shows four independent approaches, plan and height drawings,
        and sprite-height renders. Native-model checks keep all 60 ground
        archive cases and 24 upper cases reachable. The separate Alder 02
        campaign imports this revision and its protected native furnishings:
        21 maps, 20 physical doors and three compact stair flights. The active
        Great Hall retains its full-height walls, tie beams and suspended
        chandeliers without projecting an upstairs room over the sprite.
        The hosted browser check verified sprite travel, a cold reopen, and
        invited-player door and stair travel. A closed door keeps the next
        room private; opening and entering preserves the movement outline.
        The earlier linked-room build and all six v1 source packets remain
        intact. Only Alder was enabled at this checkpoint.
        The wall finish revision uses the existing camera cutaway on the room
        outline, including glazing, piers and attached hangings. Side windows
        and banners occupy clear bays; tapestries sit below the high windows,
        and the brass candles stand on feast tables.
        The ceremonial door from receiving now uses a fitted pair of working
        native leaves, a stone arch, and Alder heraldry. It retains the same
        opening, connection, and lock; the smaller pantry entrance stays plain.
        The separate native working review lights existing candles and
        chandeliers in the active room. Its cellar stair reuses the measured
        compact handrail and supported upper guards. A fitted iron hatch
        controls the opening and retains its state on reopen. The accepted
        sprite checkpoint and its lighting are unchanged.
        In the tactical view, hide only the roof or foreground walls needed
        to see the active area. Check that the hall's height and hanging
        fixtures still read, and that stairs and doors remain recognizable in
        tighter rooms. Rendering changes must not affect collision, sight,
        or access to hidden rooms, floors and actors.
        **Alder Court - Native exterior accepted**: retain the source curtain,
        native gate and silhouette; use a real intake postern alongside the
        library door, and put the hall exterior bays above the private-wing
        roof. Four distinct outside thresholds map to real enlarged-room
        entrances in separate physical locations. Thirteen fitted casements
        provide two-way passage: two tall Great Hall openings fit Medium
        creatures, and eleven smaller openings fit Small or Tiny creatures.
        Blind mismatched bays keep their stone instead of showing inaccessible
        panes. The six playable turret entrances face the ward. Inside stairs
        and paired doors serve all five curtain walks; both gate turrets also
        reach the higher gate deck. No external stairs or gate ramp interrupt
        the courtyard or road. Fitted door leaves open clear of the turret
        landings, and the courtyard lever raises the main grate into its
        vault. Interior stairs and working iron-banded hatches reach all six native
        stone battlement decks without duplicate timber floors. Saved scenery
        placement updates are batched during map changes. The original source
        packets and accepted campaign remain unchanged. No public generator or
        deployment is authorized.
        **Three-Gate Bailey - Accepted**: the Cart and Well gates lead to
        the paired Hall doors. Supply, household and watch stairs serve
        separate routes, including the provision cellar and two custody
        levels. The delivery and issue doors share a stock floor. Staff
        lodging has one common room and a private four-bed room. Verified
        the west guard-post stair door, curtain and gate decks, invited Hall
        travel, faster exterior returns and saved reopening.
        **Honour Spire - Accepted**: the 70-map residence has a raised Hall,
        separate serving and clearing routes, a garden, guest gallery and
        six conical towers. Verified the uniform moss-free grand stair,
        two-way chapel/Vestry door selection, guest access and relocking,
        continuous patrol and cold reopening with the 29 starting locks.
        **Minster Ward - Implemented; playable acceptance pending**:
        the approved 22-sheet study fits 46 surface uses, 93 occupied zones,
        25 towers and three continuous dungeon floors into 122 maps across
        three locations. The 4,118 placements include 984 scheduled pieces,
        230 lights and 26 tabletop goods. The 32-seat Hall serves directly
        from the hot kitchen; bulk preparation stays across the garden.
        Start outside Market Gate with only the Manor grille down. Keep all
        72 door locks, including the four guest bedrooms and the weaver's.
        One tower unlock gives access to all four patrol circuits. The craft
        hatch gives keyless access to D -> S1 -> S4 -> S3 -> S2 -> D.
        Control the other four branches below ground. All three floors are
        dry, with continuous stone paving across the four former water sites.
        Room names and the overview use local floor numbers and room purposes
        instead of construction heights. The Scout retains the Knight model
        when removed from the map and can be placed again after reopening.
        The DM sees the full level; invited
        players see their current chamber or passage and short open exits.
        Closed doors hide the far side. Verified 1,383 guest positions,
        5,532 nearby floor samples, a 24-stop craft-to-civic round trip
        and an invited descent of the Manor stair.
        Verified 826 crossing directions, 85 exterior and 347 furnished
        interior targets, all 18 galleries and twelve saved area changes.
        Hosted checks cover private occupancy, eight independent gates,
        patrol and exit framing, the market and dungeon circuit, stair
        reload, Hall service, crypt and invited belfry ladder travel.
        Review the separate market-day campaign before accepting Minster.
        **Crownbridge Citadel and Mountain Stair Eyrie - Pending**:
        return to a measured design study for each before implementation.
  - [ ] **Alder Court native exterior and interior signoff** - **Needs review.**
        Check the latest wall finish, exterior thresholds, windows, roof
        access and travel framing in a real DM and assigned-player session.
        Preserve the accepted playable checkpoint. Verify reopen and hidden-room visibility before signing off
        on the newer revision; do not overwrite existing saves.
  - [ ] **Hearthfold-native architectural variation** - Consolidate the remaining
        settlement/castle design and approved-kit variation goals here. Create
        distinct layouts, silhouettes, rooflines, wall treatments, entrances,
        markets, ruins and interior dressing appropriate to each biome's climate,
        culture and terrain. Use approved Hearthfold composition rather than
        cladding the old generator or silently falling back to it for new
        construction. Preserve physical topology, support, openings, sight,
        save identities and compatibility for existing maps. Village/city
        building coverage, grand fortresses, site-specific castles and designed
        interiors remain tracked by their respective tasks.
  - [ ] **Generated interiors and other biomes** - Reassess houses, inns,
        workshops, halls, Dungeon rooms, caverns and the other biome families
        against their Hearthfold references; replace legacy-driven generation
        wherever it does not meet the new asset-native standard.
  - [ ] **Acceptance and retirement** - Validate varied seeds and map sizes,
        visual composition, real movement and visibility, save/reopen and
        performance. Retire obsolete generators and archive old assets only when
        saved maps and remaining runtime dependencies are safely supported.

- [ ] **Hearthfold biome rollout (partial; visual/generation rollout paused)** - Audit the 15 packs, protect their licensed
      source files, and replace scenery, palettes and structures family by family.
      Resolve missing climate and exotic assets in the same visual style. Verify
      host/player rendering, support, collision, sight, performance, and every
      generated biome before removing the old generated asset choices.
      Owner: [HF-BIOMES session](agent-host-session://ahp-session/df72c958-e7e9-48fc-bf03-11dc68edf61a).
      Scope: Hearthfold biome generation and scenery; movement and tactical views
      are handled separately.
      Progress: all 48 selectable variants have private scenery previews using
      selected protected models, but the user rejected the constructed previews
      as reskins rather than a genuine Hearthfold-native rebuild. The broader
      rollout remains paused for the unfinished native generation and visual
      acceptance work, not the already approved cottage pilot. Intact and ruined building walls, gabled roofs,
      eligible fortress walls, planned constructed-room walls and torches, and
      Dungeon floors and walls have Hearthfold previews. Planned-room walls render
      for both host and player. Constructed variants remain partial: other roof
      shapes, towers, gates, stairs, some ruined fortifications and other interior
      floors still use existing assets. See the coverage list for individual status. Classic
      Cavern uses varied modular wall insets,
      sparse ground, aligned authored openings and optional supported tiers.
      Raised tiers vary between freestanding and wall-following layouts; the
      long automatic ramp has been removed. Large cave decorations are deferred
      while the structure is reviewed. Planned rooms retain their existing
      footprints. Visual and performance acceptance remain open.
      Player views still use the original classic cavern, Dungeon and exterior
      construction wall surfaces; tile parity requires visibility-safe handling.
      Structure conversion, user visual review and distribution permissions
      still need review.

- [ ] **Conifer Forest Hearthfold preview (paused: HF-BIOMES)** - Add
      distinct conifer scenery without changing the existing biome's density or
      terrain. Owner: [HF-BIOMES session](agent-host-session://ahp-session/df72c958-e7e9-48fc-bf03-11dc68edf61a).
      Working area: Hearthfold asset registration, forest flora profiles,
      protected model manifests and related biome tests.
      Progress: pine, spruce and appropriately scaled juniper scenery is in the
      protected preview. Host/player rendering and save/reopen pass; user visual
      review remains open.

- [ ] **Outdoor Hearthfold rollout (paused: HF-BIOMES)** - Integrate the
      selectable plains, forest, desert, frozen, highland, wetland and coast
      variants without changing existing maps. Owner:
      [HF-BIOMES session](agent-host-session://ahp-session/df72c958-e7e9-48fc-bf03-11dc68edf61a).
      Working area: protected asset catalogs, biome scenery profiles, palettes
      and their generation and rendering tests.

- [ ] **Underground and exotic Hearthfold rollout (paused: HF-BIOMES)** -
      Integrate fungal, crystal and exotic scenery and retain traversable cave
      geometry. Owner: [HF-BIOMES session](agent-host-session://ahp-session/df72c958-e7e9-48fc-bf03-11dc68edf61a).
      Working area: protected asset catalogs, cavern generation, flora profiles
      and biome-specific material/rendering tests.

- [ ] **Constructed biome Hearthfold rollout (paused: HF-BIOMES)** -
      Integrate dungeon, settlement and castle presentation while preserving
      their physical walls, openings, floors and connections. Owner:
      [HF-BIOMES session](agent-host-session://ahp-session/df72c958-e7e9-48fc-bf03-11dc68edf61a).
      Working area: construction asset registration, generated structure
      appearances, planned-interior wall presentation, its visibility-safe
      player projection, and construction rendering/tests.
- [ ] **Review buildings and structures for v2 asset integration** - Not started.
- [ ] **Test buildings with sprites** - Not started.
- [ ] **Retire pre-Hearthfold settlement generation** - Remove legacy town, city and castle
      options from new map creation. Keep existing saves playable.

- [x] **Biome-by-biome Hearthfold coverage** - The
      [coverage list](./docs/HEARTHFOLD-BIOME-COVERAGE.csv) identifies candidate
      matches, partial coverage and missing distinctive assets for all 53
      configured variants, including five temporarily hidden ones. This is a
      source-catalog assessment, not visual acceptance or
      proof that those assets are integrated.
- [x] **Retire six biome variants from new generation** - Remove Salt Flats,
      Pack Ice, Geyser Basin, Coral Reef, Petrified Forest and Bamboo Thicket
      from generation choices. The subsequent approved test-purpose cleanup also
      retired their old palette/readback preservation; disposable development
      saves using those removed variants are no longer a compatibility obligation.
- [ ] **Resolve biome asset gaps (paused: HF-BIOMES)** - The remaining nine
      variants without signature Hearthfold assets need individual visual review.
      Selectable variants have previews; Glacier and Obsidian Plain use recolored
      Hearthfold rocks. The following items are not yet visually approved:
      Owner: [HF-BIOMES session](agent-host-session://ahp-session/df72c958-e7e9-48fc-bf03-11dc68edf61a).
  - [ ] **Glacier / Ice Sheet** - Test icy recoloring and material treatment on
        existing rock cliffs and terrain; distinct ice shapes may still be needed.
  - [ ] **Frozen Lake** - Add and review a convincing frozen surface; recolored
        terrain or rocks alone do not provide an ice sheet.
  - [ ] **Blood Marsh** - Test recolored marsh plants and red water or ground;
        review whether additional distinctive vegetation is needed.
  - [ ] **Mangrove** - Obtain or model recognizable above-water prop roots and
        canopy; recoloring existing palms or hanging roots alone may not suffice.
  - [ ] **Eldritch Rift** - Add a convincing fissure or aperture and magical
        effects; recolored ruins and crystals alone do not create a rift.
  - [ ] **Volcanic** - Test recolored scorched rocks and terrain, plus visible
        lava or heat effects where needed.
  - [ ] **Obsidian Plain** - Test dark, glassy materials on existing flat rocks
        and terrain; add shard geometry if the result lacks a glassy character.
  - [ ] **Lava Fields** - Add visible lava surfaces or flows among recolored
        rocks; recoloring rocks alone cannot provide flowing lava.
  - [ ] **Astral Plateau** - Test existing crystals and rocks with an astral
        palette; review whether atmospheric or floating effects are necessary.
- [ ] **Restore temporarily hidden biome variants** - Re-enable Frozen Lake,
      Mangrove, Eldritch Rift, Volcanic and Lava Fields after their distinctive
      surfaces, effects or geometry are ready and visually reviewed. Preserve
      their existing generation code and saved maps in the meantime; remove the
      temporary asset-suitability fallbacks when restoring the selectors.
- [ ] **Archive replaced biome assets** - After replacing and checking all
      runtime references, archive old biome-generation assets locally outside
      the delivered app. Preserve required license notices and keep restricted
      source assets private. Whether to delete the archives later is undecided.
- [ ] **Non-biome asset direction (undecided)** - Decide separately whether to
      replace character models, animations, equipment, dice, UI and other assets
      outside biome generation. Do not retire them as part of the biome rollout.
- [ ] **Hearthfold cave follow-up** - Review doorway joins, wall material and
      depth, and foreground/background corner cutaways against the source pack
      across multiple seeds and camera angles. Verify adding or regenerating
      connected tunnels and planned rooms preserves the new opening geometry
      and visuals, and finish visibility-safe player wall replacement.
- [ ] **Raised cave tier access** - DM wall and upper-floor targeting, climbing,
      holds and save/reopen have regression coverage. Continue user testing of
      clearance, costs and animations, and add authoritative player climbing,
      mantling or another access method after choosing the traversal behavior.

- [ ] **Deferred user testing of map generation and biomes** - The user will
      perform a more in-depth visual and interactive review later, including
      generated layouts, biome appearance and editing/traversal behavior.
      Record and address their findings before claiming final acceptance.
- [x] **Consolidated: generation planning and transactional commit** - Requirements
      and progress now belong to **Grid sizing, safe biome replacement and
      transactional generation** under [Terrain Editing](#terrain-editing).
      This closes duplicate tracking, not the remaining generation acceptance.
- [ ] **Make biome generation controls meaningful** - Audit the visible
      roughness, moisture and other choices against the actual result for each
      supported variant. Implement meaningful effects where applicable or make
      unsupported choices unavailable with truthful descriptions. Test fixed
      seeds across several sizes and variants, including actual generated
      terrain or assets rather than only normalized option values. Do not
      regenerate saved maps merely because a recipe changes.
      Progress: surface character now changes landform frequency for calibrated
      plains, forest and hills variants; uncalibrated variants hide that choice.
      Moisture direction is corrected where supported and hidden elsewhere.
      Existing saved settings are retained, and locked-seed heightfields no longer
      depend on the previous biome's elevation scale. Density is hidden for
      variants without generated flora. Tundra and Scree Slope respond to
      all relief settings without changing their balanced defaults. Centered coastlines and
      raised River / Lake, Floodplain and Mangrove banks restore supported flora
      and meaningful density on sampled seeds and sizes. New Dead Forest, Ash
      Wastes and Wasteland terrain retains dry ground; those variants and
      Graveyard can populate supported zero-height cells. Blood Marsh retains shallow,
      supported planting sites, including on the smallest wet maps. Swamp and
      Wetlands now retain shallow scenery sites and a wet pocket across sampled
      relief, moisture and density settings. Steppe and Tundra can populate level
      ground, and Scree Slope can populate exposed rock below zero elevation,
      making density meaningful on sampled smaller maps. Cities, ruined
      settlements and Castle variants retry sites rejected by structures and
      distinguish dense scenery on sampled compact and standard maps; approved
      Village / Town generation and existing placements stay unchanged. River /
      Lake now permits supported zero-height shoreline while keeping scenery out
      of below-zero water, and dense compact Graveyards no longer round to the
      sparse count. Flora-bearing variants show increased planned
      density at 12 and 25 squares across three sampled seeds without structures;
      this is not full visual or structure-enabled coverage. Further calibration
      and visual acceptance remain open. With the protected scenery pack,
      Crystal Fields, Hot Desert and Sand Dunes now generate suitable crystals
      or cacti and expose density controls; Grassland and Scree Slope add
      passable grass or pebbles. Across 20 supported variants, staged scenery
      density increased from sparse to dense in 120 sampled
      seed/size cases; these are not full visual or structure-enabled coverage.
- [ ] **Remove Scree Slope pebbles** - Stop scattering pebbles when generating
      Scree Slope; the user found them unnecessary and visually unsuitable.
      Preserve existing saved placements unless the map is explicitly regenerated.
- [ ] **Role- and context-aware biome asset planning** - Build on the audited
      catalog and suitability matrix to select registered, reviewed assets by
      their intended role, biome, support surface, footprint, clearance,
      scale and physical behavior before applying weights. Preserve navigable
      entrances and distinguish decorative from sight-blocking objects.
      Keep source-only candidates unapproved until their license, in-game
      fit and player presentation are checked. Correct missing weighted IDs
      under the existing discarded-weights task, and retain deterministic
      seeds, fallbacks and saved placement identities.
      Progress: runtime suitability now rejects unregistered IDs and uses the
      registered category even if a caller supplies a conflicting definition.
      Existing registered legacy assets retain their prior eligibility; this does
      not yet implement role-, support- or clearance-aware planning.
      The grid is for player interaction, not a size constraint for natural
      assets: scenery can be smaller than or span multiple squares when
      visually appropriate. Other assets can follow the same rule; consider
      whether changing the simpler grid-based building workflow is warranted
      rather than assuming it is.
- [x] **Superseded: expand Pure Poly generation** - The Hearthfold direction
      replaces this asset-integration goal. The following is archived audit
      history, not active integration work. Preserve inventory, license evidence,
      source assets and existing-save compatibility.
      Review the full [inventory](./docs/ASSET-INVENTORY.csv), including its
      color/material variants and all candidate categories, rather than only
      the previewed cave formations. Evaluate natural rocks, crystals, fungi,
      plants and landforms for appropriate biomes; evaluate mine infrastructure,
      forge equipment, treasure, tools, lighting and architectural pieces for
      deliberate constructed or inhabited sites. Track which families are
      selected, deferred or unsuitable; filename-based categories are candidates,
      not proof of fit or unique geometry. Do not scatter torches or mining
      equipment randomly in natural caves.
      Calibrate appearance, scale, support, clearance, physical behavior,
      performance and player presentation before enabling a model. Preserve
      existing saves and the approved Village visuals. Package selected
      restricted models through encrypted delivery, keeping originals and keys
      private, and verify local/cloud behavior and release packaging.
      Historical progress: 2,597 individual FBX variants are cataloged. One hundred and ninety-seven
      selected formations, rocks, pebbles, crystal clusters, trees, grass, cacti, fungi, ore and
      deliberate-site props are encrypted. The natural models default for new
      supported biome choices only after key access is verified; built-in scenery
      remains selectable and saved choices are preserved. Ore and built-site props are
      manual-only. The other 2,400 remain source-only, not discarded or approved for runtime
      placement. Further mining, forge, construction, equipment and other categories
      remain to be reviewed and integrated; visual acceptance remains open.
      Small Pure Poly grass and pebble clusters are passable ground cover in suitable biomes.
      Brighter mushroom clusters generate in fungal groves and temperate forests,
      not automatically in natural Cavern.
      Six distinct leafless trees add variety to protected Dead Forest generation.
      Both scenery choices use leafless legacy trees rather than the crimson-leafed
      model previously labeled bare; existing placements are unchanged.
      Three ore-stone shapes in seven colors are available as manual decorations;
      mining interactions and depleted states remain unimplemented.
      All six crystal-cluster shapes and seven colors are available; blue, green
      and red variants generate in suitable crystal biomes, while the other colors
      are manual-only.
      The natural-scenery review adds six cactus shapes, two pebble clusters and
      four dark mushroom groups. Similar variants and single grass blades remain
      source-only pending suitability or ground-cover density review.
      Three cave outcrops, three brown rocks and seven mossy rocks add
      biome-appropriate variation; flat-topped plateaus remain source-only pending
      walkable-surface behavior.
      Twenty chest variants are manual decorative obstacles only; opening,
      storage and loot interactions remain unimplemented.
      Ten money bags and seven ingots are manual, passable decorations rather
      than usable inventory; individual coin models await item or grouping support.
      Remove Placeables now removes registered manual props as well as scenery,
      including placements still loading, without deleting constructed walls.
      New trees, cacti and rocks retain the existing grid-cell movement policy;
      physical footprint and cluster collision remain a separate open task.
- [ ] **Organic natural routes and scenery clearance** - High-density Caverns
      can place stalagmites through boulders and leave unnaturally straight,
      cleared walkways between entrances. Account for actual model footprints,
      scale and placement when avoiding obvious interpenetration, while retaining
      natural clusters and allowing appropriate contact between rocks. Larger
      formations and tightly packed clusters can block movement; small formations
      remain passable. Use their actual physical footprints and the creature's
      occupied space rather than blocking every square an asset touches. Assets
      can occupy fractions of a square or span several squares. Connect every
      usable door and entrance with supported routes at least wide enough for a
      Medium creature (5 feet), using organic gaps between clusters rather than
      visible straight-cut or deliberately landscaped walkways.
      Apply the same consideration to other natural biomes and areas needing
      traversable access, without changing deliberately constructed roads.
      Verify dense and sparse generation across seeds, sizes and entrances,
      including visual clearance, real traversal, save/reopen and performance.
      Existing saved or authored scenery must not change without explicit editing
      or regeneration; obtain visual review before marking this complete.
      Progress: new cavern terrain and underground scenery use bent, supported
      entrance routes instead of broad straight strips. The new terrain recipe
      is versioned; earlier recipes remain reproducible, and linked version-six
      chambers remain compatible with regenerated maps.
      Transformed model bounds protect a five-foot gap and reject formation/boulder
      or formation/formation intersections; shifted formations require level
      support. Clusters now leave
      open pockets and use varied sub-square positions. The direct generation
      path is also covered, and saved/authored scenery is unchanged.
      Multi-square formations, size-aware physical blocking, other natural
      biomes and visual review remain.

- [x] **S1 - Restrained, architecture-aware windows** - Reduce automatic window
      density, especially on large buildings and dense city blocks. Use deliberate
      spacing, solid wall sections and different opening patterns for homes,
      civic buildings, keeps and defensive towers. Castle turrets should not have
      ordinary outward-facing windows by default; keep suitable courtyard-facing
      openings. Treat possible arrow slits as a separate later choice, not
      automatically traversable full-size windows.
      Acceptance: compare small/large buildings, city skylines and every castle
      tower orientation; verify the intended sparse counts and actual opening
      clearance. Retain manual window authoring/resizing and preserve existing
      saved/manual features until explicit editing or regeneration.
      Verified: optional window-layout recipe caps new automatic openings at
      two per facade/floor, with inward-only castle-turret faces. Representative
      dense-city/castle renders have approximately 50-65% fewer windows. Legacy
      saves, manual edits, feature resizing, Undo and real window travel retain
      regression coverage. This completes density and defensive-facing rules,
      not variable window dimensions or richer facade composition (S1b).
- [x] **S1b - Variable window sizes and intentional facade patterns** - Use the
      existing resizable-window model in generation, not only manual authoring.
      The former automatic windows defaulted to 5 by 5 feet with a 2-foot
      sill and repeated castle openings in a single vertical column.
      Vary width, height, sill elevation, position and per-floor patterns
      through deterministic architectural recipes. Compose large hall windows,
      smaller domestic openings, deliberate blank wall sections and appropriate
      multi-storey windows instead of simply randomizing every aperture.
      Keep the sparse-window and inward-facing turret rules from S1.
      Acceptance: compare generated homes, civic buildings, keeps and towers
      across multiple sizes/seeds; demonstrate real dimension and arrangement
      variation, not only counts or tint, with no universal repeated column.
      Generated features must remain selectable/resizable through the same
      controls as manual windows. Preserve actual body clearance, stairs,
      balconies, floor slabs, sight and managed connections. Tall windows must
      not silently remove intervening floors. Preserve existing saved/manual
      features until explicit editing or regeneration, and retain performance
      budgets, exact locked-seed repeatability and save/reopen coverage.
      Verified: seeded version-2 recipes vary dimensions, sills, positions, blank
      rows and tall hall features. The normal size controls create manual
      overrides for generated windows; Undo, old recipes, real per-floor
      connections and intact floor slabs are covered. Native cliff-castle
      inspection confirmed 26 distinct generated opening sizes in one seed.
- [x] **S2 - Genuinely variable castle generation** - Replace the mostly fixed
      castle composition with seeded structural choices: overall footprint, keep
      dimensions and height, wall height and shape, number/placement of towers
      and buildings, courtyards, gatehouses and complexity. Retain an intentional
      architectural hierarchy rather than scattering unrelated random pieces.
      Acceptance: multiple unlocked seeds must produce visibly and measurably
      different geometry, not only names, colours or heraldry. A locked seed must
      reproduce exactly. Generated doors, stairs and wall walks remain usable,
      with bounded geometry/map counts and no destructive occupied edits.
      Verified: sixteen sampled seeds yield sixteen structural fingerprints;
      citadel/bailey/palace variants change real dimensions, tower/building
      counts, heights, flared curtains and supporting buildings. Door/stair
      support, complex-variant actual-rig travel, repeatability, save/reopen,
      authoring guards and navigation budgets are covered. Site-specific
      cliffside/mountain work is tracked separately in S4a/S4b below.
      This verifies structural variation, not final visual acceptance of the
      ordinary castle building itself; its architectural redesign is S2b.
- [ ] **S2b - Grand, connected Castle/Fortress architecture** - Redesign the
      ordinary castle's main keep/building itself, not just its terrain, outer
      walls or colours. User feedback: a box with four grain-silo-like towers
      still does not read as a castle. Compose joined keep wings, halls,
      gatehouses and courtyards with varied heights, rooflines and proportions;
      towers should support that composition rather than define the whole
      building. Reuse shared snapping/compound-building assembly rules instead
      of duplicating them in generation. Evaluate a larger empty/default grid
      for grand layouts, not merely a scaled-up version of the same box.
      Preserve manually sized/populated maps and existing scenes until explicit
      generation/editing. Acceptance: compare the main castle silhouette and
      connected interiors across seeds and supported grid sizes; retain usable
      entrances/stairs, deterministic generation and save/reopen, and obtain
      user visual acceptance. This is separate from S4's cliff/mountain landforms.
      Implementation progress: ordinary grand castles now share seven connected
      keep/wing/hall/court/gatehouse/watch parts, varied heights and roofs, an
      open-sky courtyard and supported arched access. Compact 25/40-square cases
      retain connected halls; no default-grid increase or saved-scene remodeling
      was needed. Public snap previews/Cancel, atomic commit/Undo/Redo, stable
      existing-format joins/reopen, real character walking and member-floor
      crossing, protected construction and disconnect-then-edit are covered.
      Native 25/40/50/60-square exteriors and structural sections were rendered;
      compact wing rooflines were refined and measured below the principal keep.
      Compact front bastions now retain supported 25-foot diameters and remain
      lower than 30/40-foot principal keeps; seed 7 was reviewed again natively.
      The local-dependency fixture rerun covered 25/40/50/60 x seeds 1/7/42,
      both views, with no shader failures, external/host requests or app storage.
      Previews also compile immutable floor/opening topology. Current-actor
      commit checks and occupied Undo after real paid movement are covered.
      Authenticated player commands now cross generated joins and return on
      25- and 50-square castles, preserving identity, health and exact movement
      charges; retrying a command does not charge twice. User visual signoff
      remains open; passing geometry tests are not artistic acceptance.
      The 20-square fortress wing/bastion overlap is fixed for new layouts;
      multiple seeds now retain supported approaches and connected keep wings.
      New grand and ruined bastions also clear their overlapping curtain walls,
      preserving access to their battlement stairs in both directions.
- [ ] **S3 - Natural caves, not surface moon bases** - Generate irregular,
      excavated chambers and passages within rock/terrain instead of assembling
      exposed dome-and-tube shells. Vary chamber proportions, tunnel direction
      and width, entrance shape, floor/ceiling relief and rocky silhouettes while
      keeping a clear connected route. Retain domes/tubes as useful manual shapes;
      do not silently remodel existing saved structures.
      Acceptance: exterior entrances look like rock openings; interior/cutaway
      views reveal readable natural chambers. Test continuous support, headroom,
      turns and actual creature movement through joins. Avoid expensive world-CSG
      rebuilding during previews or idle frames.
      Full-map Underground interiors now use the existing elevation tools
      for Cavern, Fungal Grove, Crystal Fields/Spires and Eldritch Rift
      to sculpt tall rock ridges and low uneven floors. Procedural stalagmite/
      stalactite generation and Build tools have been removed; reviewed
      cave-formation models are now placed as removable scenery. Saved prototypes
      remain readable and removable.
      No new cave-wall volume or
      floor-mask geometry is used. Automatic side chambers
      and an Add tunnel/chamber control connect separate visual
      areas retain paid movement, saved identities and authored-map protections.
      Independent blank chamber maps now connect through logical passages.
      Remaining S3 work includes outdoor entrance visuals, suitable cave
      formations, ceiling presentation and artistic acceptance, not placing
      dome shells or short cutaway walls in Underground maps.
      Prerequisite progress: S4b uses real excavated approaches/halls within a
      painted mountain heightfield. The general Cavern and other natural-cave biome recipes
      no longer use the earlier surface-shell arrangement.
- [ ] **Boundary-wall cutaway coverage and visual acceptance** - Complete the
      remaining area-type coverage and user review; the Cavern/Dungeon core
      implementation already passes focused checks. When surrounding terrain or
      boundary walls, such as Cavern or Crystal Spires walls, obstruct a
      participant's view of the scene, hide only the obstructing portions for
      that viewer and restore them as the camera moves. Remove boundary-wall
      portions between the camera and usable floor in the currently viewed area,
      even without a selected creature. Never cut away the floor, interior walls
      or buildings; the floor must remain visible and clickable for interaction.
      Apply across area types, using the user's camera rather than the
      character's line of sight. Keep each participant's view independent and
      retain authoritative physical geometry, traversal, sight and player-data
      privacy. Verify floor picking, multiple camera angles, entrances, DM and
      player views, and unobstructed walls before visual acceptance.
      Progress: elevation-based cavern boundaries and generated Dungeon perimeter
      walls now cut away per viewer and follow camera rotation, with clickable
      floors and preserved interior walls. Host/player rendering, rotation and
      reopening are covered. Other area types and visual acceptance remain open.
- [x] **Independently generated cavern chambers and entrances** - For every
      natural Underground variant, let the DM choose a total chamber count
      including the starting map. Create each additional chamber as its own
      blank map until the DM generates or edits it independently. Build a
      traversable, branching network through the existing Main entrances:
      each link pairs available entrance/exit endpoints on its two maps.
      The maps are logically connected, not required to touch or align in world
      coordinates, and resizing one must not reposition the others.
      Let the DM designate one or more entrances as leading outside; create
      blank outside maps, allowing the DM to choose whether destinations are
      shared or separate. Shared outside maps need distinct entrances for each
      connection. Allow other entrances to remain unconnected for later use.
      Preserve existing chambers, contents and links during per-map generation;
      prompt for a resolution if there are too few available endpoints rather
      than silently discarding a link. Cover real player traversal in both
      directions, independent generation and sizing, existing saves, occupied
      linked maps, save/reopen and privacy between separate maps.
      Implemented: generation review creates blank linked chambers and shared
      or separate outside maps. Additional blank areas can be linked later.
      Entrance markers and accessible controls initiate paid, host-authorized
      travel. Independent resizing preserves other maps and links. Tests cover
      persistence, blocked landings, player privacy and cached cloud projections;
      the physical cavern-area workflow remains available and explicitly labeled.
- [x] **Underground local lighting** - Make every Underground biome, including
      Dungeon, independent of the outdoor sun's direction and time of day.
      Use local visual light from scene sources such as torches or glowing
      crystals/fungi, with enough ambient light to remain usable. Update their
      illumination when sources are added, moved or removed.
      The audited Dungeon, Props and Tavern packs contain candidate torches,
      lanterns and sconces; review their materials and licenses before use.
      Keep this visual lighting separate from the later gameplay darkness and
      darkvision rules. Avoid light leaking between separate maps; restore
      outdoor lighting on return and verify DM/player views, map switching,
      save/reopen and a bounded lighting/shadow rendering cost.
      Implemented: all six Underground variants use a fixed ambient profile,
      with the outdoor sun disabled. Generated Dungeons include CC0 torches,
      which can also be added or removed as placeables. Fungi and crystal-like
      scenery can illuminate nearby terrain. Up to eight nearby point lights
      render without shadow maps; they are visual only and follow the current
      map, source changes and the camera. The host/player transition and
      save/reopen paths are covered. Cave formation assets and cave shape
      remain separate work.
- [ ] **Underground vegetation and asset suitability audit** - Remove ordinary
      surface trees and tree-like placeables from true cavern/dungeon contexts.
      Cavern and Fungal Grove already exclude ordinary trees; Eldritch Rift
      retains the explicit magical-tree exception. Complete the replacement
      with suitable cavern roots, mushrooms, crystals, rubble, bones, fungi,
      stalagmites and other underground-appropriate assets. Suitability changes
      alone must not remove authored trees; confirmed map regeneration follows
      the clear-and-replace behavior above.
      Progress: Fungal Grove now generates grounded, glowing purple clusters and
      giant caps from two reviewed CC0 models. Player presentation and reopening
      are covered; user visual review is deferred.
- [ ] **Use the available cave-formation assets** - Review and integrate
      suitable stalagmite clusters and stone columns. Normal Cavern previously
      generated rocks and mushrooms, not these formations. Add appropriately
      varied, grounded formations without blocking required passages or adding
      duplicate overlay geometry. Verify licensing/notices, packaging, density,
      support, navigation, player presentation and save/reopen, with multi-angle
      visual inspection. Stalactites are not required.
      Progress: both reviewed cave models now populate Cavern as grounded,
      size-varied, clustered scenery, with reserved entrances clear and opaque
      sight bounds. Density targets use eligible cave floors, and rejected
      model-specific sites no longer consume the target.
      Denser settings add more nearby formations; the terrain mesh,
      grid and scenery now share the same restored elevation scale.
      Public-runtime models now use CC0 derivatives, with their source terms
      and fingerprints recorded; the previous restricted models remain local.
      The formations now have embedded CC0 stone texture for surface detail
      under ambient cave lighting. Host/player rendering and reopening are
      covered. The Pure Poly selection adds eight stalagmites,
      five columns and seven gray rocks without random cave torches. User visual
      review is deferred.
- [ ] **Make Crystal Spires look like spires** - Replace the predominantly
      ordinary rock/pebble silhouettes with clearly tall, varied crystal spires
      or pillars, using appropriately tinted cave formations or suitably
      stretched existing rocks. The audited Tavern pack also contains two
      source-only crystal-cluster models worth evaluating. Preserve suitable
      spacing, passable routes and biome colors. Inspect multiple seeds and
      angles and verify scale, support, performance, player presentation,
      licensing and save/reopen.
      Progress: size-varied, tinted cave clusters replace the generated
      rock/pebble mix and emit bounded local light. Higher density increases
      clustering; instance bounds are refreshed after regeneration so visible
      spires are not culled. A depth prepass keeps overlapping formations in
      their correct order as the camera moves, while retaining their translucent
      colors. Grounding, clear entrances, player rendering and save/reopen are
      covered; user visual review is deferred.
- [ ] **Revisit crystal biome variants and palettes** - Crystal Fields and
      Crystal Spires look very similar; decide whether both variants are needed
      or should be combined. Consider a generation-time crystal color selector:
      warm (orange, red and yellow), cool (blue and purple), bright (white),
      and dead (black, gray and colorless). Preserve existing saved maps and recipes.
- [x] **Dungeon variant and connected-layout foundation** - `Dungeon` belongs to
      the Underground family and is distinct from natural Cavern, with deliberate
      rooms, corridors, dressed masonry and a constructed palette. Planned
      Dungeons use separate connected room maps rather than randomized rocky caves.
      Generation creates variable connected rectangular rooms and corridors,
      with open physical doorways, paving, torches and instanced masonry on
      boards of at least 12 x 12 squares. Existing collision and sight geometry
      remains authoritative. Existing maps retain their supported wall visuals;
      planned door and floor connections use shared traversal/state mechanisms.
      Overhead views now hide generated doorway lintels locally, exposing the
      clickable openings while preserving jambs and physical collision/sight.
      Tilted views restore the lintels; host and player rendering are covered.
- [ ] **Dungeon furnishing and remaining interactions** - Add purpose-specific
      cells, storage, furnishings, traps and loot, with supported gameplay
      interactions and suitable visual dressing. Review remaining door/stair
      integration gaps without recreating the implemented shared connectors.
      Preserve connected-room identity, collision, sight, movement costs,
      player privacy and existing saves. Native visual rollout and user
      acceptance remain separate requirements.
- [x] **Dungeon grid-edge coverage and room variation** - Extend the playable
      layout and outer walls to the selected grid edges instead of leaving an
      unused perimeter. Let the DM select the room count, and generate
      meaningfully different room sizes, placements and connected layouts across
      seeds instead of repeating an equal-sized central-corridor plan. Fit the
      selected count with usable openings and routes; if it physically cannot
      fit, notify the DM and request a grid-size or room-count adjustment.
      Keep locked seeds reproducible, retain instanced visual replacement and
      authoritative physical walls, and validate several grid sizes and seeds,
      connectivity, save/reopen and multi-angle appearance.
      Implemented: choose 1-16 rooms, with grid-specific fit guidance before
      replacement. Seeded partitions vary room dimensions and straight, T or
      cross corridors; their physical walls reach the grid edges and retain
      connected routes and torch placements. Real geometry, host-authorized
      player travel, saved choices, unchanged scenes after invalid choices, and
      multiple sizes/seeds are covered. Isolated native views were inspected;
      user visual review remains appropriate. **Next Dungeon layout** now cycles
      genuinely different wall layouts while retaining grid size and room count,
      even with seed lock on. The replacement warning can be skipped and restored
      per browser; ordinary locked generation remains repeatable.
- [ ] **Shared interior planner: remaining coverage and native building layouts** -
      The core room/floor planner, connectors and safe edits are implemented.
      Complete remaining integration and acceptance, including native automatic
      building layouts when ready; do not recreate the existing planner.
      For caves/caverns, mines, castles,
      Dungeons and other multi-room or multi-level interiors, offer the usual size
      and density choices plus Generate or Build manually, a floor count and
      room/chamber counts per floor. Hide room counts in manual mode and open
      the DM top-down planner before generating maps. Draw, move and resize room
      areas on a five-foot grid; select floors and show the previous floor in a
      lighter, distinct color for alignment. Connect opposite-facing walls by
      right-clicking one wall and then its counterpart. Gaps are diagram spacing;
      the links are logical, and hallways or tunnels can be drawn as separate
      areas. Allow multiple links where wall space permits. Designate
      biome- and structure-appropriate between-floor links such as stairs,
      spiral stairs, ladders, rope shafts, ramps or trap doors; stairs may also
      occur in caverns and mines. Require the entire room/floor network to be
      connected before generating the planned maps; a single room is allowed
      when connected outside. Allow safe editing after generation. Preserve
      existing scenes and leave canceled or invalid plans unapplied. Mines do
      not yet exist and are deferred; connector availability needs clarification.
      Progress: generation review integrates automatic and manual planning for
      Underground, Castle and Settlement variants. The planner supports floor
      ghosts, explicit hallways/tunnels, positioned wall links and vertical
      connections; deterministic multi-floor plans generate separate rooms,
      including five-foot constructed and natural-cavern rooms. The DM overview
      reopens saved layouts for safe edits; unchanged generated scenery can be
      rebuilt while edited content and occupied rooms are protected. Natural
      chambers use biome scenery and available protected models, while constructed
      rooms use density-controlled torches. Transactions, save/reopen, player
      travel and the core browser workflows have focused coverage.
      The preview can replace an unlinked map or a whole planned interior after
      explicit confirmation, or add a separate named location. It preserves
      unrelated maps and character sheets, refuses untracked external links,
      shared areas and active area effects, and rejects stale confirmations.
      Building and castle exteriors are deferred while the interior workflow is
      tested.
      Floor links use access points with up/down controls; rope movement costs
      are now handled manually as recorded below. New ladders and ropes
      have lower-floor fixtures, upper-floor openings, safe shaft landings and
      clipped two-way sight; new trap doors have guarded physical hatches and
      openings. New straight and spiral stairs and ramps have walkable surfaces,
      upper openings and landing markers; their fit is checked on both floors.
      Existing fixtures stay unchanged.
      Controlled flight descent supports partial checkpoints, safe landings and
      rollback. Cloud player views follow authorized floor changes and recover
      after reconnecting when an observer has moved. Changing an existing floor's
      elevation or name, or destructively editing occupied or authored rooms,
      is not supported.
      New floor connections use aligned single-point placement and directional
      stairs and ramps; saved offset stairways remain valid.
- [ ] **Hide rendering outside irregular room footprints (awaiting user review)** - In joined,
      nonrectangular and circular rooms, render the actual room shape rather
      than showing the surrounding unused grid or terrain. A ring of joined
      boxes must retain its empty center. Keep authorized views through open
      connections; preserve player visibility and safe movement.
      Progress: DM and player terrain, grid and overview now follow the saved
      footprint, including partial circular cells and holes. Focused geometry,
      visibility and browser checks pass; awaiting user review.
- [ ] **Fix one-sided interior door access (awaiting user review)** - Reproduce the reported doorway
      from Room 1 to Room 2 that does nothing when clicked, although it works
      from the opposite side. Ensure both directions work while retaining DM
      and player access rules.
      Progress: wall openings have an invisible doorway-sized click target,
      including inset walls; real browser clicks work in both directions and
      nearby obstructions still block picking. Awaiting user review.
- [x] **Investigate flat cavern generation** - Compare the current planned
      cavern floors and walls with the earlier cavern generator and determine
      whether the natural variation changed. Report the comparison before
      deciding on changes; preserve navigation, connectors and existing saves.
      Confirmed: shaped planned caverns explicitly flatten the floor and use
      uniform-height shaped walls. In the user's current 24-by-19 room, all
      456 floor cells have the same height; the earlier generator for the same
      seed and dimensions produces three floor heights and varied rock ridges.
      The original comparison and cause report are complete. Subsequent
      appearance and performance changes remain separate work below.
- [ ] **Cavern appearance and generation performance follow-up** - Resolve the
      remaining appearance feedback and measured generation/switching overhead.
      Preserve navigation, connectors, floor support and saved room identities;
      distinguish confirmed CPU costs from unverified GPU/camera lag.
      The user chose uneven physical floors and natural rock walls, with usable
      routes and landings, and wants existing generated rooms updated as well.
      Progress: new shaped caverns use seeded physical floor variation and
      rock-textured walls, reserving walkable routes and connector landings.
      The earlier guarded upgrade was a development-only step; it and the
      historical planned recipes were subsequently retired in the purpose-driven
      cleanup. Current natural/planned cavern recipes are 7/14. The following
      paragraphs retain the review history, not a promise to restore retired
      upgrade tools.
      The current test campaign was backed up and its eligible rooms upgraded
      without changing the layout or other room. User feedback: the new walls
      protrude inward as isolated blocks and the grid appears to float above
      the floor; this does not match the earlier cavern appearance. The
      correction removes the extra rock cells and keeps grid heights aligned
      with physical floor support. The current rooms were backed up and
      corrected without moving their generated scenery; awaiting user review.
      Follow-up: the user prefers Area 2's continuous, thick rock boundaries
      and wants similar walls on shaped rooms outside the drawn footprint, so
      the planned walkable floor remains clear. Preserve openings, connected
      views, floor support, existing room layouts and player visibility.
      Progress: shaped caverns now generate physical exterior rock with varied
      tops, doorway cutaways and privacy-safe player views. An isolated copy of
      the current layout retained its rooms, passages, floors and scenery.
      The current test campaign was backed up and its eligible rooms updated
      with all scenery and connections preserved; awaiting user review.
      User review: the shaped walls still look flat and manufactured, and the
      circular room appears to have two stacked wall tiers. Restore a natural
      cavern appearance comparable to the earlier biome while keeping the
      planned floor clear, walls physical and connections usable.
      Progress: the two wall shells now meet as one continuous boundary, with
      physical rock facets, smoother uneven crowns and a mottled biome-colored
      surface. The current campaign was backed up and updated after an isolated
      verification preserved its layout, floor heights, connections and
      scenery; awaiting user review.
      User reports possible lag and inconsistent cavern generation after the
      wall changes. Measure the earlier and current room geometry and isolate
      the slow operation before deciding how to restore consistent performance.
      An isolated comparison of the same circular room measured switches at
      roughly 0.6-1.1 seconds with the current walls versus 0.16-0.22 seconds
      before them. The current wall mesh and saved collision geometry are much
      larger; profiling identified scene copying and curved-mesh rebuilding as
      major costs. Camera cutaway CPU time was similar in this test; GPU and
      interactive camera lag have not been independently confirmed.
- [ ] **Restore pre-planner biome generation (awaiting user review)** - Reuse the original biome
      generators for all affected planned interiors instead of replacing their
      output with the newer wall/terrain generators. Keep the planner, usable
      connections and drawn room outlines; circular outlines may be approximated
      on the five-foot grid. Current test campaigns are disposable and must not
      be backed up or migrated for this work. Temporary baseline: `d9835da`.
      Progress: restored the original cavern heightfield and matching wall
      shading, retained five-foot room masks and connected routes, reused the
      Dungeon wall kit and settlement/castle interior palettes, and verified a
      fresh disposable multi-room test. Awaiting user review.
- [ ] **Rounder planned caverns and exterior walls** - Match a pixel-grid
      circle more closely, keep the drawn footprint largely playable, and place
      one or two rows of natural rock outside it as needed. Preserve useful
      connections, deliberate terrain variation, and responsive rendering.
      Progress: circle masks match the reference grid; exterior physical walls
      now apply to planned rooms in every supported interior biome. Awaiting
      user review.
- [x] **Restore the test portal** - Include a usable portal in the disposable
      test layout and verify portal rendering and traversal after generation.
      Progress: bidirectional portal rendering and traversal pass browser
      checks, and the fresh test layout includes a visible portal.
- [ ] **Clarify Location and Map navigation (awaiting user review)** - Review the confusing Location
      and Map controls in the Map & Focus menu. The user expects the connected
      rooms of one interior to belong to one map, with a separate site such as
      an added castle represented as a new location. Group rooms and floors in
      one site/map while retaining existing room-to-room transitions and
      separate physical spaces internally.
      Progress: the DM controls and overview group planned rooms and floors into
      one location, while separate sites remain separate through portals.
      Area switching and save/reopen pass focused tests; awaiting user review.
- [x] **DM use of interior access points without a creature** - Let the DM use
      doors, stairs, ladders and other access points without selecting a
      creature. This moves only the DM's view, not creatures or other viewers.
      The DM can view through a closed or locked door without changing its
      state. Players still require a character and authorized travel; preserve
      normal creature travel when a creature is selected.
      Implemented: the access popup offers DM-only view navigation for physical
      and logical connections; closed doors stay closed. Unit and browser tests
      verify player restrictions and unchanged creature positions.
- [x] **Replace an existing planned interior with a new biome** - Reproduce the
      reported attempt to generate a multi-room, multi-floor cavern over a
      multi-room, multi-floor Dungeon that left the Dungeon unchanged. The
      earlier preview rejected linked interiors; identify the actual failure,
      report it clearly and offer **Replace** or **Add** when generating over an
      existing area. For replacement, replace the entire existing interior after
      an explicit warning. A confirmed replacement may remove its room contents,
      placed creatures and edits; preserve unrelated maps and character sheets,
      handle affected external links safely, and make failure/cancellation atomic.
      Implemented: a confirmed replacement removes the whole planned interior
      and retains outside maps, unrelated maps and sheets; unsupported external
      links, shared rooms and remaining area effects are refused explicitly.
      A two-floor Dungeon-to-Cavern browser test covers cancel, replacement,
      save/reopen and independent addition; a connected player whose room is
      removed loses the old viewpoint. Classic generation also offers a named
      addition or explicit whole-interior replacement, with cancel and reopen tests.
- [x] **Add multiple generated maps to one campaign** - When the DM generates
      another area over an existing one, offer to add it rather than replace
      existing content. Support adding a separate full map/location in the
      same campaign and make maps easy for the DM to name, access and switch
      between. Preserve existing maps, creatures, links and character sheets;
      respect campaign limits and atomic save/cancel. Independent locations and
      map browsing already exist.
      Implemented: planned and classic generation can add a named separate
      location, preserving existing content and switching the DM to the new map.
      Replacing a planned interior requires explicit whole-interior confirmation;
      cancel, save/reopen, stale confirmations and failed saves are covered.
- [ ] **Mixed-biome connected interiors (awaiting visual review)** - Allow an addition to an existing
      interior to use a different biome or variant for a chamber or floor,
      such as distinct cavern types in different chambers or a Dungeon level
      below several cave levels. Each area remains a separately rendered map
      or grid; this is not multiple biomes overlaid on one visual grid. Support
      an editor selector for area/floor biomes that defaults to the originally
      chosen biome, appropriate connections and safe generation/editing without
      altering unaffected areas.
      Progress: floor defaults and room overrides are supported in the planner
      and saved-layout editor. New rooms inherit their floor biome, existing
      rooms retain overrides. Hearthfold walls and torches now cover new planned
      constructed rooms and Dungeon floors; other constructed floors remain built-in. Pure Poly
      scenery remains limited to supported caverns. Browser tests cover
      mixed generation, adding a chamber, editing, reopening and authorized player
      sight across different room biomes; broader visual acceptance remains open.
- [ ] **DM group or party transfers (later)** - Add explicit controls to move
      selected creatures or a party between areas or independent campaign
      locations. Keep this separate from DM-only view navigation. Preserve
      creature identities, character state and player-following views; validate
      arrivals and combat behavior and commit transfers atomically.
- [x] **Restrict access-point markers and add a DM legend** - Remove the large
      access-point circles from normal map views and from all player views.
      Show indicators only to the DM in top-down view, with a small,
      minimizable legend visible only in that mode. Keep doors, stairs,
      ladders and other connections usable without exposing hidden player data;
      decouple interaction hit targets from the visible circles.
      Implemented: indicators appear only in the DM's top-down view, with a
      minimizable legend; actual doors and hatches remain visible. Player ramp
      traversal, door navigation, terrain picking and view changes have focused
      unit and browser coverage.
- [ ] **Make planned stairs visually continuous (awaiting visual review)** - Stairs viewed from an upper
      floor should read as a descending staircase, not just a hole; lower-floor
      stairs should look supported rather than like floating steps. Preserve
      real openings, walkable geometry, sight, safe landings and saved layouts.
      Check straight and spiral stairs from both floors and multiple angles.
      Progress: new directional flights physically align beneath their upper
      openings, use their actual lower landings, and add supported straight or
      central-column spiral treads. The DM sees clipped lower-floor geometry
      through the opening, with the grid cut around holes. The existing opening
      now contains a depth-compressed, render-only 3D stair relief with visible
      tread edges for the DM and players; physical movement and sight stay
      unchanged, and the player data does not expose the lower map. Visual
      acceptance remains open.
- [x] **Correct the previous-floor planner ghost** - The second floor correctly
      shows the first, but the third reportedly also shows the first. Show the
      appropriate immediately previous floor, e.g. floor 2 behind floor 3, in
      its lighter distinct color. Verify selecting, adding and removing floors
      and changing between nonadjacent floors.
      Implemented: the ghost is derived from the next lower floor rather than
      the last floor visited; unit and browser tests cover skipped floor choices.
- [x] **Per-floor dimensions in interior generation and planning** - In manual
      mode remove, rather than disable, each floor's room/chamber-count field.
      Label width and height as **Floor size**, with a choice between one size
      for all floors and individual sizes. Let the DM adjust each floor's size
      in the planner as well. Keep five-foot grid alignment, validate each
      floor separately, and do not silently clip or delete existing rooms.
      Implemented: manual mode removes room-count inputs and preserves prior
      automatic counts. Shared or individual floor sizes flow through review,
      generation, planner editing and save/reopen; shrinking cannot clip rooms.
      A larger lower-floor ghost remains visible beyond the active floor.
- [x] **Fit the interior planner to the window** - Keep the planning workspace
      and controls usable without scrolling the whole page up and down while
      designing; support a readable fit and navigation for larger grids. Move
      floor selection into a selectable sidebar list where Connections is now,
      with Add floor and Remove floor beneath it, while retaining discoverable
      connection selection and management.
      Implemented: the floor list and connection controls are in the sidebar;
      the grid fits with zoom, fit and Shift-/middle-drag pan. Responsive browser
      checks include windows as small as 720 x 600.
- [x] **Single-point vertical connector placement** - Select one point on an
      upper floor and automatically connect to the nearest lower floor with an
      eligible room at that position; show an error when none exists and warn
      when intermediate floors are skipped. Prompt for the downward direction
      of stairs, ramps and other directional connectors, and keep physical
      fit/clearance validation. Apply alignment to all new physical connectors,
      replacing the previous offset-stair option; preserve existing saved
      connections.
      Implemented: the planner selects the nearest room below, reports missing
      landings and skipped floors, and applies the chosen descent direction to
      physical stairs and ramps. Automatic planning no longer creates offset
      flights when aligned placement fails. Existing offset layouts remain
      editable; directional generation and save/reopen have browser coverage.
- [x] **Nonrectangular and joined interior areas** - Support L-shaped,
      circular and other room/hallway shapes, including composing boxes.
      Areas sharing an edge on a floor join into one room with the shared wall
      removed; corner-only contact stays separate. A visual gap also keeps
      areas separate and may require a connection. Circular walls should be
      smooth, with size and position snapped to five feet. Preserve logical
      connectivity, safe editing, physical movement/sight and saves.
      Implemented: touching or overlapping boxes form one physical room;
      circles, mixed pieces, exposed notch/curved wall links, per-piece edits,
      safe regeneration, scenery clearance and cutaways are covered by focused
      unit and browser tests. Inadequate curved overlaps are refused.
- [x] **Edit and remove interior connections** - Make it clear how to select,
      edit and remove wall, floor and portal connections in the planner and
      saved layouts. Validate the resulting network and preserve occupants, authored
      content and atomic save/cancel behavior.
      Implemented: wall, outside, floor and portal connections can be selected,
      edited, moved or removed while retaining identities and save guards.
- [ ] **Connected underground areas and line of sight** - Generate Dungeons as
      separate room areas connected by logical doorways rather than one walled
      map. Reuse existing building-area, door, sight and travel
      mechanisms where applicable, and adapt cavern links for unaligned areas.
      In both Dungeons and caves/caverns, players see what their active character
      has line of sight to, including visible parts of adjoining areas through
      open doors, tunnels or passages; blocked or out-of-sight content stays hidden.
      Enforce visibility in host-authorized player data, not just by hiding
      meshes, including when a party is split across areas. Preserve character
      identity, movement and combat state through authorized transitions. Account
      for existing Dungeon room counts, layout cycling and campaign map limits;
      do not silently remodel existing saved Dungeons.
      Progress: player passage travel now preserves canonical focus and camera
      history when the DM follows that character, while an unfocused DM stays
      on their own map. Versioned logical passages support multiple positioned
      wall openings and logical doors with authorized interaction and travel.
      Open planned doorways, passages and new physical ladder/rope openings now
      publish host-clipped terrain, scenery and authorized
      creatures across multiple rooms and floors, including views from outside entrances, without
      exposing destination map data, obstructed creatures or invisible creatures.
      Closed doors and blinded observers publish no view beyond them. Local,
      cloud-projection and browser tests cover the privacy boundary, cycles,
      mixed door/shaft paths, 128 connected floors and long or parallel sightlines.
      Creatures use native models, including flying and climbing poses, and can
      be selected for host-validated targeted actions. Scenery uses
      authorized local assets and host-checked, clipped model surfaces, including
      partially visible encrypted models and transparent textures. Protected
      models are processed only in host memory; player snapshots contain masks,
      not raw model geometry. Older rooms need reopening and saving to capture
      visibility metadata. Players
      can zoom out to frame authorized areas while retaining character-follow.
      Area effects can reach connected rooms through open, straight passages
      without exposing unseen recipients. Effects can originate on visible
      connected-room floors, and lasting effects can move between visible floors
      with host-verified terrain, range, location and Undo. Corner spreading,
      movement paths, triggered effects and visual acceptance remain open.
- [x] **Multiple depths for underground networks** - Allow Dungeons and
      caves/caverns to contain connected rooms or chambers at multiple depths.
      Define how the DM creates levels and connects them, how players travel
      between depths, and how the DM-only overview displays those links.
      Choose connectors appropriate to the biome and structure: natural caves
      may use ramps or sloping tunnels, and stairs or spiral stairs may also
      occur in caverns and mines. Support travel in both directions. Preserve
      line-of-sight visibility, supported
      arrivals, split-party state, movement and combat continuity, and existing
      maps; verify generation, traversal and save/reopen.
      Progress: planned floors use host-authorized, bidirectional logical links
      for stairs, spiral stairs, ladders, ropes, ramps and lockable trap doors;
      travel preserves movement costs and landing safety. New ladder and rope
      links add physical lower-floor fixtures and upper-floor openings without
      blocking narrow routes, with clipped sight and guarded cross-floor falls.
      New trap doors have physical, state-dependent hatches and openings; new
      stairs and ramps have walkable physical geometry and upper openings.
      Verified: the 2026-11-29 audit passed all 246 interior-assembly cases,
      including six connector types, multiple floors, support, travel and
      save/reopen. Broader visual rollout and user acceptance stay separate.
- [ ] **Surface cave entrances must be terrain openings** - Replace the
      occasional surface “moon base” cave landmark seen in Plains/Hills/Mountain
      contexts with a readable hillside or ground entrance: sculpt a dark mouth,
      stone rim, approach and descending interior connection. The exposed
      entrance should not show domes or tube shells on the surface. Keep the
      actual interior as a separate connected underground area with a natural
      rocky ceiling/route.
- [x] **Biome asset integration matrix** - Before importing batches of new 3D
      assets, define a versioned suitability matrix per biome/variant covering
      category, density, placement spacing, elevation/roof/cave constraints,
      allowed surfaces, support footprint, scale, spectral/non-spectral
      variants, player-view privacy and save/restore identifiers. Include an
      ingest checklist so each asset pack can be mapped to the biomes where it
      belongs instead of becoming a global mixed-population menu. The current
      legacy catalog is fully enumerated, every biome has an explicit policy,
      unreviewed provenance is reported, ordinary-cave tree violations are
      diagnosable and Eldritch Rift remains the magical-tree exception. This
      runtime foundation covers placeable definitions, not every downloaded
      source model; the reassessment below records those candidates separately.
      See [ASSET-INGESTION.md](./docs/ASSET-INGESTION.md).
- [x] **Source-pack usage catalog** - Catalog the downloaded packs by the
      biomes/variants, scene role and intended generation consumer where they
      will be used. Current entries assign the cave pack to terrain entrances,
      modular dungeon kit to Dungeon/Castle interiors, village and castle kits
      to settlement generation, prop packs to dressing/cover and the Jampot pack
      to loot containers. Whole source packs remain `source-only`; selected
      reviewed representatives are available as biome-restricted placeables
      with packaged dependencies and browser-load coverage. The cave formation
      models now also serve Cavern and Crystal Spires. Six additional Village
      models are registered; four are used for generated town walls, roofs,
      gables and balcony rails, and two window models are registered but not
      used by that renderer. No whole source
      pack is enabled for generation.
- [x] **Isolated Hearthfold character and dragon compatibility trials** -
      Verified provisional humanoid body rigs against the shared motions without
      changing original geometry or production appearance catalogs. Temporary
      hand/finger limitations were accepted for these trials; further hand
      refinement remains paused. The separate dragon viewer verifies all
      12 original clips and a 13-clip edited variant
      with forward flight, relaxed leg release and corrected paw/foot settling.
      Original rig/geometry and unrelated clips are preserved. These private
      trials are not approval to add the appearances or modified dragon to gameplay.
- [x] **Persistent private capability and city-residences review** - Prepared
      a saved showcase with seven creatures, prepared spell/effect demonstrations
      and an airborne imp. Its expanded building review retains the four source
      city residences and ten furnished interior layouts while preserving
      user-moved actors, character records and prepared spells. Real rendering,
      room switching, reload and persistence were verified. This is separate
      review campaign data, not regeneration of existing user campaigns.
- [x] **Camps, Siege and Travel v2.0 source intake and private archive** -
      Catalogued 80 distinct static assets, 35 animated variants/75 clips,
      160 LOD GLBs and 72 collider GLBs. All 701 supplied files, including paired
      FBX/GLB variants, textures, Blender source and notices, were copied and
      independently SHA-256 verified against the unchanged Downloads originals.
      The private archive and `CATALOG.json` are under
      `%LOCALAPPDATA%\TavernTable\asset-sources\hearthfold\camps-siege-travel\v2.0`.
      It remains `source-only`, with runtime and production approval false.
      No runtime registrations, maps or existing version-one Camps assets changed.
- [ ] **Camps v2.0 building integration (deferred to the build session)** -
      Select and review suitable models, animations, LODs and colliders from the
      private catalog before protected runtime packaging or building integration.
      Version two rebuilds the geometry/palette and removes the old flame clips;
      its seven fire/smoke markers need application effects. Supplied tent
      colliders are solid, not proof of walkable tent interiors. Preserve
      existing model identities and saved scenes unless an upgrade is approved.
- [x] **Reassess all asset packs and the biome matrix** - Inventory every
      unique asset in the downloaded and existing runtime packs, including
      structures, cave formations, props and equipment; account for other pack
      types separately where biome suitability is not applicable. Reconcile
      pack manifests, actual models and runtime registrations without counting
      alternate formats as separate assets. Check classifications, intended
      uses, biome/variant suitability, scale, support, materials, licensing and
      notices. Record whether each asset is source-only, manually available or
      used in generation, and correct missing or misleading matrix entries.
      Report how many assets were missed or miscategorized and identify the
      affected packs. Validate the revised catalog and representative visuals;
      do not enable entire packs for generation without individual review.
      The audit found 685 distinct terrain source assets in 1,559 files, of
      which 675 were source-only at audit time, plus 118 unregistered Asset
      Quest forest models. Corrected six missing runtime attributions, five
      source-format descriptions and inconsistent representative-ID versus definition
      suitability. Measured source geometry and inspected representative
      visuals; other per-asset biome candidates remain unapproved. See
      [ASSET-INGESTION.md](./docs/ASSET-INGESTION.md) and
      [ASSET-INVENTORY.csv](./docs/ASSET-INVENTORY.csv).
- [x] **Resolve silently discarded biome asset weights** - Fungal Grove uses
      reviewed `mushroom-glow` and `mushroom-giant-cap` models. Magical-biome
      `family-spectral` weights are distributed across concrete variants without
      changing their total. Generation logs the biome, ID, weight and reason for
      future invalid selections; catalog, selection, suitability, packaging and
      host/player reopening are tested. Existing saves are not regenerated.
- [x] **Superseded: legacy modular castle/village cladding** - Archived scope.
      Outstanding design/variation goals now belong to **Hearthfold-native
      architectural variation** under the native rebuild. Preserve the approved
      legacy baseline and existing maps; the following records the earlier plan.
      Revisit the
      settlement generation plan after the new structure/prop packs are
      evaluated. Replace placeholder box/kit silhouettes where modular assets
      provide real walls, roofs, doors, towers, houses, market stalls, props,
      roads, fences and furnishing detail. Preserve connected-floor topology,
      doors/windows, supported stairs, player roofs and save identities while
      changing the generated visual assembly. Cover village/town, city, active
      and ruined castle variants, then cliffside/mountain sites. Use asset
      suitability and fallback rules from the biome integration matrix rather
      than coupling generation to any single pack. Village / Town uses fitted
      instanced walls and trim, tiled gables, and three-sided balcony rails
      without changing the physical shell. The whole-town joint pass addressed
      protruding gable timbers, offset wall planes, mismatched window/door holes
      and duplicate solid balcony rails. The user accepted that village visual
      pass on 2026-11-21 after multi-angle inspection. Hipped roofs and unavailable
      model kits retain their procedural visuals. The audit identified unused
      stone/wood-grid walls, dormers, shutters, overhangs, roof sizes, chimneys
      and balcony variants in the same Village pack, plus 116 separately named
      modules in the Castle Wall Kit. The earlier plan proposed reassessing them while
      preserving the approved baseline and physical topology; measure their
      triangle and material costs. Remaining settlement design variation and
      castle rollout are consolidated under the current native-building tasks.
- [x] **Consolidated: architectural variation from approved structure packs** -
      Unmet variation requirements now belong to **Hearthfold-native architectural
      variation**. This is a tracking consolidation, not completed Village/City/
      Castle generation or approval to remove legacy runtime support.

### Site-specific castles

Both variants have explicit generation choices under Settlements. Reopened
2026-11-06: the user rejected the rock-spur/terraced rework too. The actual
50 x 50 board took a sparse fallback with no towers, and the 60 x 60 version
still did not establish the requested visual distinction. Rebuild the landforms
with existing raised/lowered grid cells, not added rock solids, and make both
compositions recognizably fortified castles. Visual acceptance remains open;
do not equate passing physical tests with satisfying the artistic requirement.

- [ ] **S4a - Cliffside castle** - After S2, integrate a generated castle with a
      real cliff edge: varied elevation, supported foundations and courtyards,
      a convincing approach/gate and defensible exposed faces. Keep the cliff,
      drops and possible ledges physical rather than purely decorative.
      Acceptance: multiple seeds and map sizes preserve supported access, real
      falling rules, usable stairs and a clearly different silhouette from the
      flat-ground castle.
      Grid-based redesign implemented; visual acceptance pending: a high
      painted escarpment using positive and
      negative heights, with a substantial battlement keep, full curtain,
      corner/gate towers and arched approach. Standard 50 x 50 and 60 x 60
      canvases retain the full castle composition; compact boards still retain
      a keep, four towers and a complete curtain, not the former lone house/gate.
      Keep painted heights editable through the normal brush and Undo.
      Entrance/foundation and save/reopen checks cover 20-, 40-, 50- and
      60-square sizes, including rotated rectangular boards. Paid ascent and
      real-character entry/reopening cover the standard sites. A real-character
      50-foot fall requests 5d6 damage, applies prone and charges only the
      five-foot horizontal move. Final native visual acceptance is still required.
- [ ] **S4b - Mountain-integrated castle** - After S2 and S3, combine exposed
      ramparts/keeps with excavated halls, entrances and chambers embedded in the
      mountain. Terrain must meet the architecture without filling its rooms or
      leaving floating foundations.
      Acceptance: outside/inside transitions and cutaways are usable; rock
      ceilings, floors and walls remain authoritative for collision, sight and
      falling. This is a site recipe, not just another colour palette.
      Grid-based redesign implemented; visual acceptance pending: a coherent
      painted mountain rises above/behind
      a fortress emerging from its lower face, rather than a second cliff
      platform. Below-zero wards and excavated Stoneheart hall have real
      ceilings, approaches and paid stair access. Preserve the mountain
      heightfield underneath below-zero structures instead of flattening it
      during generation. Use only existing construction/excavation geometry;
      no added mountain/terrace rock solids or new shape types.
      Standard and compact fortifications, real-character travel, cutaways
      and reopening are verified. Compact sites retain the embedded keep,
      four towers and complete curtain; the separate buried hall is reserved
      for larger sites where its approaches fit. Final native visual
      acceptance remains open. General cave generation and S6 room dressing
      are separate unfinished work.

### Campaign locations and richer interiors

- [x] **S5a - Independent location-map model** - Extend the existing connected-map
      foundation to distinguish physically aligned floors/areas from independent
      campaign locations such as a town, wilderness site, dungeon or castle
      interior. Separate physical spaces explicitly; do not simulate separation
      by inventing giant coordinate offsets or letting unrelated maps overlap.
      An overall location is a separate rendered space; its physically connected
      rooms, floors and cellars are internal areas, not separate destinations
      requiring individual player publication.
      Acceptance: locations persist within one campaign, but cannot accidentally
      share sight, attacks, occupancy, support, flight or falling. Normal
      building floors/windows/balconies keep their existing physical alignment.
      Audit follow-up: the former overlapping-floor shaft-support cases in
      [InteriorDungeonAssembly.test.js](./tests/unit/campaigns/InteriorDungeonAssembly.test.js)
      now pass; the 2026-11-29 audit passed that full 246-case suite. The previously
      reported descending-shaft `flight.drop` availability case in
      [ParticipantProjection.test.js](./tests/cloud/ParticipantProjection.test.js)
      was subsequently revalidated by the complete 24-case native projection
      run, including the descending-shaft availability/privacy assertions.
- [ ] **S5b - DM location management and individual creature transfers** - After
      S5a, add a usable workflow to create, name, open and revisit locations,
      then send a selected creature to a chosen destination/arrival area.
      Support a split party in different independent locations. Keep separate
      controls for browsing a location as DM and moving a selected character:
      DM browsing never moves characters or other viewers. Group and party
      transfers are tracked separately above.
      Move the actual character/sprite, then move the controlling player's view
      with that character; do not merely switch access while leaving the actor
      in another location. A player with assigned characters in different
      locations can switch Active character and follow the selected one.
      Acceptance: preserve the same creature IDs, character links, HP, resources
      and inventory; validate arrivals without overlapping creatures or placing
      them inside solids. Save transfers atomically, retain each location's
      terrain/content/camera and protect unfinished actions. Decide explicitly
      how narrative travel interacts with active combat rather than silently
      resetting turns or movement.
      Implemented: create/save separate empty locations and browse their internal
      areas through the **DM menu**, without moving or recreating actors. Explicit
      selected-character transfer controls and combat-travel policy remain.
- [x] **S5c - Character-driven location and area access** - Replace the initial
      per-grid publishing policy with access derived from the player's selected
      assigned character's location. Connected rooms, floors, cellars and other
      areas within that location are accessible through legal traversal without
      the DM separately publishing each area. The DM controls travel between
      independent locations by moving characters, not by sharing an arbitrary
      location browser. Preserve independent player cameras and single-character
      physical line of sight; area access does not reveal unseen creatures.
      Acceptance: entering an unlocked connected area follows the character
      without another permission step; changing the DM's view affects no player;
      selecting another assigned character follows that character's location.
      Implemented: server-authorized areas derive from the active assigned
      creature's location, without per-area publishing. Authoritative map changes
      move that player's view; other location data stays isolated. Core player
      commands are implemented; remaining gameplay acceptance and the separate
      area-access lock policy are tracked below.
- [ ] **Optional first-person player view (later consideration)** - Evaluate
      an eye-level view from the active assigned creature, with intact interior
      architecture and a quick return to the regular tactical view. Preserve
      existing movement, collision, targeting and player visibility rules.
      Defer scope and control decisions; this is not required for castle cutaways.
- [ ] **DM-only location-wide top-down overview** - Show all areas of a chosen
      location in a flat, connected, map-like view, not just a list or the current
      tactical grid. Adapt the layout to the location: same-level Dungeon rooms
      and cave/cavern chambers should read as a connected floor plan with their
      doors and passages visible. Multi-level buildings and underground areas
      show distinct levels and recognizable, appropriately labeled symbols
      linking stairs, ladders, ramps or sloping tunnels to their destination
      levels. Use biome- and structure-appropriate connections, including
      natural ramps or sloping tunnels and stairs where appropriate.
      Include differently sized, rotated or independently generated areas. Treat
      logically linked cavern chambers as one network for this overview even
      when they are stored as separate technical locations; do not include
      unrelated sites. Arrange unaligned areas and levels clearly without
      changing their gameplay coordinates, physical alignment or creature
      positions. Let the DM navigate the overview without moving characters or
      other viewers. Persist any overview layout as needed, keep it and hidden
      areas out of player-authorized data, and verify building, Dungeon and
      cavern examples across levels and save/reopen.
      Progress: the **DM menu** opens a DM-only, refreshable overview with
      connected cavern chambers, Dungeon floor plans, creature markers, distinct
      building levels and labeled stairs/ladder links. Floors are arranged to fit
      the available viewport, with cursor-centered wheel zoom, drag panning and
      Fit recentering; focused unit and browser tests cover these interactions.
      Layout does not change gameplay coordinates or player data. Natural
      multi-depth connections and user visual acceptance remain open.
- [x] **Portraits in the location overview** - Show the same character portrait
      used by the top-down sprite when one is provided, while retaining the
      existing marker for sprites without an image. Verify portrait updates and
      overview navigation across rooms and floors. Portraits stay upright on
      rotated maps; failed image loads are reported and fall back to a dot.
- [ ] **S5d - DM-controlled area access locks** - Let the DM lock/unlock access
      to internal areas independently of physical door/window state. Players
      cannot bypass an access restriction by changing camera, browsed area or
      client requests. The DM can remove the restriction whenever appropriate.
      Keep access restrictions separate from physical locks, sight occlusion and
      deferred fog-of-war/exploration rules.
      Clarify behavior for characters already inside a locked area and for
      physically visible areas before implementing this policy.
- [ ] **S5e - Physical opening locks and open/closed state** - Add independent
      locked/unlocked and open/closed states for doors, gates, hatches and
      applicable windows. Players can operate unlocked openings within reach of
      their active assigned character; the DM can always override. Locks remain
      until the DM unlocks them or adjudicates a successful unlock/pick/force
      attempt. Unlocking alone must not open the passage.
      Make sight material-aware: closed opaque doors block passage and sight;
      closed glass can block passage while remaining see-through; opaque
      shutters/curtains block sight. Opening/closing must update the actual
      traversal and sight queries, not just hide or show a rendered mesh.
      Acceptance: persist states in host saves/JSON backups, synchronize changes,
      revalidate reach/ownership/access on the host, reject conflicting
      interactions, and refresh affected routes and visibility without resetting
      character resources, movement or turns.
      Implemented for connected building doors and current planned hatches: closed/unlocked defaults,
      open/close and DM-only locks, fitted opaque leaves in physical obstruction,
      host-validated five-foot reach and revisions, persistent per-player room
      visits, and hidden closed-room floors/walls/stairs. Native curved surfaces,
      strict room boundaries and single floor-surface ownership remove doorway
      texture/cap artifacts. Gates, material-aware glass/shutters and unlock/pick/force
      adjudication remain pending.
- [ ] **Reusable hidden doors and passages** - Explore hidden entrances usable
      across areas, including a chapel trap door concealed by a sliding altar.
      Consider Perception checks for discovery and Sleight of Hand or other
      interactions for operating mechanisms; leave the rules and DM controls
      open for design. Preserve host-authoritative visibility and persistence.
- [ ] **S6 - Designed castle and dungeon interiors** - After S5, create interiors
      that feel like complete encounter maps: entrance/guard rooms, throne or
      great halls, barracks, kitchens, storage, stairs, corridors, secret routes
      and furnishing/cover. Vary room scale, height and purpose instead of
      presenting an empty rectangular grid.
      Confirmed hybrid model: allow explicitly non-to-scale interiors larger than
      their exterior as independent locations, while ordinary aligned floors
      continue to obey physical traversal. Do not silently stretch a connected
      floor and break its window/balcony/sight relationships.
      Acceptance: entrances and exits return to the correct location, generated
      rooms are reachable and playable, arrival points remain supported, and
      saves/Undo cannot replace current character state with old resources.
  - [ ] **Castle archive / book vault** - Add a dedicated castle room densely
        packed with books and full bookcases, not merely a small office with a
        few shelves. Preserve usable routes through the packed collections.
        This is separate from the city library's working upper archive; prepare
        its source-native layout for approval with the castle interiors.

### Parked UX work and verification gates

- [ ] **S7 - A way to place and manipulate structures** - Provide a clear DM
      palette for placing approved structures and individual scenery by hand.
      Allow selecting, moving, rotating and adjusting a placed structure while
      preserving its doors, connected interiors, furnishings and saved state.
      Revisit structure creation, selection and
      direct manipulation after the generation/map workflows settle; the current
      illustrated builder is a foundation, not the final creation UX. Keep this
      control work separate from completing the structure designs.
- [ ] **S8 - Representative-scene and performance gates** - Apply across S1-S7:
      compare village, dense city, flat/cliff/mountain castle and natural cave
      scenes at their intended sizes. Validate real input/pathfinding latency,
      not only GPU frame rate; retain spatial-query acceleration, batched/cached
      rendering and action-boundary saves. Keep readable generation errors and
      protect linked maps while warning before clearing the active map unless the
      DM has explicitly disabled that warning in this browser. Verify each milestone
      with deterministic tests, visual inspection and save/reopen before marking it
      complete.
      Benchmark representative and large, densely populated maps on DM and
      player clients, including actual lighting and shadows. Record frame times,
      draw calls, triangle counts and load costs on the intended hardware before
      setting budgets. Reuse models and suitable supplied LODs where they
      preserve appearance; investigate expensive frequently repeated pieces
      first, and seek or simplify replacements only when measurements justify
      them. Do not degrade the approved Village baseline or silently substitute
      incompatible doors, openings or materials.
      Castle correction: include the user's actual 50 x 50 canvas, not only
      larger recommended defaults. Compare cliff and mountain views together;
      assert editable heightfield relief and full fortification at smaller
      sizes. Keep S4 visual acceptance open until the user accepts the result.
      This pass: 95 focused unit cases and seven actual-FBX travel/fall cases
      pass. Native 50- and 60-square source renders each retain all 19 recipe
      structures/eight towers, exact terrain save/reopen and working shaders.
      Native local 30-foot range queries measured 13.8-28 ms on their first
      run and 4.4-18.5 ms warmed; this is not a claim about full campaign input
      latency. Existing campaigns were not regenerated and no host restarted.
      A dense 100 x 100 Dead Forest plan produced 1,313 candidate placements
      for seed 42; this is not a rendered-performance measurement or budget.
      One 25 x 25 Crystal Spires view used 35 draw calls and 408,520 triangles
      without the depth pass, versus 39 calls and 611,380 triangles with it.
      This single view is not a performance budget.

---

## Mannequin Movement Polish

Earlier movement polish has regression coverage and actual-FBX browser replays
described in the [archived handoff](./.attic/HANDOFF.md). Newer physical-preview
checkpoints are recorded below. Broader or unreproduced reports remain open.

Movement workstream checkpoint (2026-12-10): resumed after user-coordinated
integration, from fetched merged main `b582d88` (PR #32). The omitted TODO-only
checkpoint is preserved separately; no unrelated dirty checkout or host changed.
Earlier verified
implementation checkpoints are `10263bf` (walking/flight), `4c6a1e6` (movement,
stair/furniture, synchronization and outline fixes) and `bd4dadc` (fractional
owner-side wall-climb continuation). Before merging, those last two checkpoints
passed 44 climb checks and 282 focused tests respectively, plus three Chrome
checks each. The core physical movement work is in the private pilot; the
rollout checks below distinguish isolated outline timing from full-scene
performance.

- [x] **Indoor outline refresh and supported step-edge playback** - Reproduced
      the perimeter staying unchanged until travel ended. Complete contours now
      update during movement, and interpolated risers preview the next supported
      stop with its unfinished cost reserved. Clearance pruning retains exact
      contour precision: 4,000 deterministic old/new clearance cases and three
      frozen contour buffers matched. Planning and playback share legal riser
      foot clearance while retaining real walls, ceilings, scenery and support
      checks. Native browser replays verify the saved indoor/stair poses.
      The isolated native outline check also met its 750 ms freshness limit
      below; embedded-browser and full-session performance acceptance is separate.
- [x] **Exhausted-budget phantom movement and turn/combat lock** - Floating-point
      residue started a microscopic path with a 542-second heading schedule.
      Remaining allowance within the existing 1e-7-foot budget tolerance is
      exhausted without rounding the saved spent-distance ledger. Analytic cubic
      tangents avoid numerical heading amplification. Regression tests and a
      native copy of the captured campaign verify rejected exhausted requests,
      a valid 0.0001-foot move, released movement tickets and actual End Turn and
      End Combat controls. Live deployment preserved saved data and key metadata.
      An outline hidden between turns when no creature has an active turn is
      expected behavior, not an outstanding disappearance bug.
- [x] **Fractional native cellar-ladder holds (bounded slice)** - Shared owner
      and host/player traversal measures the supported approach and remaining
      3D climb without five-foot rounding. See the movement-rule audit below
      for the subsequent ordinary ladder pricing. Partial stops require actual
      rail contact, a live enabled connection reference and body clearance;
      unsupported upper entry/exit
      portions cannot strand the creature. Saved grips remain stationary until
      explicit up/down input, including after reload or a later turn. Existing
      player traversal commands are reused, and grid prices remain unchanged.
      Profile changes cannot abandon a ladder hold. Real-rig, real-host/player,
      encode/reopen and native Chrome cases cover this slice. Other authored/
      generated ladder fixtures and broader geometry/body-size coverage remain
      unchecked below.
- [x] **Cellar descent approach, mounting contact and floor ownership** -
      Reproduced the actual mouse-driven detour and air-walking segment in an
      isolated copy, and captured the stranded creature on the cellar floor
      while still assigned to the surface map. Clear hatch-side approaches no
      longer circle to a fixed entrance. Only supported approach portions walk;
      the unsupported rim/ladder connection uses authored mount/dismount clips,
      the climbing multiplier and ladder-specific hand-to-face alignment.
      Partial descending grips belong to the lower room and retain selection,
      camera focus and manual up/down continuation after another turn. Falling
      through the physical hatch resolves the authored interior floor instead
      of its overlapping exterior excavation proxy. Bidirectional real-rig,
      host/player, support/price and native mouse-replay checks cover these
      failures without changing legacy grid costs or saved grip references.
- [x] **Correct the actual ladder-side approach and dismount route** - The first
      descent correction still allowed transverse routes over the hatch by
      calling them mounting, and authored the exit opposite the rails. New
      regressions reject both mistakes. Authoring now places the exit beyond
      the ladder, while physical planning derives a full-footprint supported
      landing from the actual rails even for saves retaining the old marker.
      Opposite-side approaches walk on floor around the opening before mounting;
      dismounts finish on the same supported ladder side, not across the hatch.
      Real-rig walking samples and native mouse-driven approach/dismount replays
      verify the actual coordinates, not just animation or segment labels.
- [x] **Ladder distance labels and visible ascent landing** - Ladder action
      buttons display nearest-whole-foot distances without changing fractional
      plans, eligibility or spending. Rendered before/after review reproduced
      feet over the hatch during recovery and an upper floor shown only after
      standing. Ascent now changes view at the top of the shaft, continues its
      mounting pose in destination coordinates and plants a supported recovery
      foot instead of retaining the hand-to-ladder warp. Real-rig frame checks
      verify the visible upper step-out and actual toe support; the isolated
      native browser replay exercises the full climb-to-standing sequence.
- [x] **Instant rope transfers with manual movement costs** - Checked the current
      animation files and embedded clips; no rope-climbing animation is available.
      Per user direction, ropes use instant door-like transport instead of a wall
      climbing substitute or partial rope hold. Both measurement profiles show an
      explicit manual-cost confirmation and leave movement calculations to the
      user. Traversal neither deducts movement nor refreshes an existing Free Play
      ledger, while normal approach, landing, occupancy and authorization checks
      remain. Owner UI and real host/player round-trip/reopen checks cover zero
      remaining combat movement and previously charged fractional Free Play costs.
- [x] **Physical rope and ground-base clicking** - Reproduced misses on the rope
      model and ground beneath it; the previous check exercised only the abstract
      access disc. Bind interaction to the actual fixture body and base, plus
      the upper shaft opening. Owner/player targets share exact local fixture
      references without exposing another floor, retain wall/actor occlusion
      and work with exhausted movement. Actual pointer regressions and a native
      keyless-dev browser round trip verify physical rope/base clicks without
      changing manual costs or replenishing the movement ledger.
- [x] **Continuous physical movement** - Replace cell-priced movement with
      fractional physical distance along the approved natural route, including
      bends and 3D travel. Keep the five-foot grid for measurements, authoring and
      indexing, not destinations or movement angles. Retain rule-sized occupied
      spaces, separate physical body clearance, explicit squeezing and D&D costs.
      A distant destination advances only to the furthest affordable safe point.
      Supported stair stops and validated ladder/climb holds continue manually
      across turns; saved poses never automatically replay an unfinished journey.
      Reproduce the reported range-limit bypass in both Free Play and combat;
      loading, missing or stale outlines must never remove movement restrictions.
      Redirects retain one allowance and refund only the untravelled reserved tail.
      Physical walking is the default for new campaigns. Existing campaigns keep
      their saved rules; explicitly switching a legacy board preserves
      positions, edition and character resources. The core has consistent owner/player
      authority, physical holds, posture/media persistence and native presentation.
      Do not deploy unfinished other-session building conversions as part of this
      checkpoint; their separate source/integration tasks remain blocked.
      Development progress: the opt-in walking/flight preview now uses shared physical
      planning, fractional budgets, affordable stop points, physical reachable-area
      perimeters and supplied curve playback in DM/player movement. There is no
      traversal-line overlay. Redirected live movement accepts matching durable
      checkpoints without confusing movement-ledger progress with actor/resource
      changes.
      Combat-turn context changes are now saved before their first live movement
      forecast; pending destinations remain queued rather than publishing against
      the previous turn and conflicting with a later movement checkpoint.
      This fixes the reproduced turn-transition race, not every independent
      unchanged-Free-Play actor-conflict report.
      Door approaches resolve supported doorstep heights, wall approaches
      retain the selected ground pace, and staged fall/catch saves acknowledge
      their durable movement endpoints before continuation. Nearby entrances
      approach required physical steps before crossing. The walking perimeter
      remains drawn while a render worker updates its live origin and remaining
      fractional budget; it hides at zero rather than at movement start.
      Physical walking now shares continuously positioned rule-sized creature
      spaces across local routing, host authority and worker perimeters.
      Medium blockers exclude their own 5 by 5 feet, not an enlarged 10 by 10
      centre-exclusion zone; do not add the moving creature's tactical footprint.
      Contours retain the occupied square's corners instead of drawing across
      blocked space. Dash reservations refresh on the next scene frame so the
      guide does not mistake an approved route for distance already travelled.
      Already-overlapping saved placements can separate incrementally without
      relocation, deeper overlap or moving through another creature.
      Flight now accepts precise destinations, measures fractional 3D routed
      distance and clips to affordable air stops. Its current-altitude reach uses
      a worker-computed circular/obstacle-aware perimeter projected onto support
      below, while legacy campaigns retain grid flight.
      Native straight stair routes now retain affordable intermediate treads with
      sub-five-foot allowances and avoid zero-distance navigation aliases.
      Supported same-map tread clicks use ordinary precise walking. Their saved
      ground stops reopen safely and resume only on a new request.
      Physical stair connections now plan from the current tread, spend measured
      remaining distance and support affordable intermediate stops without the
      legacy return-to-bottom/whole-flight confirmation. Their walking presentation
      precedes the committed upstairs floor change. Base-floor clicks remain
      ordinary movement; native top-tread/landing clicks complete the floor handoff
      without requiring the legacy marker. Descent switches to the lower view at
      its top tread and waits for another destination with the remaining range.
      Native gait playback keeps its clock/weight across treads, and queued stair
      redirects retain the original allowance. Native exterior entry treads expose
      stair anchors, short risers select their tread, and preserved native walking
      surfaces take picking priority over the door behind them.
      Riser picking rejects out-of-board probes.
      Physical stair and level-floor clearance now accepts supported off-centre
      tread-edge poses without treating a legal adjacent riser as a wall;
      real wall, ceiling and scenery blockers remain checked. Chair/bed interactions
      retain their own endpoint and departing-collider allowances without blocking
      other chairs in the same cell. Getting up precedes planning from the standing
      pose; nearby floor clicks do not automatically reseat.
      Existing owner-side wall climbing now uses fractional routed costs and
      validated partial grips in the opt-in profile, with exact ground approaches
      and measured safe-hold redirect costs. Saved grips remain stationary until a
      new request, including after view restore or reload; mantles require their
      complete landing cost. Grid walking and default wall prices are unchanged;
      declared climbing rates are covered by the rules slice below. The separate
      native cellar-ladder slice is checked above; other ladder attachments
      remain deferred. Generic player wall-climbing commands now validate actual
      native walls and safe grips, honor declared Climb/fallback allowances and
      replay approved native motion without charging the host movement twice.
      Core rough-ground costs and the owner-side climbing/fall slice are implemented
      below. The agreed rules slice now also includes native swim/crouch assets,
      explicit modifiers, saved manual squeezing, measured prone clearance,
      authored water/soft-earth media and executable swimming/burrowing.
      Retain the current ladders and
      stairs; additional variants and guide expansion are deferred, not blockers
      for this agreed scope.
- [x] **Movement-rule, body-size and connection audit** - Verify dedicated
      movement speeds, modifiers and conditions across the physical profile.
      Audit body dimensions independently of tactical occupancy, explicit
      squeezing costs/clearance, and each connection's costs and occupied-space
      checks. Keep owner input, player commands and host budgets consistent;
      the checked walking/flight cases are not a completed audit of all modes.
      Include terrain interactions with climbing/swimming, squeezing, dedicated
      speeds and features that ignore difficult terrain. Conditional/partial spell
      terrain and cross-room/floor propagation remain manual in the initial pass.
      Initial audit progress: - Fixed ground approach/mantle landing prices to use shared terrain costs,
      including the mandatory landing's exact affordability. Ground paint does
      not automatically make the wall above it difficult terrain. - Fixed connection, window/wall climb and logical-landing blockers that
      inferred occupied space from body height or a fixed Medium radius.
      They now share physical walking's creature-space table and account for
      the mover's existing body sweep. Regressions cover Large and Tiny
      blockers, exact space edges and a Small flyer's full five-foot space. - Ground/Fly share a spent-distance ledger, Dash grants, condition gates
      and standing costs; active Fly effects use the shared combat snapshot.
      Existing all-active-flight hover protection is intentional project
      policy, not a bug to silently replace during this audit. - Declared-size physical body clearance is now shared with the accepted
      window/climb height and width policy instead of a fixed Medium box.
      Walking curves, precise ground/flight plans, owner playback, host/player
      validation and worker outlines carry the same height/radius.
      Tests exercise Tiny/Small narrow gaps, Large exclusion/acceptance on both
      sides of its two-foot width, exact body-height ceiling limits and map
      edges. Accepted narrow-gap walks and flights finish at their exact goals.
      Size changes refresh flight/worker geometry caches while preserving
      each blocker's own tactical space; a larger mover does not inflate it.
      All 307 affected unit cases and seven browser regressions pass, including
      the real size-query worker and unchanged 750-ms indoor outline gate.
      Formatting, lint, type contracts and layering pass. Existing grid
      defaults, actor locations and manual speed fields remain unchanged. - Declared Climb speed is now executable on existing wall routes with
      automatic normal-climbing fallback. Walk/Climb/Fly and Dash retain one
      spent ledger; ground approaches, later walking and Drop continuations
      cannot borrow a larger climbing allowance. Fractional full/partial
      rate boundaries, saved grips, authored recovery and both editions'
      budget/reopen cases are covered. - The user's ladder policy is ordinary movement: one foot per physical
      foot, no ladder-specific surcharge or presentation-speed reduction,
      including mounts. Use the higher applicable walking/climbing allowance;
      keep rough approaches, standing gates, real rail grips and full supported
      recovery. Exact-funded ground entries and downward mounts stop safely.
      Grid rounding is retained, logical floor ladders lose their extra charge,
      and instant manual-cost ropes remain unchanged. Native owner/player,
      saved/reopened cellar, curved gatehouse and outline regressions verify
      this slice; additional ladder variants remain deferred. - Implemented native swimming/burrowing with exact shared budgets, paid
      entry/depth/travel/exit and saved independent media poses. Swimming uses
      the owned native loop and automatic declared-speed/walking fallback;
      burrowing requires its own speed, stays in marked filled earth, preserves
      authored rock/walls and never carves tunnels. Native and worker swimming
      outlines agree at the unchanged 0.01-foot boundary precision. - Implemented optional explicit speed bonuses/multipliers and magical/
      nonmagical terrain-ignore policies across owner, host and workers.
      Missing special abilities are not invented by a positive bonus.
      Wall and flight prices use actual spell volumes, not painted floor columns. - Implemented manual saved Squeeze with native crouch movement, measured
      prone/crawl clearance and safe standing/release without relocation or
      spending on refusal. Creature size and physical width remain unchanged;
      tactical space reduces one category. 2014 squeezing/combat penalties
      remain separate; 2024 squeezing is non-stacking difficult terrain.
      Shipped host-approved wall climbing uses the existing authored plans, real wall
      validation, declared/fallback budgets, saved grips and approved native
      playback. Exhausted grips retain Drop. All modes retain one spent ledger,
      Dash and no saved-route replay. The user approved a one-time isolated
      import of the native roof, hatches and parapets; it does not upgrade any
      live save. Conditional/partial spell-feature
      automation, additional ladder/stair variants and expanded guides remain
      explicitly manual/deferred, not claims of universal rules automation.
- [ ] **Deferred: additional ladder fixtures and hold coverage** -
      The user is keeping the current ladders for now; broader fixture coverage
      is not a current concern or rollout blocker. Native cellar-ladder grips and existing player traversal are
      implemented above. Extend the migration to other authored/generated
      ladder fixtures, including geometry/orientation and stale-
      attachment coverage. Measure remaining travel from the current height and stop only at a
      validated attachment or supported landing. Save the hold without replaying
      the unfinished route, and continue only on a new request or later turn.
      Existing wall grips require actual wall contact; do not reuse them
      unchanged for freestanding ladders. Complete pose validation,
      animation, map ownership, stale-geometry recovery and authoritative
      player validation/commands for those additional ladder fixtures. Fractional
      wall grips, host-approved wall climbing and the bounded cellar-ladder slice
      are implemented. Rope climbing/holds are intentionally
      excluded while rope use follows the instant, manually charged policy above.
- [x] **Core rough/difficult ground costs and spell ownership** - Explicit DM
      paint/erase persists with Undo/Redo without changing heights or filling
      openings. Physical lines/curves pay only their difficult portions and stop
      at fractional affordable endpoints; grid movement prices entered cells
      without removing legacy wall routes. Crawling and difficult terrain are
      additive, and overlapping sources do not stack the same terrain penalty.
      Reviewed new casts of Grease, Entangle, Ice Storm, Black Tentacles, Blade
      Barrier, Earthquake, Insect Plague, Sleet Storm, Spike Growth and Web supply
      automatic cost coverage on the targeted map. Expiry, concentration,
      ending and Undo preserve unrelated sources and permanent paint.
      Shared host/player/worker costs, Dash, affordable stops, real editor pointer
      gestures, rendered paint, holes/curved faces and save/reopen are covered.
      Old untagged visuals are not inferred into mechanics. This completes the
      initial ground-cost slice, not the movement-rule/feature audit above.
- [ ] **Deferred: wider staircase targeting and tread-guide polish** -
      The user is keeping the current stairs while rough terrain, climbing/falls
      and rules take priority. Native straight-stair selection from current/mid-stair poses and top
      tread/landing handoffs is implemented, including repeated upward/downward
      travel. Finish the broader staircase-shape coverage and presentation.
      While a creature is selected, use thin unfilled outlines on all visible,
      authorized reachable stair treads. Keep whole-tread outlines on partly
      reachable steps, distinguish their partial state and show the selected
      destination's exact affordable endpoint without a traversal line. Verify long
      stairs, switchbacks/spirals, partial stops, manual continuation and safe save/reload.
- [ ] **Final physical-movement rollout and embedded-browser acceptance** -
      Finish the agreed rough-terrain, climbing/fall, rules and compatibility
      work, then run the necessary owner/player privacy, legacy-save, persistence
      and runtime checks. Measure matching embedded-browser frame/input behavior
      separately from standalone Chrome and worker-contour timings. Specific
      contour delays and the microscopic-move freeze are fixed; general
      character-on-map FPS and full-session performance acceptance are not
      established by those fixes. Keep existing campaigns opt-in.
      Deferred ladder/stair variants and guide expansion are not prerequisites
      for acceptance of the current agreed scope.
      Resumed-baseline check (2026-12-10): the existing 750 ms native indoor
      outline limit also fails on merged main `b582d88` (three measurements:
      846-970 ms), versus 757-910 ms on the ladder branch. Both still update
      during the approximately 1.23-second move.
      Follow-up: the exact pre-merge movement parent `bd4dadc` also measured
      845-1,015 ms under the same native replay, versus 815-893 ms on the
      current branch. The lag was therefore not introduced solely by that merge.
      Added failing native-interior regressions for completed-contour gaps of
      0.13 and 0.98 feet, plus initial rendering of unfinished worker fragments.
      Shared crossing refinement now closes those gaps without synthetic joins;
      only complete contours are published/drawn. Exact support-key reuse and
      bounded spatial-candidate caching reduce repeated work without changing
      movement, clearance or precision. The latest three native first updates
      measured 674-733 ms, and the complete four-case browser worker suite also
      passes the unchanged 750 ms gate. All 228 focused geometry/movement tests
      and 4,000 deterministic old/new spatial-index comparisons pass. Actual
      authored guardhouse/gatehouse entrance-room probes also return closed
      contours. This satisfies the isolated timing/completeness checks, not
      full-session FPS/rollout acceptance or the shared preview's separate
      retained-local-work save conflict. No live campaign was replaced or reset.
- [x] **Continuous ledge mantles** - Same-map physical mounting now plays the
      complete grounded authored recovery before standing/walking, with a real
      supported toe anchor shared with accepted ladder landings. Actual-FBX and
      native owner-app checks verify supported recovery and saved arrival.
- [ ] **Reachable guides on elevated cave surfaces** - Show the reachable movement
      outline on accessible upper floors and climbable cave walls while the
      creature is below, respecting movement costs and real physical surfaces.
- [x] **Owner-side automatic same-area climbing** - Grounded physical floor clicks
      approach, climb, mantle/recover and continue without an extra confirmation.
      Safe upward floor clicks from a hold remain direct.
      Short solid/sculpted ledges and exact-budget holds are covered. Cross-area
      transfers remain confirmed; damaging gaps offer the existing re-grab and a
      validated paid Go around alternative. Host-approved wall climbing is
      covered above. Reload never automatically continues an unfinished route.
- [x] **Owner-side walking descents and running falls** - Physical walking
      reverses the ledge recovery/mount and climbs down a real wall. Clicking a
      lower floor while holding a wall/window offers Climb down or Drop,
      including with no climbing movement remaining. Labels show whole feet:
      climbing's displayed movement price and Drop's actual fall height, not its
      zero movement charge. Plans, eligibility, movement ledgers and fall damage
      retain exact distances; unavailable landings are not labeled as zero-foot falls.
      A mid-descent Drop releases
      at the next validated grip, charging only the climb already completed;
      the fall keeps its normal landing/damage rules and does not spend movement.
      Any walking after landing uses the normal remaining movement budget.
      Pointer regressions cover affordable/exhausted choices, real animated
      queued release and browser selection without unintended automatic descent.
      Running uses
      a clear edge/landing column, finishes impact/prone presentation, then rolls
      and atomically applies damage. Supported reaction choices remain before
      descent; ordinary damage dice do not pause the actor in the air. Retry and
      explicit queued post-fall destinations preserve the same movement budget.
- [ ] **Walk-off-ledge movement error** - **Needs reproduction.** Verify the reported first
      descent error, including the live-actor conflict and unreachable-route
      warning, without losing the creature's saved placement.
      Typed walking-route handoff and a fresh native owner roof ascent/descent/
      running-fall sequence now pass with acknowledged host saves and no errors.
      Retain this specific historical live-actor warning until its original
      saved-scene/seed replay is identified; do not infer that every old warning
      is resolved from the new fixture alone.
- [x] **Prone crawl playback and post-fall model clearance** - Surface clicks
      play the existing crawl animation, with prone idle after stopping.
      Bounded render-only fitting keeps the lying skin clear of buildings and
      supported without changing game/saved position, map, facing, fall distance
      or movement costs. Corrections relax during crawling, refresh after scenery
      changes and clear on standing. Real mannequin/elf physical/grid cases and
      native fall/curved-wall pointer tests cover animated movement, wall/corner/
      scenery fits, standing cleanup and save/reopen.
- [ ] **Deferred: prone speed and posture exceptions** - Finish the
      available-speed/exception rules and explicit posture/squeezing authoring.
      Shared ground pricing already charges the crawling extra foot and adds,
      rather than multiplies, ordinary difficult terrain. Dedicated-speed and
      special-feature interactions remain open; render-only fitting does not
      replace navigation body-size rules. The user requested these rules for later.
- [x] **Falling integration baseline follow-up** - Reconciled four older cases in
      [FallingRulesMotion.test.js](./tests/integration/scene/token-adapter/movement/FallingRulesMotion.test.js)
      against the established landing-time rules. Stronger contracts verify that
      dice/HP resolve after full landing presentation and that Slow Fall's
      conservative preview can use a softened normal clip before final damage.
      Fixed the genuine already-prone X/Z drift: idle pose root offsets no longer
      move the approved landing. Real mannequin/elf falls on perpendicular routes
      preserve exact placement, Prone and movement/standing costs.
      All 19 falling cases and 48 surface-motion cases pass without skips.
- [ ] **Deferred: climb confirmation distance** - Check the feet shown in
      remaining traversal confirmations against the actual charged distance;
      the reported climb-up value appeared too high. The user requested this
      investigation for later.

**Remaining investigation handoff**: the specific combat-turn durability race,
indoor outline delay and legal-riser playback rejection are resolved above.
Do not use that evidence or shared error wording to close the separate
walk-off-ledge or general performance items.
Shipped physical traversal handles same-map wall routes, supported mantle
recovery, Walk versus Run descents and landing-time dice, with native
pointer-click and host-save validation. Elevated climbing guides remain
separate. Cross-area and damaging-gap exceptions remain above.
The earlier preview console showed `Refresh the live actor before continuing movement`
and `No supported approach and clear wall route is reachable with this
movement`. Reproduce the remaining walk-off/transition case directly rather
than treating the earlier handoff as a new verified failure of the current fixes.
Relevant regressions are in
[SurfaceMotion.test.js](./tests/unit/scene/token-adapter/movement/SurfaceMotion.test.js),
[FallingController.test.js](./tests/unit/ui/FallingController.test.js),
[CampaignOpeningClimb.test.js](./tests/integration/ui/CampaignOpeningClimb.test.js),
and the Hearthfold cave cases in
[local-host-smoke.spec.js](./tests/browser/local-host-smoke.spec.js).

- [x] **Climb, crouch-to-stand, and fall alignment** — Correct root-space scale/rotation, continuous wall and mantle motion, authored recovery poses, foot grounding, and contact-timed landings for click and keyboard control.
- [x] **High-wall animation cycle continuity** - Keep the wall action running
      across height segments and retain fractional frame time; verify actual
      skinned-joint motion and action weight at fixed and uneven frame rates.
- [x] **Natural falling speed** - Use world-scaled gravitational acceleration
      instead of level-based slow constant descent, retain contact-timed normal-speed
      recovery, and verify actual airtime for ledge drops and wall releases.
- [x] **Orientation deferral during traversal** — Preserve facing throughout committed climbs and falls, retain requested post-climb turns, and evaluate navigated falls using the actual world-space goal direction.
- [x] **Edge tile destination overshoot** — Arrival obeys the movement budget and reaches the exact destination without consuming the tolerance as a final snap. Verified a running arrival beside a cliff without falling off.
- [x] **Sprint-to-climb on closely spaced elevations** — Verified two eight-level rises with a single intermediate tile, including sprinting approach and continued navigation.
- [x] **Multiple in-line falls animation** — Verified two consecutive ten-level drops. Unsafe rolls use a braced landing; the next fall begins normally and releases its world lock before movement resumes.
- [ ] **Broader fall edge cases** — Continue stress-testing irregular/diagonal terrain and retargeting during animated transitions. World-space edge tracing replaces the old stored-grid/same-elevation guard, but the validated cliff fixtures are not exhaustive coverage.
      Progress: actual-rig tests now cover 13.5-foot falls in all four diagonal
      directions, including routes that encounter an earlier damaging drop,
      a 6-foot fall redirected twice, and a redirected damaging fall. They
      verify supported landings, damage, prone movement costs, the committed
      fall trajectory and the latest queued destination.
- [x] **Walk animation not playing for short paths** — Reproduced a one-square
      move sliding while its walk clip was still loading. Local click movement
      now waits for locomotion, keeps the latest pending destination, and
      revalidates the creature and map before starting. Load errors are reported.
      An isolated browser test delays the real FBX and verifies both movement and
      the visible rig's leg animation after loading.
- [ ] **Walk over one-level terrain steps on campaign maps** - Verify 1.2-foot steps
      in both directions and check saved support after reopening.

---

## Map View and Menus

- [x] **Simplify the creature radial menu** - Character Sheet, Emotes and
      Statuses replace redundant actions. Condition changes respect control
      and turn restrictions; removing Prone still uses Stand Up.
- [x] **Live performance tracker and default-off Settings toggle** - Restore the
      top-right readout's connection to live renderer metrics. Show recent FPS,
      average/peak frame intervals, retained slow-frame/worst-stall counters,
      CPU render/update costs, draw/triangle/resource counts and existing
      terrain-rebuild/scenery-sync timings. Exclude hidden-tab pauses.
      **Settings > Show Performance Monitor** changes visibility immediately;
      hidden by default, with explicit choices remembered in this browser rather
      than campaign data. Measurements continue while hidden.
      Complete 2026-12-04: 13 focused unit tests, two Chrome regressions, scoped
      JS/CSS lint and pre-commit layering/format checks pass. Tracker-only commit
      `e75f31f` is shipped in the private pilot. The monitor measures performance;
      it does not close building optimization or frame-time acceptance.
- [ ] **Furniture animation cold-start and transition profiling** - **Not started.**
      Profile first-use clip loading/retargeting and pose-curve preparation
      separately from warm chair/bed/bunk entry and exit. Record before/after
      frame-time spikes and CPU update/render costs in matching furnished scenes;
      distinguish preview/browser throttling from application work. Optimize
      confirmed bottlenecks while preserving alignment, berth occupancy, movement
      costs, saved poses and shared movement. Resting contact is already cached;
      cold-start and transition-time performance remain unverified.
- [x] **Collapsible character sections and creation dialog** - Player Characters,
      NPCs and their disposition groups fold without losing state on live roster
      refresh/filtering. Create Character launches the existing DM-only fields
      in an in-app dialog instead of inline controls. Placed cards offer Remove
      from map while retaining the saved record; Placement Mode is retired.
      The shipped roster fix (`1d791f2`) saves the current sprite appearance
      before removal when the record lacks one, so the character can be placed
      again with the same appearance.
      Biome Families uses the blade scrollbar rather than a nested scroll area.
- [ ] **Show every available Creature type in Create Character** -
      **Verified locally; integration pending.** The creation-only picker
      searches names and categories and keeps Mannequin as the default. With
      both packs configured it offers 91 appearances in five groups. Local and
      cloud-emulator creation, placement and reopening were verified.
- [ ] **Right-click Remove from map** - Add the character-card removal action
      to the creature context menu, with the same permissions and saved-record
      preservation. Card removal is available; context-menu removal is follow-up.
- [x] **Retire the main-menu Dice Log** - Removed its tab, panel, renderer,
      listeners and global-log writes. Characters is the initial tab in the
      four-tab menu. Per-character histories, roll breakdowns and standalone
      Roll Dice controls remain. The obsolete global shared-roll archive was
      subsequently retired during the purpose-driven cleanup.
- [x] **User-selectable layout theme and color implementation** -
      Rebuilt from the supplied visual references: Monochrome, CRT Terminal,
      Aero, Windows 10, Windows 11, Pastel Desktop and Retro Desktop, plus
      Botanical Journal and Art Deco. Removed the superseded style renderer.
      **Preset** applies a complete appearance; **Light/Dark/Follow system**
      remains independent. A global 0-100% **Opacity** slider sits directly below
      those controls, previews on input and persists on the account. It works
      with every preset and Custom while keeping text and controls solid.
      Manual opacity survives preset/material/mode changes; Default restores
      the material's preset value. Zero clears backing and inset tints, and
      100% restores the original opaque viewport. Solid is the unblurred material.
      Colorful presets use multiple hues with paired text
      colors rather than deriving every surface from one accent. Monochrome
      and Terminal intentionally follow their monochromatic references.
      A separate **Custom** disclosure provides independent style/color sources
      and typography, button shape, borders, section layout, title-bar and
      transparency controls. Twelve explicit color roles per mode include
      separate border and paired accent/title/secondary/tertiary text colors.
      Pickers preview live, without custom contrast substitutions. Preset
      selection disables Custom without discarding it; Start from preset is
      the explicit reset/copy action. No descriptive prose in the submenu.
      Current preferences use appearance schema 3; obsolete version-one/two
      migration was retired during test cleanup. Cloud choices remain
      UID-scoped; local choices remain host/invitation-scoped across browsers
      and restarts. Save/Revert/Reload and conflict handling are unchanged.
      Popouts mirror all live feature attributes and color variables.
      Actual geometry/material checks cover all nine presets, short/tall
      sidebar fit, composable overrides and unchanged map/camera state.
      Fixed hidden translucency: opaque nested fills no longer cover the glass,
      material tints expose the backdrop, and the renderer draws behind the
      sidebar while retaining its logical viewport and screen-to-world mapping.
      Perspective/top-down projection, ground picking, tile/elevation calibration
      and opaque-mode restoration are checked. Actual pixel changes are measured
      through sidebar and sheet content for preset and Custom Glass/Acrylic/Mica,
      with a fully opaque negative control.
      Rendered readability covers all 18 preset/mode combinations across six
      sheet views, expanded compendium content, settings and navigation,
      including black/white backdrop, alpha and gradient extremes. Native option rows
      have separate normal/selected/disabled and opened-popup checks.
      Account/UI and real host/cloud tests cover mixed custom features,
      unrestricted colors and persistence. The complete 21-case Chrome menu
      suite passes, including live styling, painted transparency, readable
      content and cross-browser account persistence.
- [ ] **Final theme/default visual acceptance** - Confirm the final presentation
      and new-account default for the implemented nine presets and Custom.
      Monochrome remains provisional for new accounts only; this design choice
      does not mean the appearance implementation is unfinished.
- [x] **Compact compendium and two-stage copy warnings** - Show
      each selected destination name once. Keep class-table columns out of
      standalone feature search and retain readable progression under classes,
      including existing pinned catalogs. Replace compendium Details buttons
      with expandable name plates, preserving adding, equipping and dragging.
      Always offer Copy/Move/Cancel first; Place copy opens a separate warning
      with its per-character opt-out. Remove copy-warning checkboxes from
      character controls.
      Verified: focused Jest cases and five Chrome workflows cover legacy
      class-reference cleanup, expandable entries, equipment application, target
      labels, independent copies and two-stage warning cancellation/suppression.
- [x] **Independent numbered NPC copies** - Duplicate placements
      must never share one character record. DM-only NPC copies retain current
      HP, resources, conditions, equipment and layouts in separate saved sheets.
      Number the original and copies from 1, preserve numbering across reopening,
      and commit copies, names and placement atomically. Offer Place copy,
      Move existing and Cancel; allow per-character warning suppression in this
      browser. PCs remain unique and only the DM may move them by roster drag.
      Verified: independent copied resources/HP, name counters, storage rollback,
      unique scene links, popup cancellation and preferences, and repeated
      real-model placement after reopening. The copy-warning opt-out is now in
      the second confirmation only; copied records are not automatically assigned.
- [x] **Switch to DM view** - Add a simple DM-only control to clear
      character/NPC focus and selection, leaving the current map and camera
      unchanged so the DM can pan, rotate and zoom freely. Preserve creatures,
      character data, combat state and other participants' views; do not change
      authentication roles. Reuse existing focus-clearing and save/error guards.
      Implemented: **DM menu > DM view** clears focus and selection on
      standalone and connected maps without recentering or closing character
      sheets. The menu remains clickable above an open sheet.
      Verified: 53 focused Jest cases and five Chrome workflows cover detachment,
      camera/creature preservation, save rollback, free panning and an unchanged
      established player viewpoint. The saved menu-review NPC was released
      without changing its camera, four actors or character records.
- [x] **Center selected creature** - Replace the focus-based
      camera control with centering on the current selected sprite. Support
      standalone and connected maps, preserve zoom/angle and creature state,
      refresh availability on selection changes, and disable it without a
      selected creature. Keep the control DM-only and report save failures.
      Verified: 57 focused Jest cases and six Chrome workflows cover selection
      changes, standalone/connected centering and existing DM/player behavior.
      The refreshed review centers the map-selected NPC while preserving zoom,
      camera angles, selection, all four actors and character records.
- [x] **Compact character cards and cohesive menu controls** -
      Show only names on collapsed character cards; selecting a card reveals
      sheet, focus, assignment and other existing controls. Keep DM/player
      permissions, dragging and refresh state intact. Remove every remaining
      terrain placeables control and its unused UI code, not saved scenery or
      generation/rendering. Standardize menu buttons, text entries and framing.
      Verified: name-only DM/player cards stay draggable, expand by mouse or
      keyboard, and preserve open controls across refreshes. Shared control
      typography, padding and borders pass rendered browser checks across
      panels and character-sheet dialogs. Saved terrain remains unchanged.
- [x] **Clean up and normalize menus** - Put
      existing campaign character cards first and DM-only creation below them.
      Remove the obsolete Trees and Build menus, retaining Show underground in
      **Map creation > Terrain Tools > View**. Centralize Add map and biome generation,
      move Grid Configuration and Terrain Tools below biome families, and retire
      the separate Terrain tab. Remove passage lists,
      inline asset density, scenery-model choices and biome-family images.
      Keep only Automatic and Manual room layouts; buildings use the new native
      Hearthfold layouts when ready, while caves and Dungeons retain automatic
      room planning. Trim instructional prose, not errors, essential warnings,
      rules/statblocks or license notices. Preserve shared runtime code and the
      other session's building work.
      Verified: 199 focused Jest cases, five real-host placement/privacy cases,
      and two isolated Chrome workflows cover DM and assigned-player cards,
      placement, transfer, menu cleanup and reopening. Contract type checks and
      layering pass. Native automatic building generation remains unavailable
      under the separate Hearthfold rollout.
- [x] **Delete campaigns from the campaign menu** - Owners can confirm moving a
      cloud campaign to Trash and restore it for 30 days with its saves, backups,
      and assignments intact. Live games end on deletion; joined players lose
      access until restoration. Expired campaigns are retired through bounded
      cloud maintenance without affecting other campaigns. Shipped with
      `492c7ff` in the private pilot.
- [x] **Move campaign/session controls into Settings** - Put the campaign name
      and ruleset, save status/retry, Campaigns, Players & sharing, Sign out and
      JSON backups under Settings instead of the floating center menu.
- [x] **Keep only DM map controls over the map** - Leave a compact **DM menu**
      tab for the DM; do not expose it to players.
- [x] **Collapsible dice panel and sidebar** - Collapse either menu independently
      to a small reopening tab. Remember the choices in this browser, preserve
      the current tab/dice history, and let the map fill the window when the
      sidebar is hidden. Verify keyboard controls and narrow-screen layouts.

---

## Dice Rolling

- [x] **Fix the hosted physical-drop dice failure** - Falling damage uses the
      player's selected physical d6s; its presentation stays scoped to the
      landing map. If the physical roll fails, no move or Slow Fall is spent.
      The player sees the approved roll after movement, and the complete player
      gameplay suite covers landing, distance, identity and resources.
- [x] **Natural large d20 rolls** - Replace the scripted extended travel, three-axis
      spin, and late face snap with rigid-body physics. Use every actual resting
      face without substituting a digital result.
- [x] **Bound and retry physical dice on the visible grid** - The local die
      collides on the visible portion of the map; the shared replay fits each
      authorized viewer's grid without changing the result. Automatically
      relaunch only the stuck die, up to two times. Shipped with `b3ac7e7`.

Grouped damage and popout result routing are tracked with the
[spell and combat follow-ups](#character-sheets).

---

## Character Sheets

- [x] **Integrate completed NPC, sheet and dice changes** - `1573296` landed
      through [PR #30](https://github.com/sandeand001/TavernTable/pull/30)
      (`4295a43`), preserving menu/preset changes, global Dice Log retirement,
      approved Core prose cleanup and dependency fixes. The local bundle
      verified 615 cases in 35 suites and all 11 character-menu and
      multiplayer-dice Chrome workflows, plus JS/CSS lint, formatting,
      contract types and layering. Follow-up validation covered all 326
      automatic Jest suites and the full 21-case Chrome menu file.
- [x] **Core protection checkbox alignment** - **Complete.**
      Stack Can hover, Feather Fall active and Immune to Prone in one aligned
      column. Preserve automatic read-only hover and existing checkbox behavior.
      Reused existing sheet-check-row markup without CSS or behavior changes.
      Verified 35 UI cases and the native Chrome checkbox edge/center/row geometry
      regression; lint and contract types pass. Included in the combined
      integration; the current Chrome layout contract verifies checkbox
      left edges, label centers and stacked rows.
- [x] **Core movement speeds** - **Complete.**
      Make walking, flying, swimming, climbing and burrowing speeds editable
      together in Core > Movement, including zero-valued fields. Show only
      positive speeds in the main overview. Preserve current NPC source speeds,
      explicit zero overrides, replacements, copies and current backups.
      Swim/climb/burrow remain reference rates; new traversal behavior is separate.
      Verified: 108 focused domain/UI cases and two Chrome workflows pass,
      including campaign reopening and replacement. Lint, contract types,
      layering and formatting pass. The backed-up review campaign is preserved
      on the updated server, with all five Core fields verified in live Chrome.
- [x] **Character-sheet fixed upper controls** - **Complete.**
      Restore the overview, health/recovery, condition, movement/roll controls
      and turn tracking to the compact non-collapsible layout. Keep Pace, Style
      and Roll together horizontally. Only lower content sections remain
      collapsible; existing upper collapsed preferences must not hide controls.
      Preserve lower disclosure state, combat budgets, recovery and dice settings.
      Validated with 174 UI tests and two Chrome workflows, including horizontal
      movement controls, retained lower collapse preferences and recovery/turn
      behavior. The existing review session serves the updated controls.
- [x] **Character-sheet action grouping refinement** - **Complete.**
      Stack general sections and Action subcategory headings vertically. Allow
      choice cards within each section/subcategory to use responsive columns,
      returning to one column when narrow. Show reactions in one
      Reactions list and bonus choices in one Bonus actions list, without nested
      attack/spell/other categories. Omit the generic Use a reaction choice.
      Keep saving throw, skill and ability check panels side by side, with a
      single-column list inside each. Preserve fixed upper controls, costs,
      collapse state, Favorites and ordering.
      Verified: 14 layout cases and two measured Chrome workflows pass, covering
      stacked sections/category headings, columns within attack/spell/reaction
      lists, narrow single-column wrapping and unchanged check panels.
      JS/CSS lint passes. The existing review session serves the updated layout.
- [x] **Character-sheet disclosures, checks and dice preferences** -
      **Complete.** Group Legendary Resistance with legendary options while
      preserving its independent daily uses and costs. Omit physical/digital
      provenance from roll tooltips without removing the actual roll details.
      Place saving throws, skills and ability checks in three responsive columns,
      with one check/stat per row, and keep lower sheet content collapsible.
      Upper controls are restored by the fixed-controls refinement above.
      Add an individual 3D-dice preference controlling that participant's own
      rolls, not which other participants' dice they can see. Digital results
      replace 3D rolling when disabled. DM override has three modes: Player
      choice, force 3D on for everyone, or force 3D off for everyone. Preserve
      individual choices, trusted roll authority and in-flight roll results.
      Implemented and verified: 181 sheet/UI cases, 280 focused dice/protocol
      cases, four real cloud-emulator cases and all ten combined Chrome
      workflows pass. Browser checks cover responsive single-column check
      lists, restored disclosures, independent history scrolling, two-player/DM
      visibility, both force modes, preserved preferences and actual trajectories.
      Lint/format, contract types and layering pass. Included in the combined
      NPC/sheet/dice integration; not an outstanding private-branch handoff.
- [x] **Character-sheet compact content and play workflow** - **Complete.**
      Remove nonessential explanatory prose throughout the sheet, retaining
      necessary rules, user notes, errors and warnings. Replace each completed
      history follow-up button with its roll result; keep unrolled/pending/failed
      rolls distinguishable without losing history or changing costs.
      Stack Action subcategories vertically, keep Favorites in
      its own row, and show legendary actions/recharge checks above Actions.
      Exclude attack/legendary options from Non-combat and printed NPC natural
      attacks from Equipment. Use a dropdown for walking style.
      As explicitly confirmed, any currently active flying speed grants hover
      protection, including temporary Fly only during its active duration;
      owning or knowing the spell does not grant flight or protection.
      Verify shared turn movement using each mode's speed minus all distance
      spent: walk 40 then fly 40 is allowed; fly 40 then walk 40 and fly 80 then
      walk 40 are not.
      Verified by focused regressions, broader flight/falling/authority and
      persistence suites, 126 final directly affected cases and all nine Chrome
      character-menu workflows. Current stacked-layout refinement is tracked above; prior checks
      measured adjacent categories,
      full-row Favorites and completed roll results after reopening. Lint,
      formatting, contract types and layering pass. An isolated review campaign
      is ready with a dragon, a mage and a PC target. The finished work,
      including the final stacked layout, is included in the combined integration.
- [ ] **Swimming and burrowing visibility acceptance** - The native traversal
      above ships exact entry, depth, travel and exit costs with saved poses and
      [host command tests](./tests/unit/campaigns/ServerGameplayMedium.test.js).
      Verify burrower visibility for the assigned owner and an unassigned peer,
      swimmer visibility through water and obstructions, and projection across
      map changes, reopen and reconnect. Enforce visibility at the host, not
      only by hiding client meshes; preserve movement budgets and permissions.
- [x] **In-app character sheet window** - One movable/resizable non-modal
      window with per-creature tabs, two-way map/tab selection sync, retained
      layout on close, movable minimized title bar, and tab cleanup on token removal.
- [x] **Sheet-tab camera focus** - Center on the selected creature's current
      world position without zoom/orbit changes, including elevated creatures.
- [x] **Distinct duplicate creature names** - Number copies when duplicates are
      placed, update existing menu/sheet labels, and do not reuse deleted numbers
      during the current session.
- [x] **Movement settings and reachable tiles** - Per-creature distance allowance,
      live Walk/Run and Default/Drunk controls, cost-based perimeter outlines, click-only
      constrained routes, significant-climb costs, and no retargeting while moving.
- [x] **Partial wall climbing** - Double-cost vertical climbs, held mid-wall poses,
      smooth near-five-foot destinations, vertical wall outlines and fresh-action
      resumption. Walk climbs down; Run drops freely to lower ground. Live mode
      changes respect the original allowance, including partial wall stops.
- [x] **Authored downward climbing** - Import Mixamo's Climbing Down Wall FBX
      and play its downward cycle forward for controlled descents, retaining
      smooth loops, held poses, resumption, double cost and separate Run drops.
- [x] **Wall-aligned selection rings** - Keep hanging-creature markers flat
      against their wall face and centered behind the rendered body; follow
      pose/height changes and restore ground markers after dismounting.
- [x] **Stable ledge hangs** - Keep affordable upper-wall areas selectable and
      finish in a two-hand edge grip rather than a paused crouch. Preserve safe
      movement-budget cutoffs, smooth resumption, and separate platform goals.
- [x] **Board-boundary input** - Ignore empty off-board clicks instead of clamping
      them to an edge destination. Preserve selection, valid edge/body/wall hits,
      and bounded fallback behavior without reviving 3D misses through 2D input.
- [x] **First-pass character contents and local persistence** - Editable campaign-owned
      identity, abilities, HP, proficiencies, notes, saved-character library and
      validated JSON backups, independent of ephemeral scene tokens.
- [x] **Open SRD compendium and supported automation** - Local searchable
      item/spell data, drag/drop and Add alternatives, inventory/equip/attune,
      derived checks/AC/attacks, prepared casting, slot/concentration/rest tracking
      and shared dice rolls. Reference-only effects are labeled explicitly.
- [x] **Populate NPC combat from compendium statblocks** - **Complete.**
      Verified Adult Black Dragon applied to an existing Neutral Trader through
      the actual compendium UI. Printed attacks/damage, action categories,
      Multiattack sequences, legendary/use/recharge pools and supported spells
      populate without invented equipment or a player class.
      NPC combat choices remain visible in free play and when unavailable;
      denied uses are disabled with targeting/availability explanations instead
      of hiding the imported attack. Multiattack spends one action and records
      its declared attack/damage sequence, not extra full actions.
      Passive traits such as Amphibious appear in Non-combat, including during
      combat. Movement summaries show only positive walking, flying, swimming,
      climbing and burrowing speeds. Zero-speed walking/flight controls remain
      under explicit Movement overrides. Swim/climb/burrow rates are references
      for manual terrain adjudication, not new traversal modes.
      Existing explicit recharge checks, day/rest/legendary recovery, DM-only
      resource maximums, caster level and spell restrictions are preserved.
      Imports and usage writes remain atomic; copies/backups/reopening retain
      independent usage. Replacements retire only statblock-granted spells and
      preserve manual equipment, abilities and spells. Reapply older blocks once
      to populate their spellbook; reading derived capabilities never saves data.
      Verified: 205 affected Jest cases in seven suites and all nine real-Chrome
      character-menu workflows pass, including unavailable/valid targets,
      replacement, resource limits and reopening. Targeted lint/format, contract
      types and layering pass. The corrected NPC work is integrated in the
      combined PR #30 candidate; the complete current Chrome menu suite also
      verifies Multiattack, spell slots, resource replacement and reopening.
- [x] **Minimal campaign system and immutable edition** - Startup Create/Open
      picker, campaign-owned characters, explicit 2014/2024 rule implementations,
      source settings and acknowledged board saves before returning to the picker.
- [x] **Versioned local resource databases** - Separate edition IndexedDB catalogs,
      reviewed and hashed SRD/Open5e/5e-bits bundles, compatible opt-in sources,
      attribution/licenses, and preserved owned content when sources are disabled.
- [x] **Acknowledged persistent writes and scoped backups** - Atomic queued character
      commits with revision conflict checks before UI/economy success; same-edition
      character copies and scene-inclusive campaign backups excluding catalog databases.
- [x] **2024 equivalents for existing automation** - Casting/Action Surge rules,
      save-based Grapple/Shove, Monk Focus/dice/bonus options, Paladin features,
      level-1 casting and revised rest/resource recovery. New conditional effects
      remain manual rather than inheriting 2014 mechanics.
- [x] **Independent sidebar compendium** - Browse without opening a sheet; default
      Add to the selected creature or choose a saved character. Preserve drag/drop,
      show destination confirmations and route sheet Details to the same sidebar.
- [x] **Equipment mechanics in Details** - Show armor/shield AC, Dexterity handling,
      minimum Strength and Stealth disadvantage alongside price/weight.
- [x] **Unified visible movement controls** - One saved-character speed drives
      linked-token range; edit it on Core and show remaining movement as a Combat
      progress bar. Walk/Run buttons and Default/Drunk style remain shared.
      No duplicate allowance controls or changes to traversal rules.
- [x] **Compact health bar** - Current/max bar, separate temporary HP, Damage/Heal
      and direct-edit controls; temp absorption, healing caps, validation and
      persistence, without automatic target damage application.
- [x] **Prominent rest and Hit Dice controls** - Short/Long Rest beside health,
      optional one-die-at-a-time healing with Constitution, persistent remaining
      dice, 2014 partial long-rest recovery and shared dice/log integration.
- [x] **Rest-aware common class resources** - Manual usage counters with correct
      short/long/daily recovery, Pact Magic and optional Wizard Arcane Recovery;
      preserve usage in edition-scoped version-5 character and campaign backups.
- [x] **Campaign world autosave** - Restore terrain, explicit flora placements,
      stable creature IDs/names/character links, facing, camera and safe ground,
      wall or ledge checkpoints. Resume committed turn budgets and sheet/shared
      rolls without replaying unfinished work; report save failures/conflicts.
- [x] **Shared editable creature names** - Edit the standalone sheet title on
      every page; Enter/blur saves and Escape cancels. Only the title and tab show
      the name during normal play. Linked labels and persistence stay synchronized.
- [x] **Sheet settings disclosure** - A gear holds saved-character management,
      new/import/export/delete and Compendium controls outside the normal play view;
      operation failures remain visible when the settings panel is closed.
- [x] **Grouped character information and compact initiative** - One plain-text-style
      identity card across every sheet page; class is read-only, other values remain
      editable, and initiative is a smaller neighboring roll widget.
- [ ] **Character builder / charactermancer** - Determine class during guided
      character creation/progression and replace the temporary manual class dropdown
      currently in Core. Do not treat the overview card as class selection.
- [x] **Space-grab map panning** - Hold Space and left-drag in either camera view
      without moving/facing creatures or painting terrain; preserve text input,
      outside-canvas release, focus-loss cleanup and autosaved camera position.
- [x] **Unreflected facing drags** - Align snapped pointer direction with rendered
      humanoid forward and the existing movement convention in both camera views;
      use one shared conversion for navigation, short climbs/descents, vaults/hops,
      wall holds and cover. Test the loaded rigs in every cardinal direction,
      including turns into climbs, rather than only stored angles or east-facing poses.
- [ ] **Guided progression and broader 5e rules** - Level-up choices, class/subclass
      features, multiclassing, additional conditional item/spell mechanics and
      resource models beyond the first-pass supported calculations.
- [x] **Combat / Non-combat play views** - Keep Core editing; add streamlined
      checks/saves, compact play identity and relevant play options. Open
      assigned-player Combat sheets now refresh turn status and available
      actions when the host advances turns (`8025d4a`).
- [x] **Customizable play layouts and Favorites** - Separate saved layouts per
      character/page; drag sections/cards or use keyboard ordering, move favorites
      without duplicates, auto-save and confirmed page reset. Preserve turn rules,
      spent-option hiding, backup compatibility and ordinary checks/saves.
- [x] **Visible character history rail** - Fixed right-hand, independently
      scrolling uses/rolls with All / This turn filters, complete session history,
      older follow-ups, checks/saves/rest dice and safe async attribution.
- [x] **Manual-turn action economy** - Start/End Turn, enforced shared movement
      tied to the grid, manual/DM adjustment, actions/bonus/reactions/free options,
      Extra Attack continuation, disappearing spent options and recent-action rolls.
- [x] **Ability/action cost integration** - Use the existing common rest-aware
      counters for actual costs; add persistent custom entries, turn/rest/day
      resets, linked class pools and attack-count overrides without duplication.
- [x] **Applicable target choices** - Show only legal creature
      targets for the selected attack/spell mode, grouped as Hostile, Friendly
      and Neutral. Reuse shared range/eligibility rules, retain legal long-range
      and beneficial self targets, and remove invalid selections with an explanation.
      Verified 84 targeting/rule checks and the six-creature melee scenario in
      Chrome; lint, styles, layering and type contracts pass.
- [ ] **Spell targeting, per-dart damage and popouts** - **Verified locally and
      accepted; integration pending** (`af14475`). Magic Missile animates its
      darts and gives each 2024 dart a target-labeled `1d4+1` button. Fireball
      keeps the clicked origin, clears shallow terrain lips without bypassing
      solid cover, and throws all eight d6s together. Targeting and damage
      popouts fit their contents; damage dice still appear on the board without
      overwriting the **Roll Dice** result. Verify DM and assigned-player
      playback on integration; retain existing history and manual HP changes.
- [ ] **Broader conditional combat features** - Active Rage/conditions, subclass
      features, two-weapon fighting, rituals and conditional spell/ability effects.
- [ ] **Targeting and automatic effect application** - Later stage; keep hit/save
      confirmation and damage/healing/effects manual during the initial combat pass.
- [ ] **Continuous-distance rules after the movement migration** - Reuse the
      physical measurement foundation without treating every range as a routed
      creature journey.
  - [ ] Migrate melee/Touch, normal/long and thrown attacks, spell ranges and
        elevation; explicitly review centre versus occupied-space edge semantics.
  - [ ] Review spheres/circles, cones, lines, cubes/cylinders/walls and aura
        inclusion without cell-boundary assumptions; preserve manual resolution.
  - [ ] Apply reviewed physical range/obstruction rules to movable spell effects
        while preserving action costs, duration, concentration, history and Undo.
  - [ ] Audit teleportation and forced-movement destination rules without charging
        ordinary voluntary walking costs or ignoring profile-specific exceptions.
  - [ ] Audit reach-dependent doors/windows/furniture, opportunity attacks,
        grapples, cover and other implemented distance checks.
  - [ ] Version saved profiles, public projections and validation consistently,
        preserving opt-in legacy campaigns and preview/authority agreement.
- [x] **Initiative/encounter ordering** - A turn tracker strip runs while combat
      is active. The DM chooses combatants, everyone rolls initiative from their
      sheet (players through a host-derived `initiative.roll` command; the DM can
      digitally roll unrolled NPCs on the viewed map), turn 1 starts once every
      value is in, and any End Turn or **Next turn** advances in order with round
      counting, downed-NPC skips and a DM-only out-of-order override. Players see a
      sight-filtered order without values. The optional `tracker` combat field and
      combat-only shared-scene rebases keep concurrent DM and player rolls merging
      instead of pausing. Shipped with `96eb1d7` in the private pilot.
- [ ] **Limit combatant candidates to the current location** - In **Start
      combat** and **Manage**, omit candidates from other locations, rather than
      listing them unchecked. Include connected floors within the current
      location. Verify that browsing another location does not drop existing
      participants or change their initiative.

---

## Visual Features

- [x] **Full Quaternius animation Source-pack intake and rollout plan** -
      **Complete (2026-12-11).** Moved both verified Source archives into the
      existing animation source-pack area and extracted all 28 files, retaining
      the Standard sources. Cataloged 252 distinct motions plus two reference
      poses, including 168 additions beyond Standard; reconciled the main
      inventory without duplicate variants. CRC, archive/file SHA-256, all 508
      GLB clip variants' binary timing, source-file exclusion and all four
      unchanged runtime bundles are verified. The 13 asset-catalog and ten
      frontend-packaging tests pass. At intake, new Source clips were not
      visually approved or enabled; current runtime status is tracked below.
      The [rollout plan](./docs/proposals/quaternius-animation-rollout.md)
      and UAL-01 through UAL-07 below own the remaining implementation.
- [ ] **UAL-01: runtime animation subsets and rig compatibility** -
      **First melee subset implemented and visually approved for the current
      sword/axe/dagger test appearances (2026-12-12). Broader
      library rollout not started.** Prepare measured, deterministic,
      texture-free runtime
      bundles and named-clip descriptors from the verified Source files.
      Preserve existing subsets and action/save IDs until replacements pass
      actual-rig, root-motion and transition checks across registered appearances.
      Keep nonessential clips lazy; do not ship complete authoring exports.
      See the [rollout plan](./docs/proposals/quaternius-animation-rollout.md).
- [ ] **UAL-02: searchable animation previews and emotes** - **Not started.**
      Depends on UAL-01. Make all 252 motion clips inspectable in an isolated
      preview, exclude reference poses from actions, and add suitable idle/emote
      choices through the shared action/command catalog. Keep a small radial
      quick-action set and a searchable secondary browser; approve shared-board
      playback separately from inspection and preserve movement/resource state.
- [ ] **UAL-04: Source-library movement and traversal mappings** -
      **Not started.** Depends on UAL-02. Map the 69 locomotion/traversal
      candidates into the existing movement pipeline where supported, prioritizing
      directional movement, crouch/crawl and complete mantle transitions.
      This supplies animations to the existing Mannequin Movement Polish tasks;
      it does not duplicate their route/cost work, enable deferred features or
      introduce swimming/jump/roll abilities from clip availability alone.
- [ ] **UAL-05: furniture, work and world-interaction animations** -
      **Not started.** Depends on UAL-02. Review the 41 furniture/work candidates
      for existing seated/lying transitions, exchanges, chest/pickup/carry,
      bandaging, farming, fishing, mining and chopping presentations.
      Reuse furniture support/occupancy and its existing profiling task.
      Gate props and contacts; start with explicit actions and opt-in NPC idle
      loops, not new inventory/healing/crafting rules or autonomous simulation.
- [ ] **UAL-06: zombie and optional animation profiles** - **Not started.**
      Depends on UAL-02. Review 20 zombie motions for the existing undead
      appearance while preserving its legacy `monk` ID. Keep 27 advanced
      cinematic and eight modern motions inspectable, with new board use
      explicitly gated by setting, capability and implemented physical rules.
      Profile/default recommendations in the plan still require acceptance.
- [ ] **UAL-07: animation rollout acceptance and coverage** - **Not started.**
      Verify each UAL-02 through UAL-06 batch and close the final gate after
      those phases are implemented or explicitly deferred. Cover actual rigs,
      shared DM/player playback, cross-map visibility, cancellation/reconnect,
      cleanup and cold/warm transfer/retarget/frame-time measurements. Account
      for all 252 motions plus two excluded references in the inventory;
      distinguish implementation, visual acceptance and deferral.
- [ ] **Galder's Tower spell effect** - Create a spell effect for
      [Galder's Tower](https://dnd5e.wikidot.com/spell:galders-tower).
- [ ] **Additional spell-specific visuals** - Review effects such as Guiding
      Bolt's radiant projectile and impact glow. Coordinate with the local
      spell-impact work and reuse shared playback. Verify DM and authorized
      player presentation without changing targeting, rolls, damage or effects.
- [x] **Integrate character races from the asset packs** - Inventory the
      available character models and make the supported races selectable as
      sprites, with compatible animation and reliable placement/rendering.
      The downloaded standard Fantasy Races pack contains female and male Elf
      and Orc models; the standard bestiary contains Imp and Puglin. Their models
      use mapped rigs, protected delivery and the shared motion pipeline.
      Sprite appearance is selected independently of sheet ancestry.
      Protected player placement is preflighted; an arrival refresh cannot
      overwrite the newly committed observer while its receipt is pending.
- [x] **Hearthfold four-creature visual review** - Wolf, bat, mimic and the
      edited forward-flight dragon were accepted on the local test board,
      including the wolf's corrected resting weight shift and tongue fit.
- [x] **Remaining animated Hearthfold creatures** - The other 16 were
      accepted on the keyless 20-creature review board, including the Giant
      Snake's green back, corrected slither and faster run. Native movement,
      available gestures, and saved placements were verified. The original
      four-creature campaign remains unchanged.
      The 59 designs supplied as static originals are tracked in the fitted batches below.
      Production release is separate.
- [ ] **Hearthfold enemy rig pilot (needs visual review)** - Bandit, Cultist
      and Dark Knight are fitted from the static originals. Idle, walk, run,
      visible footfalls and saved placements have been checked on a separate
      keyless board. The original three-enemy board remains available for review.
- [ ] **Humanoid hand posture (needs visual review)** - All 74 humanoid
      appearances use relaxed empty hands during idle and walking, and a
      looser fist during available runs. Check the hand and three full-roster review boards;
      held grips, gestures and climbing retain their authored poses.
- [x] **Hearthfold first boss pair** - Lich and Undead Knight were accepted
      on their keyless review board, including idle, walk, run, moving hands
      and costume fit. The saved first-pair board remains available.
- [ ] **Remaining six Hearthfold bosses (needs visual review)** - Demon Lord,
      Forest Guardian, Giant, Goblin Warchief, Golem Titan and Vampire Lord
      are playable on their own keyless board. Idle, walk, run, hand poses
      and saved placements were verified. The two winged sample sheets also
      take off, hover, fly forward, land and reopen aloft.
- [ ] **Hearthfold encounter enemies (needs visual review)** - Goblin, Kobold,
      Skeleton, Necromancer and Ogre have a separate keyless review board.
      Compare the ordinary Goblin with the Warchief, the Kobold's raised heels
      and tail, the Necromancer's robe and the Ogre's heavier walk and run.
- [ ] **Complete Hearthfold roster (needs visual review)** - The final 19 enemies,
      14 townsfolk and 10 heroes are fitted from the static originals. Try both
      paces on the combined all-79 board or the three smaller boards, the Gargoyle's and Imp's back wings,
      the Harpy's feathered arms and the Ghost's gliding and airborne movement.
      All 79 distinct designs are selectable in authorized local and cloud campaigns.
      Create Character groups the original and new appearances in five searchable
      categories. The local review boards remain separate from deployment.
- [ ] **Character pack variants and expanded source models** - The downloaded
      Standard packs include three color variants per model, which are not yet
      selectable. The creators list additional species in their paid Source
      packs; integrate those only if the user supplies or authorizes them.
      Discuss Universal Base Characters customization separately.
- [ ] **Integrate weapons and combat animations (UAL-03)** - Add weapon visuals and
      expand attack and spellcasting animations using the available assets;
      follow character-sheet equipment, provide a choice when several weapons
      are equipped, and play animations for actual attacks and spells as well
      as manual previews. Verify actual rigs, gameplay integration and
      participant views.
      The two CC0 animation libraries include sword and spell clips. The
      downloaded weapon pack has seven models; review its restrictions on
      reusable tools before relying on it for the application.
      Progress: equipped sword, axe, dagger and pick visuals follow the sheet's
      selectable weapon; standing, grounded committed attacks and spells and
      manual previews use synchronized visual-only clips. Other weapon models,
      more specialized attack motions, and prone/airborne combat animation
      remain open. The current sword/axe/dagger presentation was visually
      approved on 2026-12-12; other appearances and weapon families retain
      their review gates.
      The handaxe, battleaxe and greataxe blades were reoriented after the
      first preview; handaxe and greataxe appearance review remains open.
      **Source-library expansion: Blade variation, paired hits, combat guards
      and equipped-hand grips
      milestones implemented (2026-12-11); broader stages remain open.** Use focused actual-rig/browser
      fixtures while
      the broader UAL-02 catalog browser remains pending. Review the
      68 combat/reaction candidates from the full Source packs, including proper
      bow motions, unarmed and sword attack/recovery families, shield poses and
      simple/double spellcasting. Select by committed action, equipment and
      supported pose; combos add no attacks/damage and reaction clips authorize
      no forced movement or condition changes. Preserve working generic
      fallbacks until replacements pass review. Track this work here, not as a
      second weapons/combat implementation; see the
      [rollout plan](./docs/proposals/quaternius-animation-rollout.md#ual-03-equipment-aware-combat-and-committed-reactions).
      **Additional clip batches cataloged (2026-12-13):** UAL2 light sword
      cuts and recoveries; heavy cuts for greatswords, greataxes and explicitly
      two-handed battleaxe use; unarmed hook/uppercut and separate knee review;
      and true bow nock/aim/release. UAL1 simple/double casts are a distinct
      spell batch. Review the melee batches before broader ranged/spell
      choreography. Exact candidates and activation gates are in the
      [weapon-compatible variation plan](./docs/proposals/quaternius-animation-rollout.md#weapon-compatible-variation).
      **Paired choreography requirements confirmed (2026-12-11); basic
      uncontested blade outcomes/contact implemented. Defensive-decision UX
      and dodge/block rollout remain open.** Sword-labelled source
      motions may serve compatible bladed
      weapons; select pseudo-randomly from reviewed grip/size/trajectory/stance
      pools, avoid immediate repeats where alternatives exist, and share one
      authoritative choice per strike across clients/retries.
      Add finalized per-target/projectile hit/miss results from the final roll
      versus current total effective AC, including applicable bonuses/modifiers
      and normal attack exceptions, after any applicable reaction/DM decisions.
      Keep damage/HP application manual. Attribute misses using known AC
      contributions and roll margin, with contextual fallback: appropriate
      dodges, usable shield blocks, armor glances or supported magical defence.
      These ordinary responses add no AC, spend no Reaction/movement, activate
      no Dodge action and never double-count a shield; actual defensive spells
      and abilities keep their rules and costs.
      Author attack-arc-compatible defender pairs with measured trim, contact/
      clearance and recovery markers. Hits visibly connect; misses avoid
      damaging contact or are blocked/deflected. Permit bounded, clearance-
      checked visual alignment and recovery without changing canonical
      placements or reach. Do not make incapable targets dodge or raise shields.
      Deliver melee/unarmed first, then ranged weapons and spell attack rolls;
      saving-throw spells remain separate. Verify total-AC thresholds, reaction
      changes, actual paired contact/clearance, shared timing, retry safety and
      unchanged gameplay resources before visual acceptance.
  - [x] **First committed blade-variation milestone** - Three Source-derived
        regular cuts with authored recoveries in a deterministic 749,036-byte
        rig-only GLB. Compatible one-handed blade appearances share the pool;
        two-handed, unsupported and non-bladed weapons retain their existing
        path. Variant choice is committed once, excludes the previous choice,
        survives save/reopen and is reused in receipts/shared feeds and retries.
        Both editions' weapon IDs are supported; thrown modes stay ranged.
        Verification: 125 focused Jest cases, ten frontend-packaging cases,
        scoped lint/layering, contract type-check and actual Chrome playback pass.
        Six unprotected appearances were exercised; no protected key was used.
        **Revised after visual review:** raw fragment boundaries did not match
        `Sword_Idle`. Complete UAL1 cycles and explicitly prepared B/C cuts now
        share the automatic pool; incompatible A remains saved-visual compatible.
  - [ ] **UAL2 light sword cuts and recoveries** - A, B and C join their authored
        recoveries in the separate 593,600-byte lazy runtime bundle. The
        three variants are selected alongside the existing cuts only for
        compatible one-handed melee sword attacks with a matching visible
        sword. Measured hit contact and stationary miss clearance still
        apply; the axe, dagger, thrown and heavy routes remain unchanged.
        Verification: 193 focused rig/rules/UI cases, 11 actual-host cases,
        three frontend-packaging cases and deterministic asset checks pass.
        Use the AC-20 target in the reusable Blades and Shields lab.
        User visual review is pending; Light D and the broader families
        remain separate work.
  - [x] **User visual acceptance of current blade variations, guards and grips** -
        **Approved (2026-12-12)** for the reviewed sword, axe and dagger
        presentation in **Combat Recovery and Variety (2024)**, copied into
        isolated host storage.
        Earlier test campaigns and their user edits remain untouched. It has
        sword, axe and dagger testers, adjacent hostile AC-0 targets, independent
        saves/JSON backups and ten attacks per turn. Finger closure and a single
        impact sample were insufficient acceptance criteria: now inspect actual
        handle fit and the entire guard/wind-up/strike/recovery sequence.
        Native checks exercised both full sword cycles plus axe and dagger
        attacks, visible anticipation, timed skin contact and return to guard.
        The dagger now defaults to melee with its adjacent target. Existing
        variation, contact and guard/grip test campaigns remain untouched.
        Acceptance covers current fit, grip, transitions, weapon size,
        attack variety, contact and dagger retreat. The six encrypted
        appearances still need authorized actual-rig checks under UAL-01.
        This is not approval of dodge/block choreography or other weapon families.
  - [x] **Basic uncontested blade outcomes** - Retain and validate the actual
        kept natural d20; resolve one-target, one-strike blade attacks against
        current effective AC, including ties and natural-1/20 exceptions.
        Persist/share hit, miss or pending without exposing private AC.
        Known available non-weapon/readied reactions stay pending rather than
        playing premature contact. Damage/HP remains manual.
  - [x] **Measured paired hit contact and dummy reactions** - Sample the
        displayed cutting edge and actual posed target skin, apply bounded
        clearance-checked visual alignment, and start a trimmed existing hit
        reaction at the authored impact marker. Render that pose explicitly
        when a frame would skip it. Preserve canonical position/facing, HP and
        movement/Reaction resources; release reservations on interruption.
        Verification: 22 actual-rig contact/lifecycle cases, including all
        three cuts and uneven frame intervals; focused domain/protocol/host
        cases, frontend packaging, lint/type/layer checks and real native
        sword/axe/dagger attacks. No protected-rig key was used.
  - [x] **Map-wide combat-ready guards** - All eligible sprites, not just the
        active actor, use equipment/class-appropriate melee, heavy, ranged,
        shield, unarmed or magic guards throughout combat. Actions recover to
        guard; End Turn keeps it and End Combat returns to relaxed idle.
        Preserve movement, prone/stand-up, furniture and flight precedence.
        Publish only a reviewed presentation family to players, including
        connected-room actors, without private class/equipment records.
        Six Source motions feed two deterministic rig-only guard bundles;
        unarmed/heavy guards hold authored ready poses where no loop exists.
  - [x] **Equipped-hand finger grips** - Apply an authored, retargeted grip to
        the visible weapon hand, including relaxed idle. Restore the underlying
        pose around mixer updates and on unequip; keep empty/casting hands
        unchanged. Actual skinned finger geometry closes on all six unprotected
        rigs. Verification includes current `de19174` target selection,
        guarded hit contact, late loads/removal, player metadata, grounded
        recovery and native sword/axe/dagger attacks: 174 focused Jest cases
        plus ten frontend-packaging cases pass, with scoped lint/type/layer and
        deterministic-bundle checks. No protected-rig key was used.
  - [x] **Complete guard-to-guard blade cycles** - Replace automatic UAL2
        fragment selection with complete UAL1 `Sword_Attack` and
        `Sword_Attack_Standing` cycles in a deterministic 483,128-byte rig-only
        bundle. Use the complete standing cycle for the generic strike preview.
        Preserve authored anticipation/recovery, anti-repeat committed choice
        and legacy decoding; do not insert another pose to hide a mismatched
        clip boundary. RM exports are variants, not extra unique motions.
  - [x] **Physical handle fit, not finger closure alone** - Fit a shaft outside
        actual skinned palm volume and inside a finger-enclosed grasp, with
        opposing skin contact. Centre the mesh's true handle section and fit
        girth independently of blade length. Verify three shaft sections for
        palm/finger penetration on all six unprotected rigs; inspect native
        close-ups as well as complete attacks. Keep empty-hand and unequip
        restoration behavior intact.
  - [x] **Dagger melee/thrown default selection** - Prefer a configured mode
        with a viable candidate, not the mode of the first distant candidate.
        An adjacent melee target now prevents an unintended default throw;
        explicit thrown selection remains available. The previously observed
        dagger pose was the generic ranged/pistol placeholder for thrown mode.
  - [x] **Target ring occlusion, short-blade footwork and visible axe heads** -
        Depth-test active target rings/range outlines and draw them beneath
        creature artwork, preserving their world/flight projection heights.
        Short blades select the complete stepping cycle; alignment is held
        through planted wind-up, advances with frames 8-13 and waits until
        recovery footwork at frame 24 before returning. Do not glide a standing
        dagger pose forward. Fit only handle geometry, never the entire model:
        preserve axe/blade/pick heads and reject unusably thin shaft fits.
        Native targeting screenshot confirms body occlusion; measured dagger
        playback has zero pre-step translation/plant drift and retained hit
        contact. Axe stays visible through attack/recovery with original head
        width. Verification: 191 focused Jest cases plus ten packaging checks,
        scoped lint/type/layer checks and native active-combat reload/playback.
  - [x] **Dedicated thrown-weapon presentation** - `OverhandThrow` releases
        the selected weapon instead of a gray proxy. Axes and hammers tumble;
        javelins and other shaft weapons fly point-first. Checked Dexterity
        misses use an in-place sway when supported; natural 1s remain whiffs.
        No changes to attack authority or costs.
  - [x] **Coordinated retreat and prepared attack variety** - Keep the working
        step-in, but replace opposing recovery footwork with a lower-body
        retrace of that approach while upper-body recovery plays forward.
        Restore four reviewed sword/axe variants: two UAL1 cycles and distinct
        UAL2 B/C cuts. Blend preparation before advancing modular strike time;
        short blades retain only the compatible stepping cycle. Cancellation
        must release frozen defenders and permit the cut to replay.
        Investigated the sword dummy: its latest two reported uses were
        natural-1 misses, not unreacted hits. Native checks verified three
        ordinary hits/flinches and no flinch for a miss, multiple distinct
        attacks, visible preparation and coordinated dagger retreat.
        Verification: 208 focused Jest cases plus ten packaging cases, scoped
        lint/types/layering, actual host/player behavior and native playback.
  - [x] **Carry, draw and stow blades** - Shipped with `b968846`. Swords and axes
        stow on the back, daggers at the hip, and bows stay lowered in hand.
        Draw/Stow spend no action. Eligible combatants draw when the first turn
        starts and stow after the final queued attacks at combat end. The
        host checks the exact drawn item before its attack.
  - [ ] **Equipped Hearthfold weapon models and draw choices** -
        **Verified locally; integration pending.** All 36 base weapon types
        in 2014 and all 38 in 2024 have visuals, including 12 original props
        for families without matching pack art. The 62 Hearthfold characters
        with hands display held and stowed equipment. Placement, draw/stow,
        player visibility and save/reopen were verified.
  - [ ] **Additional authored combat entry and exit sequences** -
        Persistent ready guards and the shipped draw/stow flow are implemented.
        Add reviewed, weapon/pose-appropriate
        authored initiation and exit sequences, including `Sword_Enter` and
        `Sword_Exit`, without repeating an entry before every attack. Preserve
        complete wind-up, impact/recovery, interruption and shared/save behavior.
        These remain visual stances, not the Ready action or extra AC/resources.
  - [ ] **Complete defensive decisions and broader attack outcomes** -
        **First Shield/Pass increment implemented and verified; needs user UI
        review (2026-12-12).** Supported single-blade attacks wait
        for an explicit defender React/Pass decision. Shield uses normal costs,
        adds non-stacking +5 effective AC, persists and expires on the next own
        turn; Pass spends no Reaction. Finalization reuses the original die and
        animation and is shared once through existing action authority.
        Other defensive effects remain manual before passing. Extend supported
        reactions and broader attack families without changing manual damage/HP.
        Shield's Magic Missile immunity is not automated. New visual acceptance
        remains open; this is not acceptance of future dodge/block choreography.
        Verification: 250 focused Jest cases plus ten frontend-packaging cases,
        scoped lint/type/layer checks and native Shield/Pass playback. Native
        total 11 became a miss after AC 10 -> 15, with one slot/Reaction spent;
        Pass retained a natural-twenty hit, original cut and timed flinch.
        Independent saved-state loading retained the bonus and final result,
        and the next own turn expired the bonus. The isolated acceptance
        campaign is **Defensive Decisions and Shield (2024)**.
  - [ ] **Measured dodge/block playback** - **Stationary blade evasion and
        caster idle accepted for this slice (2026-12-13):**
        user rejected the travelling dodge/walk-back and reported missing
        hit/miss reactions. Reproduced stale skinned-body coordinates
        after relocation; refreshing bind inverses restores all four guarded hit
        variants on a real campaign map.
        Replaced paired sidesteps with planted-foot upper-body sways for higher
        threats and in-place whole-body hops for lower sweeps. No horizontal
        defender relocation, walking recovery, extra AC, Reaction or movement
        spend. Check the full metal/skin sweep (minimum 0.02 tile clearance),
        stationary support/headroom, cancellation and shared publication.
        Natural ones and incapable/unknown-AC cases must not invent an active
        dodge; supported standing misses use a checked attacker whiff.
        Preserve valid hit contact and timed flinches for every reviewed variant.
        Initial stationary verification: 438 focused rule/UI/actual-rig/host
        cases and three frontend-packaging cases pass, with scoped formatting/lint/type/layer
        checks. All four relocated hit variants react from either side of the
        target. Native cosmetic previews confirmed a 0.35-tile vertical hop
        with no horizontal travel, return to the same space and a timed hit
        flinch; these previews did not commit rolls or spend resources.
        Whole-body polish uses the authored takeoff, tuck and landing instead of
        holding the entering guard above the waist. The arms return toward
        guard as the knees absorb landing, keeping the full-body hop compact.
        The wizard resumes its neutral hands-down ready stance afterward;
        raised casting poses no longer loop while waiting. The sway measures
        blade travel and adds a torso turn and mild grounded knee load while
        keeping both feet planted. Exact posed-skin bounds
        accelerate fitting and the full swept clearance test; a fresh space check guards against
        newly introduced obstructions. Native cosmetic preview preparation
        measured 0.40–1.86 seconds across four sword variants; one previously
        measured 14.17 seconds on the same review map. The AC-20 Sword Target,
        saved positions and resources were unchanged.
        Polish verification: 56 final actual-rig cases, 11 actual-host cases,
        205 related guard/rules/UI cases and three frontend-packaging cases passed.
        Directional sway/caster follow-up: the native preview measured about
        15 degrees of torso turn and a 0.034-tile hip dip without foot travel.
        Four sword misses prepared in 0.47–1.94 seconds. The facing-caster
        standing cut keeps a close path that clears through recovery.
        Verification: 263 combat cases, 11 actual-host cases, three packaging
        cases and the final 14-case paired-miss matrix passed; the stance
        derivative and source manifest match.
        User accepted the reviewed stationary responses and caster idle.
        Legacy paired intents load as stationary responses, not the rejected
        walking sequence.
        Matched unarmed defences, visible shield models/blocks and supported
        armor/magic deflections remain open. Shove remains last.
  - [ ] **Owner reaction popouts** - **Needs review; implementation and
        verification complete (2026-12-12).** Assigned owners and the DM receive an actionable popout,
        including player-owned targets and eligible off-view owned characters.
        Confirm through existing owner/view/action authority. Later/Escape
        snoozes, never passes; a pending-reaction button reopens it. Stale
        dialogs close after another controller resolves the exchange. Native DM
        and authenticated owner popouts were verified without opening the
        defender sheet; owner Shield finalized a total-14 attack as a miss at
        AC 15, with one slot and Reaction spent. New user review remains open.
        Combined verification: 359 focused Jest cases plus ten frontend-packaging
        cases, scoped JS/CSS lint, types, layering and deterministic assets.
  - [x] **Current equipment-aware unarmed presentation** - **Accepted for the
        current stage (2026-12-12); further polish is non-blocking.** **Policy updated and verified
        (2026-12-12):** newly committed unarmed attacks kick whenever any weapon
        is equipped; only weaponless combatants punch. Keep older committed
        left-hand strikes compatible instead of rerolling saved visuals.
        Policy verification: 47 focused unit/actual-host cases pass, including
        both editions, Shield outcomes, unequipped weapons and saved compatibility.
        Three Source motions form the
        deterministic 546,224-byte rig-only UAL1-Unarmed subset. Occupied arms
        hold their entering guard on per-token retargeted clips; do not mutate
        shared source clips, equipment or unarmed rules/resources. Actual-rig
        tests cover striking-limb dominance, preparation and guard recovery.
        Native left-fist travel was 0.249 tile with the sword hand at 0.00383;
        full-hands kick foot travel was 0.737 tile, hands below 0.0011. Both
        kept their visible weapon and equipment.
        **Contact correction implemented and verified (2026-12-12):**
        user review found the
        fist did not reach the target and no hit reaction played. The earlier
        limb-selection checks were not contact acceptance. Implemented measured
        fist/foot contact, finalized outcomes, authored approach/recovery and
        correctly timed defender reactions. Punches close reach with authored
        lower-body stepping, finish the strike, and retrace the same approach.
        Hits use actual striking skin; misses remain in place without a fake hit
        reaction. Native visual inspection confirmed connected left/right
        punches and kicks, a real recoil, 0.0019-tile fist/skin gap and unchanged HP.
        User accepted the current tested presentation as good enough for now.
        This does not close unreviewed appearances or broader attack families.
        Verification: 386 focused Jest cases plus ten frontend-packaging cases,
        scoped lint/types/layering, actual posed-skin geometry, miss/no-reaction
        checks, uneven-frame blade compatibility and punch approach/return paths.
        The new isolated review campaign is **Measured Unarmed Contact (2024)**,
        with a real AC-0 dummy, manual HP and ten Sword Tester attacks.
  - [ ] **Diagonal and uneven-height melee presentation** - Extend measured
        contact poses beyond same-height orthogonal contact. Verify visually
        supported diagonal and height-offset strikes without changing their
        attack outcomes or legal game ranges.
  - [ ] **Expanded grounded combat animation review** - Ready for testing in
        the reusable **Blades and Shields** lab on port 55172. It covers the
        light and heavy pools, explicit two-handed battleaxe use and physical
        blocks. The restored Punches, Kicks and Shove lab covers
        the weaponless hook, armed kick, stationary limb misses and shove;
        Bow, Throws and Spells covers visible release and single-target
        outcomes; Touch Spells and Reactions covers adjacent spell contact.
        All 68 cataloged UAL-03 combat sources now have runtime test routes.
        The Combat practice and Combat poses menus keep source combos, dashes,
        cast holds and collapses as one-shot in-place previews only, including
        on participant views. They do not spend resources or change placement.
        An actual Shield spell can visibly intercept a miss with a ward.
        Verification: 319 combat matrix tests, 9 final contact/evasion checks,
        37 radial/interaction cases, and 8 final receipt, grounding and
        practice-playback checks. The verified frontend package includes
        all ten generated combat bundles and excludes private sources.
        Test appearance, timing, recovery and clearance before accepting the
        expanded pools. Saving throws, separate multi-projectile outcomes,
        prone/airborne combat and unmodeled armor contact are not automated.
  - [x] **Review live facing and ranged polish** - Accepted in Bow, Throws
        and Spells. The actor and bow turn as targets change without saving
        a new facing. The bow sits in the closed left hand in lowered guard
        and during draw. Handaxes tumble forward, stop at blade contact on
        a hit, and continue past on a clean miss. A Dexterity sway and a
        natural-1 whiff stay distinct. Spell bolts release from the casting
        hand in their damage-type color. Replays leave placement, HP, and
        resources unchanged.
  - [x] **Inventory and implement queued melee bursts** - See the
        [source motion inventory](docs/proposals/quaternius-animation-rollout.md#queued-strike-choreography-and-source-inventory).
        Check the complete handoff before linking strikes, schedule separate
        recoil or evasion on each resolved beat, and split unsafe links back
        into checked single strikes. Link up to three beats, including
        kick-to-kick and longer unarmed turns. The attack and damage popout
        follows the same live appearance settings as the sheet.
  - [x] **Use authored Light and Heavy combo openings** - Use checked
        two- or three-cut windows without extra swings. Give wide misses a
        checked planted dodge when the defender can move, without changing
        the roll, AC, or credited shield and ward results.
  - [x] **Choose several same-mode attacks in the target popout** - Add
        repeated or different in-range targets in roll order up to the
        available attacks. Roll the selected subset, pause for defenses,
        and resume unrolled selections without selecting the weapon again.
        Keep the light sword wind-up planted before the approach step.
  - [x] **Link the authored unarmed opening into five strikes** - Use the
        knee, low cross and uppercut only for checked empty-handed bursts,
        then link hooks or kicks. Keep the original result and a separate
        reaction per beat. Check dagger, handaxe, axe and war-pick contacts
        against their real striking surfaces; keep projectiles and casts
        independent.
  - [x] **Restore weight transfer in the authored unarmed opening** -
        Plant the knee's support foot, carry the source movement through
        the cross and uppercut, and visibly recover without moving the
        saved token. Use the compact version if the checked path is blocked.
  - [x] **Strengthen confirmed unarmed hit reactions** - Add distinct
        full-body recoil without moving the feet or changing misses. Use
        a downward buckle for the knee and cross and a sharp head snap
        for the uppercut so confirmed hits do not look like dodges.
        Verified five recorded hits against the AC 0 Punching Dummy
        and a separate mixed replay without changing the combat save.
        Confirmed hits also open the free-hand guard in the first
        recoil frame instead of leaving the forearms braced.
  - [ ] **Review melee bursts and the themed combat popout in the lab** -
        Try one, two and three strikes with the Light Sword and Greatsword
        Testers, including a confirmed hit followed by a dodge or block.
        In Punches, Kicks and Shove, review the linked five-strike string
        and the separate occupied-hand kick links. Verify that **End Turn**
        releases resolved attacks, and that damage and manual extra effects
        stay in the separate window.
  - [x] **Fix playback for a committed touch hit** - Use the authored
        casting hand and let the defender finish reacting before measuring
        the next standalone contact. Replayed the original Shocking Grasp
        hit twice without changing the original combat save.
  - [x] **Plant the Shocking Grasp approach and recovery** - Use short
        steps instead of sliding or stretching into one long stride.
        The touch still lands at the authored frame and the caster
        returns to the saved square without spending movement.
  - [x] **Set up a multi-target combat lab** - Added **Multiple Targets** on
        port 55172 with in-range AC 0 and AC 20 choices for light sword,
        greatsword, battleaxe, unarmed, armed kick, bow, thrown handaxe and
        spell tests. Verified the target choices and an A-A-B sequence.
  - [x] **Play the second Greatsword target and link unarmed target turns** -
        Let the heavy blade clear a dodge before turning back. For unarmed
        bursts, recenter and plant a checked turn without dropping the combo.
        Verify the saved A-B Greatsword and A-A-B-B-B Unarmed turns.
  - [x] **Show each roll and release partial attack queues** - Keep the
        attacker facing the first target while rolling. Show the turn's
        attacks in order, including earlier batches. Show the total and
        outcome, with a dice and modifier breakdown on hover or focus.
        Focus the board for playback without closing the popout or
        spending unused attacks.
  - [x] **Coordinate the Light Sword `AAB` turn and sharpen linked blade hits** -
        Play the two distinct authored cuts on A, then turn with the
        authored swing into B instead of stacking a separate pivot.
        Show stronger head and shoulder recoil just after confirmed
        contact without moving the defender's feet or changing misses.
  - [x] **Keep the last target facing and plant the sword ready loop** -
        Recover to the saved square without turning back to A. Keep
        saved placement unchanged; movement or rotation replaces the
        visible facing. Anchor both toes without freezing the idle bounce.
  - [x] **Start playback aimed at the first queued target** - Keep the
        opener's heading when the roll preview ends, even if the previous
        combo ended facing someone else. Use the pending queue rather
        than the turn's earlier rolls to choose the opener.
  - [x] **Use one planted pivot on the Light Sword target change** - Hold
        one forefoot in place and bring the other foot around once. Keep
        the knees tracking the feet and carry the landing into the checked
        strike rather than alternating little steps during the turn.
  - [x] **Carry the Light Sword `ABB` follow-through into the pivot** -
        Use the same authored turn as `AAB` instead of pivoting in the
        opposite direction. Keep both B cuts linked, and check the
        rendered torso and blade through the turn and first strike on B
        without changing hits, misses or saved facing.
  - [x] **Coordinate target changes across melee styles** - Fit the body
        turn, stance and striking path together for blades, heavy weapons,
        unarmed strikes and armed kicks. Try another compatible cut before
        breaking the link. Keep the reviewed Light Sword turns and the
        recorded hit and dodge outcomes.
  - [ ] **Review one-switch melee combos** - The renderer can now use
        checked weapon and unarmed sequences across a single target change.
        The [per-style recipe list](docs/proposals/quaternius-animation-rollout.md#one-target-change)
        covers the ten patterns through five attacks. Recheck Light Sword
        `AAB`, `AABB`, `ABBB` and the previously accepted `AAAAB`, Greatsword
        `ABB` and `AAB`, and the wider unarmed pivot in **Multiple Targets**.
  - [ ] **Fit confirmed hits around a raised shield** - In Blades and
        Shields, the Light Sword Tester's body hits can pass through the
        target's guard prop even though the receipt and hit recoil are
        correct. Find a supported opening around the shield for hits; do
        not turn a confirmed hit into a block.
  - [ ] **Recheck shields and authored one-handed heavy playback** - The shield has a
        rear handgrip and faces forward in guard and into the attack on a
        measured block. Greatswords, greataxes and explicit two-handed
        battleaxe attacks use the pack's one-handed Heavy A/B/C visuals:
        both arms follow the source, without imposing a support grip.
        The character uses the full source turns, steps and recovery before
        blending to guard, with no slide during setup or backward pull on a
        matched dodge. B/C ease into their source openings without skipping
        frames. Grounding and measured contact, misses and recoil remain.
        The user accepted the one-handed heavy playback on 2026-12-14.
        Keep the shield/ward visual review open. The one-handed presentation
        is interim only; weapon requirements and damage are unchanged, and
        an authored two-handed melee animation is still needed.
  - [x] **Require a direct visible creature pick** - GM and player map
        clicks use the visible body, held gear, or overhead portrait.
        No invisible selection cylinders, tile fallback, labels, rings,
        or connected-room dots can select a creature. A foreground
        weapon counts only where it actually covers the clicked surface.
  - [ ] **Shove animation (last attack-animation priority)** - Implemented
        as a grounded attempt with authored preparation and recovery in both
        editions, with the held-weapon guard preserved when armed. Review in
        the Punches, Kicks and Shove lab. The existing contest/save, push or
        prone outcome is still manual; the clip spends no extra action,
        animates no forced target movement and applies no damage.
- [x] **Shared humanoid character catalog** - Add Knight D Pelegrini and Mutant
      with generic creation, palette/model registration and the existing movement rules.
- [x] **Shared visual action catalog** - Preserve existing emotes and add Wave,
      Sit, Take Cover, Jump, Punch, Hit Reaction, Dodge and Cast Spell, with lazy
      loading, in-place previews, safe completion and traversal protection.
- [x] **Actual-rig compatibility contracts** - Verify all registered appearances,
      including reduced fingers, split skins, grounded feet, ledge contacts,
      climbing costs, falls and late-action loading/removal.
- [x] **Rendered visual pass for imported humanoids** - Confirm live board,
      Knight and Mutant rendering in VS Code. Fix the capability preflight to
      accept working software-backed WebGL rather than reject performance caveats;
      retain genuine unsupported-browser detection and add regression coverage.
- [x] **Hardware-first graphics with explicit fallback** - Prefer a
      high-performance WebGL 2 GPU on the current device, not a particular GPU
      model. Verify the actual adapter, display graphics status, retain a visible
      software fallback, and recheck after context restoration. Chrome and the
      restarted VS Code browser were verified using hardware rendering.
- [x] **Eight-direction facing gesture** - Left-drag an idle creature to set a
      camera-aware snapped heading without moving it or breaking ordinary clicks.
- [x] **Natural dodge recovery and wall cover** - Animate the sidestep and return;
      require an adjacent eligible cover wall and align the crouched body to it.
- [x] **Height-aware traversal and narrow-obstacle vaults** - Smooth small steps,
      short mantles, controlled Walk descents, Run hops, physical-height fall
      selection and committed Run vaults with clear supported landings and
      complete movement-allowance checks.
- [x] **Generated tree trunk overhang** — Fit the actual trunk base to supported terrain and map bounds; shrink uniformly only as needed to 65% of normal size, otherwise skip. Allow canopy overhang.
- [x] **Tree overhang on manual placement** — New manual trees use the same
      trunk support and minimum-size rules as generated trees. Teal/amber/red
      brush cells show normal, reduced and blocked placement; existing saved
      trees are unchanged. Family buttons now select concrete tree models.
- [ ] **Tree orientation** — Investigate and fix incorrect tree orientation.
      New Pure Poly trees are upright and use deterministic saved
      rotations; this does not establish that all legacy trees are corrected.
- [ ] **Tree variety** — Review and fix tree variety across generated biomes.
      Manual family buttons now select actual variants rather than a fallback.
      The Pure Poly set adds fir, broadleaf, autumn birch and leafless
      trees to suitable forest, highland and dry-land biomes. New Dead Forests
      no longer generate the crimson-leafed legacy model labeled bare;
      protected Dead Forest generation also mixes six purchased leafless shapes.
      Staged density increases across 36 sampled size/seed cases in the corrected
      forest and protected dry-land profiles. Visual review remains open.
- [ ] **Unintended biome transparency** — Fix trees and other biome assets appearing transparent in biomes where they should remain opaque.
      Several exotic biomes currently have explicitly documented translucent
      appearances; confirm the intended exceptions before changing them.
- [x] **Core water-surface rendering** — Add visual water rendering for water-type biome tiles
      (rivers, lakes, swamps). Could include animated surface, transparency/depth
      effects, shoreline blending, and reflections.
      Implemented: rivers/lakes, coasts, oceans, wetlands, swamps, marshes and
      oases now render a translucent biome-coloured surface over below-zero
      terrain. It follows terrain edits and view opacity without changing physical
      movement, sight or picking; host/player and reopening are covered. Connected
      exterior water is projected through the same viewer sight mask, including
      rotated interiors. All 19 current water-surface cases pass.
- [ ] **Water visual acceptance and optional effects** - Review the implemented
      water appearance. Animated waves, reflections and additional shoreline
      effects remain optional follow-ups, not unfinished core surface rendering.
- [x] **Player-selectable physical dice set** - Uses ghosted's
      [RPG Dice Set](https://sketchfab.com/3d-models/rpg-dice-set-2498c370c56842f89fa3d7096c72ed56)
      as the player set, retaining CC BY 4 attribution and all seven
      authored color variants. Keep the existing gold physical d20 exclusively
      as the DM d20 rather than replacing its calibrated model, physics key or
      authoritative face mapping. The original source is preserved; its six dice
      are separated in a 15 KB runtime GLB, and the 2048px maps are optimized to
      512px. Every numbered face and convex collider is calibrated, player
      d4/d6/d8/d10/d12/d20 rolls are deterministic and replayed from the host,
      multiple dice are rendered and settled as a physical group, and the
      persisted color selection is used by panel and character rolls.
      Percentile d10 remains deferred. A separate DM-only **DM Gold d20** button
      retains the original large gold die.

---

## Local Hosting, Backups and Multiplayer

The local disk-backed host, automatic JSON backups, authenticated player
workspace and supported permission-checked gameplay commands are implemented.
Players use native movement, turns, attacks, casting and flight rather than
an unrestricted scene-save API. The private cloud pilot is live; broader
production approval, data cutover and remaining gameplay acceptance are tracked
below.

- [x] **Automatic private multiplayer pilot releases** - Passing CI on `main`
      releases matching Hosting and Cloud Run builds with readiness checks and
      rollback. [Release `9a2d409`](https://github.com/sandeand001/TavernTable/actions/runs/50285336056)
      succeeded. [taverntable.web.app](https://taverntable.web.app/) redirects to
      the [canonical pilot](https://taverntable-489d5.web.app/).
      See [pilot release operations](./README.md#automatic-private-pilot-releases).
      This neither opens the broader production rollout nor migrates campaigns.

- [x] **Keyless local development startup** - Open the local DM
      workspace without a host access key through the standard development
      commands. Keep keyless mode restricted to direct loopback development;
      preserve hosted authentication, player invitations, session cookies and CSRF.
      Verified 36 focused tests, lint, layering, type contracts and fresh browser
      startup directly into the campaign picker without a host-key prompt.

- [x] **Resolve cloud observer-subscription test timeouts** - The two
      [participant projection regressions](./tests/cloud/ParticipantProjection.test.js)
      used incomplete synthetic campaign heads after checkpoint validation was
      added. Valid heads and immediate error propagation now exercise independent
      observer progress, catch-up, backwards-history errors and privacy.

### Completed foundation

- [x] **Automatic disk-backed campaign saves** - Persist campaign metadata,
      saved characters, layouts and committed scene/combat state in SQLite
      outside browser profiles. Acknowledge saves only after disk commit; report
      host failures rather than silently reverting to browser-only storage.
- [x] **Cross-browser and restart durability** - Verify the same saved character
      and scene state after host-process restart and from a fresh Chrome profile.
      Chrome and VS Code use the same host data directory. Preserve stale-write
      checks and atomic character/resource-plus-scene commits.
- [x] **Saved characters independent of tokens** - Existing character records
      can be saved, loaded and imported without recreating them each time a
      creature is placed or a campaign reopens. Multiplayer assignments must
      reference these persistent character IDs, not temporary token instances.
- [x] **Campaign character roster and creation** -
      List saved campaign characters as draggable name/image cards, grouped into
      Player Characters and NPCs; group NPCs as Friendly, Neutral or Hostile.
      Only the DM creates characters, choosing a name, searchable available
      token appearance and PC/NPC type. Persist that appearance before placement.
      When only the token has a model, save it before DM removal. For an
      unplaced sheet missing a model, the DM can save a creature type on the
      existing card without creating a second character.
      The DM can assign PCs or NPCs to multiple players at creation or later;
      players receive only their assigned records. DM dragging may move/transfer
      an existing token; players may place only unplaced assigned characters in
      authorized areas. Never duplicate identity or reset HP, equipment,
      resources or layouts. Add complete compendium NPC statblocks and populate
      supported stats, leaving unsupported abilities manual; confirm replacement.
      Retain records, assignments and appearances across reload, reconnect and
      JSON backups. Current saves are disposable tests; no legacy-token
      conversion is requested.
- [x] **Retire browser-primary campaign authority and its migration workflow** -
      The earlier Copy to host migration milestone was implemented, then
      explicitly retired with disposable development data during purpose-driven
      cleanup. Host/cloud are the supported authorities; current JSON
      import/export remains. Browser resource/artwork caches are not campaign
      authority.

### Implemented local session milestone

- [x] **Automatic JSON snapshots** - Back up changed campaigns
      every five minutes and retain 20 snapshots per campaign. Include source
      pins, characters, resources, layouts, terrain, creatures and committed
      combat/history; exclude bundled catalogs, authentication keys and invites.
      Verify scheduling, rotation, failure handling and complete snapshots through
      automated tests and the actual host.
- [x] **Backup controls and visible failures** - Add Back up now,
      backup history, JSON download and Restore as copy in the picker and active
      campaign controls. Flush active saves before a manual snapshot. Keep the
      primary save receipt separate from backup failures, surface automatic
      backup errors, and never overwrite the active campaign during restore.
- [x] **Host and player authentication** - Give the DM full
      campaign control. Use private, reusable, revocable player invitations and
      authenticated sessions rather than handing players the host's unrestricted
      save credential. Keep the host access key outside served files and source
      control. Verify sign-in, expiry, logout, reissue and revocation.
- [x] **Persistent character assignments** - Persist player
      identities and assignments across reconnection and host restart. Players
      may edit their assigned sheets, including manual stats, HP, notes and
      equipment; they must not recreate characters on each connection. Reject
      edits to unassigned characters, ownership escalation and campaign-wide
      replacement writes.
- [x] **Initial DM sharing controls (transitional access policy)** - Let the DM create/revoke
      invitations, assign existing saved characters and explicitly publish maps.
      New and restored campaign copies remain private until deliberately shared.
      Do not transmit unpublished map data or unassigned characters' private
      notes to players.
      Per-grid publication was the initial policy. S5a/S5c now replace individual
      internal-area publishing with character-driven location access; invitations
      and ownership are preserved.

### First working local multiplayer milestone

- [x] **Host login and player joining UI** - Provide usable host sign-in,
      invitation joining, returning-player identity and assigned-character
      selection. Reuse existing character-sheet editing rather than introduce
      temporary characters or a second saved-character model.
- [x] **Published player views (historical initial milestone)** - The initial
      viewer provided independent, read-only terrain/tactical views of maps
      explicitly published by the DM. Supported gameplay now uses authoritative
      commands and native actors; unsupported controls remain explicit. Never
      expose the canonical private campaign snapshot as a shortcut.
      The initial publication policy has been replaced by S5a/S5c location access,
      not expanded into more per-area publication controls.
- [x] **Core role-aware top-down tactical view** - Let the DM see all characters and
      creatures across the map, including interiors and stacked floors, with
      at-a-glance structure names and floor/level labels. Players see their own
      assigned character and only other characters/creatures within that
      character's line of sight, not visibility determined by their camera.
      Respect physical terrain, walls, floors, roofs and openings across connected
      maps. Enforce player visibility in authorized data delivery, not merely by
      hiding tokens already sent to the client. Verify DM/player views, overlapping
      floors and clear/blocked sight lines.
      DM overview markers/location labels and authoritative active-character
      physical sight filtering are implemented in the multiplayer viewer.
      The player Active character selector now sends the real authorized observer
      token ID, preserves it while browsing maps/opening sheets, and clears stale
      markers/responses when the selected viewpoint changes or is revoked.
      Keep DM markers within the viewed map and directly above/below its physical
      footprint, not unrelated campaign locations. Provide a Focus link beside
      each marker to open its actual map and center its creature.
      Opaque tree/rock sight bounds are captured; missing current physical sight
      data fails explicitly rather than granting clear sight. The complete
      local/cloud projection and player-gameplay suites cover the observer and
      privacy boundaries. Remaining location-overview presentation/acceptance
      and extended vision effects are tracked separately.
- [ ] **Extended vision and exploration effects** - Add fog of war and explored
      terrain memory, lighting/darkness and vision distances, darkvision,
      invisibility/see-invisibility, Blinded and special senses after physical
      line of sight. Keep these separate from camera position and enforce them
      in authorized player data, not only renderer visibility.
- [x] **Authenticated live updates** - Notify authorized clients when assigned
      character data or shared views change. Refresh at safe checkpoints,
      preserve local cameras and unfinished field edits, handle reconnects, and
      retain revision checks rather than silently overwrite another participant.
- [x] **Multi-client permission and persistence verification** - Test a DM and
      separate local player browsers, character save/load after reconnect,
      assignment changes, revocation, unpublished-map privacy and stale writes.
      Exercise automatic backup scheduling, retention, restore-as-copy and
      disk/host failure paths through the actual host and UI.

### Following multiplayer and hosting work

- [ ] **Location/access rollout and regression coverage** - S5a and S5c are
      implemented; the remaining transfer and lock features are tracked under
      S5b, S5d and S5e above. Verify split-party
      isolation, explicit DM group transfers, character-following player views,
      switching assigned characters across locations, automatic connected-area
      access, DM access gates, reachable opening interactions and material-aware
      sight changes. Cover save/reopen, reconnect, JSON restore and concurrent
      requests without leaking unrelated locations or restoring stale resources.
- [ ] **Authoritative player gameplay commands: remaining acceptance** - Movement,
      turns, attacks, casting/targeting and flight already use permission-checked
      host commands. Complete remaining targeting and full-session acceptance;
      the rotated connected-origin regression below is resolved. Preserve range/cover
      and 2014/2024 rules, action economy, shared movement,
      falling/Prone/standing, flight, concentration and caster-turn durations.
      Sending unrestricted scene saves from player clients is not acceptable.
- [x] **Regression: player Wave remains idle** - Fixed a stale test timing
      assumption in
      [PlayerAuthorityInterop.test.js](./tests/integration/ui/PlayerAuthorityInterop.test.js),
      where command acknowledgement precedes asynchronous shared presentation.
      The test now waits for the receipt's presentation promise and verifies
      that the accepted native `actionWave` clip advances. Exact idle variants,
      model identity, host eligibility and unchanged movement/action budgets
      remain covered. Application code was unchanged.
      Verify: `npm test -- --runInBand --runTestsByPath tests\integration\ui\PlayerAuthorityInterop.test.js --testNamePattern "real player radial cosmetics"`.
- [x] **Regression: rotated connected-origin spell fails player state** -
      Fixed an invalid fixture in
      [PlayerGameplay.test.js](./tests/integration/PlayerGameplay.test.js).
      Detached rotated rooms now use supported map-local solid walls and real
      doorway openings instead of retaining axis-aligned planned exterior-wall
      metadata. Production validation remains unchanged. Rotated casting,
      closed-door and total-cover denials, saved targets/Undo and hidden-room/
      creature privacy are verified; denials assert the actual client error
      rather than accepting a host failure.
      Verified: 271 tests across five affected/related suites, followed by all
      13 focused Wave/area-spell cases. Targeted lint/format and protocol type
      checks pass.
      Verify: `npm test -- --runInBand --runTestsByPath tests\integration\PlayerGameplay.test.js --testNamePattern "an area spell respects.*rotated"`.
- [x] **Movement presentation and reconnect recovery (core workflow)** - Synchronize approved
      routes/poses rather than animation frames, interpolate remote movement,
      and restore the latest acknowledged checkpoint without replaying or
      charging unfinished actions twice.
      Verified: native approved-motion and fresh-authority reconnect suites pass,
      including continued routes, duplicate receipts and unchanged local
      movement costs. Cosmetic playback regressions are resolved above; performance
      budgets and full-session release acceptance are separate gates.
- [ ] **Secure internet access to the locally hosted game** - Test locally
      first, then configure an explicit HTTPS public origin through a trusted
      tunnel or reverse proxy. Preserve origin/host checks, secure session
      cookies, authenticated transport and DM-only administration. Keep the
      actual host loopback-bound; do not automatically open firewall ports,
      publish an unauthenticated endpoint or claim internet readiness without
      end-to-end verification.
- [ ] **Player-view parity and visibility rules** - Extend published views with
      full model/animation, placeable and spell-visual support as appropriate;
      add explicit fog-of-war/hidden-content rules rather than rely on hiding
      meshes whose private data was already sent. Include approved generated
      Village and Dungeon replacement visuals without sending hidden structures
      or revealing rooms, and verify map switching and save/reopen in both views.
- [ ] **Multiplayer performance budgets** - Reuse geometry and assets, bound
      snapshot/notification traffic and caches, and keep per-client graphics
      quality independent of authoritative gameplay. Revisit the performance
      audit before adding particle-heavy VFX.
      The shipped startup motion pack (`1babc24`) shares 34 preprocessed
      humanoid animations while preserving per-rig retargeting and on-demand
      action clips. That optimization does not establish full-session budgets.
- [x] **Cloud M5-06 - Reclassify the ten-client exercise as manual-only** -
      Retired this standing release/automatic-test obligation at the user's
      explicit request. The limited live-play rehearsal remains available only
      through an explicitly started manual command, outside CI, hooks,
      schedules, default discovery and automatic QA. This is completion of the
      reclassification, not a claim that a new ten-client session was run or accepted.
- [ ] **Cloud M5-08 - Broader production deployment approval** - Obtain an
      explicit owner decision beyond the already-live private pilot. Engineering
      evidence alone does not authorize production. Review protected-model licenses,
      Secret Manager/IAM configuration, public-account eligibility, abuse controls
      and spending limits before enabling them.
- [ ] **Cloud M5-09 - Deploy the broader production release without cutover** -
      After M5-08, deploy the approved backend/frontend and keep current data
      isolated. Verify runtime
      identity, health, auth, origins, IAM, rollback package and monitoring.
- [ ] **Cloud M5-10 - Selected-data cutover approval** - Obtain the explicit
      owner decision selecting the campaigns/data to migrate. Preserve originals
      and prohibit unapproved bulk migration.
- [ ] **Cloud M5-11 - Execute cutover and first production session** - Run the
      approved restore/copy or cutover path, verify account ownership, characters,
      maps, assignments, backups and rollback, then complete the first monitored
      production session.

---

## Developer Tooling and Delivery

- [x] **Purpose-driven test review and cleanup implementation** - Completed
      the approved 60-finding review: remove obsolete tests with their exclusive
      implementations, strengthen actual behavioral oracles, factor repeated
      rig/browser journeys and preserve current geometry/gameplay protections.
      Design approvals, source-pack forensics, broad recovery/capacity/CPU
      qualifications and live-play drills are explicit manual tools rather than
      default automation. Service-independent checks use the native Node tier.
      Automatic CI configuration targets pull requests and `main` pushes, with
      manual dispatch elsewhere. No performance benchmark was requested or run.
      Final current-profile local evidence: all 326 disjoint automatic Jest
      suites cover 5,776 passing cases and six existing licensed-art skips;
      the complete emulator tier passes 253 cases; native Node passes 55 with
      13 existing real-art skips; 21 Chrome menu cases and the hosted
      create/render/edit/save/reopen smoke pass. Formatting, JS/CSS/layering
      checks and contract types pass. This is local implementation evidence,
      not published CI success or complete licensed-art certification.
- [x] **Publish the cleanup and restore PR #30 CI** - Published application
      cleanup `41bfb20` and workflow documentation `1a48d33` through the normal
      project hooks. [Exact-head CI](https://github.com/sandeand001/TavernTable/actions/runs/47284183364)
      passed all 16 jobs on `1a48d33`, including all eight browser shards.
      The offline-engine startup and
      original preset workflow pass (2/2); two bounded real-host, same-map
      observer/movement probes also pass with public models. These do not
      revalidate the complete original private-art architecture journey or
      establish a navigation fix for its recorded whole-test timeout.
      Track unavailable full
      artwork coverage and intermittent native Windows/Node exits explicitly.
      The committed application candidate `41bfb20` passed all 11 selected local
      gates and 5,902 tests without skips. The owner retired the experimental
      blocking verifier for TavernTable; normal project hooks and required
      GitHub CI remain; publication and CI recovery are complete.
- [x] **Merge PR #30 after final approval** - Merged into `main` as `4295a43`
      after explicit owner approval. Reconfirmed all 16 checks passed on
      `1a48d33` and that it included current `main`; the normal merge matched
      that exact head without bypassing protections.
- [x] **Self-host pinned browser engines and verify offline startup** - Local
      hosting serves the pinned browser engines/addons without exposing
      dependency internals. Actual Chrome startup succeeds with external engine
      CDNs blocked; the complete 21-case menu suite and hosted current-map
      create/edit/save/reopen smoke pass. A Vite bundle remains a separate choice.

- [x] **Codebase-wide obsolete-code audit (reviewed findings integrated; OBSOLETE-AUDIT)** - Reviewed application, tooling and
      tests for unused or superseded implementations and commented-out code.
      Verify dynamic references and supported behavior before removing anything;
      retain code still in use and run targeted regression tests.
      Owner: [Obsolete-code audit session](agent-host-session://ahp-session/08d92644-6ff3-4526-8d11-d5216c03fd4e).
      First pass covered 822 JavaScript files, all three application stylesheets
      and HTML entry points. Findings were presented before edits and the user
      approved recording them here and beginning cleanup with rollback commits.
      Use an isolated branch/worktree, not a branch switch or shared-index commit
      in the other sessions' checkout. Revalidate references against that branch's
      baseline before removing code. Start with independent dice work; defer
      active menu/camera and Hearthfold/native-building areas. Mark each subtask
      In progress only while implementing or validating it, then Complete,
      Needs review or Blocked with evidence. Make small validated commits.
      The user selected a private checkpoint of the current working tree as the
      baseline, including existing uncommitted work. Label that snapshot separately
      from cleanup commits; leave the shared branch and index unchanged.
      Baseline checkpoint: `checkpoint/obsolete-audit-baseline-20261130`
      (`4120c72`). The snapshot was created with a private Git index; the shared
      branch, HEAD and staging entries were verified unchanged. This is a
      work-in-progress baseline, not a verified release. Publish the individual
      completed audit commits, never this checkpoint.
      The completed audit was integrated after shared snapshot `316b627` using
      individual cherry-picks, preserving their rollback boundaries and newer
      menu, centering and Hearthfold work. Original audit commits:
      `3d1e3db`, `c4afd4b`, `10e18ac`, `43dbf4c`, `6b2321e`, `516c3ab`,
      `e404409`, `a9c64f9`, `374d350`, `65c3c74`, `d66fb73`, `9901a01`.
      The private baseline itself was not merged. NPC work was excluded from
      that original release, then completed and integrated separately in
      `1573296` for PR #30; it is no longer an unfinished audit handoff.
  - [x] **Audit A0 - Record findings and coordinate ownership** - The findings
        below are recorded. The active menu/camera and resumed Hearthfold-building
        sessions have been notified; their work and live Git index stay untouched.
  - [x] **Audit A1 - Remove unused dice path and snap helpers** - Removed the
        unconsumed ricochet, random-waypoint and path-extension implementations in
        the former dice physics module and snapping helpers in
        [DiceAnimationScheduler.js](./src/systems/dice/DiceAnimationScheduler.js).
        Removed their orphaned cosmetic ground adjustment too; physical sampling,
        collision, calibration and actual settled-face reading are unchanged.
        Verified on the isolated branch: seven dice suites, 72 tests; lint,
        formatting and protocol type checks pass.
  - [x] **Audit A2 - Retire inert legacy sprite dragging** - Removed the unbound
        legacy sprite-drag module and its unnecessary [HTML script entry](./index.html).
        Verified on the isolated branch: the existing real-Chrome DM startup,
        native card-drag placement, transfer and campaign-reopen workflow passes.
  - [x] **Audit A3 - Remove seven unused private methods** - Removed two
        forwarding methods in [GameManager.js](./src/core/GameManager.js), four
        in [InteractionManager.js](./src/managers/InteractionManager.js), and the
        unused overlay-refresh method in
        [SidebarController.js](./src/ui/SidebarController.js). Underlying live
        initialization, picking and terrain helpers remain. The isolated audit's
        24 readiness/selection/input/settings checks pass; newer centering remains.
  - [x] **Audit A4 - Remove unused brush styling** - Removed the unconsumed
        highlight-style helpers, defaults and layer hint in
        [BrushCommon.js](./src/terrain/brush/BrushCommon.js). Existing brush-preview
        and overlay tests pass; current colors, sizing and footprint math remain.
  - [x] **Audit A5 - Remove unused terrain material fallback** - Removed the
        unused factory and fake-material fallback in
        [TerrainMaterialFactory.js](./src/scene/terrain/TerrainMaterialFactory.js).
        Construction-appearance and native floor-projection tests pass. The two
        public-floor fixture failures were separately corrected in Audit A14.
  - [x] **Audit A6 - Remove small unconsumed declarations** - Retained live
        physical-fall and layout logic while removing verified unused branches.
    - [x] **Unused landing thresholds and color helper** - Removed the three
          unconsumed thresholds in
          [MannequinConfig.js](./src/config/token-adapter/MannequinConfig.js)
          and the unused helper in [ColorUtils.js](./src/utils/color/ColorUtils.js).
          Existing color/falling-controller and native Slow Fall checks pass.
    - [x] **Stair-endpoint wrapper and dead private options** - Removed the
          uncalled wrapper and endpoint-only/first-match branches in
          [InteriorStairGeometry.js](./src/campaigns/InteriorStairGeometry.js).
          Active planning still enumerates complete layouts, checks both floors
          and retains collision filtering/global flight selection. The same 20
          planning, clearance, rotation, navigation and saved-layout cases pass
          before/after in the isolated audit.
  - [x] **Audit A7 - Prune retired construction-control styles** - Removed
        eight unused families from [styles.css](./src/ui/styles.css), preserving
        Show underground, construction/map labels and dynamic overview/access
        classes. Stylesheet gates and native browser menu/placement checks pass.
  - [x] **Audit A8 - Remove commented-out imports** - Deleted three disabled manager imports in
        [GameManager.js](./src/core/GameManager.js), including the removed
        GridRenderer reference. Actual dynamic manager wiring remains.
  - [x] **Audit A9 - Remove unused integration-test imports** - Removed only
        addPhysicalTerrain, addPointerView and the unused Three.js import from
        [BuildingCompounds.test.js](./tests/integration/ui/BuildingCompounds.test.js).
        Assertions and shared fixtures are unchanged. Targeted lint and the
        native floor-projection case pass. Audit A14 corrected the public-floor
        mocks separately without weakening their assertions.
  - [x] **Audit A10 - Reconcile retired Wall/Build UI expectations** - User
        chose to preserve the current physical-wall tool. Updated
        [UIControllerTerrainTools.test.js](./tests/unit/ui/UIControllerTerrainTools.test.js)
        for live selection, shortcuts, numeric-input guards, attachment and
        Undo/Redo. Integration also preserves the newer empty-retired-controls
        assertion; all six combined cases pass.
  - [x] **Audit A11 - Retire the dormant standalone player viewer** - Removed
        `PublishedMapViewer.js` and its five viewer-only tests. Player links
        already use the native shared client. Shared host publication, saved-data
        compatibility, physical visibility and authorized rendering remain.
        Eleven existing native-player/observer/revocation cases and real
        host-to-player startup pass in the isolated audit.
  - [x] **Audit A12 - Consolidate old renderer/view bridges** - Retired the
        duplicate Settings toggle script/binder and dead hybrid checkbox/stats
        branches. [Hybrid3DControls.js](./src/ui/controls/Hybrid3DControls.js)
        owns current-manager intent and accessible state synchronization.
        [HybridRenderToggle.js](./src/ui/controls/HybridRenderToggle.js) retains
        early 3D startup and explicit failure reporting. Late/replaced manager,
        rollback and actual Chrome lens/pose/zoom checks passed in the audit.
  - [x] **Audit A13 - Correct obsolete terrain conventions** - Updated
        [CONVENTIONS.md](./CONVENTIONS.md) on the isolated branch to match completed
        [ADR-0001](./docs/adr/ADR-0001-terrain-engine-event-seam.md) and the actual
        wiring-only coordinator. Deletion evidence now includes HTML, dynamic
        imports, registries, saved data and manual tools. Documentation only.
  - [x] **Audit A14 - Correct public-floor fixture inputs** - Corrected two mocks in
        [BuildingCompounds.test.js](./tests/integration/ui/BuildingCompounds.test.js).
        They omitted grid fields required by the existing map interface.
        No assertion was weakened or skipped and no production fallback was added.
        Independent helper checks: 34 focused tests and two native integration
        cases pass. Targeted lint/format, contract types and layering pass.
        Retain saved-campaign/geometry compatibility, active Hearthfold registries,
        shared cloud/player modules and manual authority/traversal test harnesses.
        The 105 export flags and static CSS candidates from the first pass are
        investigation inputs, not a mass-deletion list.
- [x] **Refresh stale regression fixtures** - Player movement expectations now
      include the existing dice color, and the terrain performance mesh stub
      supports logical-passage marker lookups. Both suites pass.
- [x] **Playwright browser acceptance tests** - Added a focused Playwright suite
      without replacing Jest. Cover real WebGL startup, DM/player sign-in,
      saving and recovery, EventSource reconnects, terrain editing, dice
      settlement, map traversal and independent participant views. Include
      multi-client coverage against the actual local host. The first isolated
      local-host smoke creates, renders and reopens a campaign with installed
      Chrome; CI retains failure traces. Expand scenarios incrementally rather
      than turning the full ten-client benchmark into a per-PR gate.
- [x] **Reviewed integration checkpoint and CI result reporting** -
      Committed/pushed the approved shared changes and completed obsolete-code
      audit after its private baseline, excluding the paused NPC implementation,
      private keys, raw source packs and campaign data. CI had last run on
      the November 23 pushed commit while newer work remained local. Added
      a final **CI result** job that rejects failed/cancelled/skipped prerequisite
      jobs and explicitly reports keyless hosted coverage limits.
      [Integration PR #29](https://github.com/sandeand001/TavernTable/pull/29)
      subsequently merged; current combined-release delivery is tracked in
      [PR #30](https://github.com/sandeand001/TavernTable/pull/30) and the open
      publication task above, not as unfinished PR #29 integration.
      The first combined full-suite run also reproduced three integration gaps:
      Jest discovered Playwright-only specs; non-Hearthfold rebuilding read
      unused spatial context; and a cavern color fixture mixed feet with terrain
      levels. Browser discovery now stays in Playwright, irrelevant opening
      analysis is avoided, and the fixture verifies cell-aligned physical color
      sampling. All 29 focused cases pass and actual discovery finds 335 Jest
      suites with no Playwright specs. Do not merge on an older green run.
      Hosted CI then exposed stale browser assumptions about wall-surround
      bounds and the removed legacy asset picker, plus a cloud fixture pinned
      to an archived SRD revision. The browser cases now verify the exact
      five-foot room with its one-foot wall surround and retained encrypted
      legacy-scene loading without restoring a retired picker. Cloud creation
      must match the current manifest's core revision, not an archived literal.
      The full unit gate reproduced six more integration issues. Fractional
      curved landings now retain ordinary adjacent-cell movement costs while
      physical navigation-point limits remain enforced. Shaft projections omit
      blockers wholly on the wrong side of the opening; doorway frames, scenery
      self-occlusion and mergeable terrain columns retain their physical shape.
      Clipping all blockers to the view cone caused cloud scenery/privacy and
      deep-shaft performance regressions and was replaced, not retained. Updated lazy
      compendium expansion, simplified map-control and geometry-revision fixtures;
      removed only the retired free-token-palette case, retaining current saved
      character creation/appearance/drag coverage. All 91 focused cases across
      the affected areas pass. The complete local unit gate passes 289 suites
      (4,996 passing cases, five explicit skips). Saved-player arrival tests now
      use the persisted character appearance while retaining receipt/race and
      retrieval assertions. Keyless legacy Dungeon/relief browser fixtures use
      the retained standard-profile API without restoring retired UI controls;
      real rendering, capacity rejection, player lighting, replacement, layout
      cycling and exact reopen checks remain. All three Dungeon/light browser
      cases, 68 visibility/arrival checks and all 25 cloud participant projections
      pass locally. The 128-floor rope projection takes about 1.4 seconds against
      the unchanged six-second limit. Full current-revision CI remains the merge gate.
      Trusted browser CI now uses the owner-configured private
      `TAVERNTABLE_HEARTHFOLD_KEY` Actions secret rather than synthetic artwork.
      Only the secret's presence is verified through GitHub metadata. The
      validated temporary keyring stays outside the checkout, network traces
      are disabled for real-key browser runs, and cleanup precedes failure
      artifact upload. Fork PRs receive no artwork key and cannot produce a
      full success without trusted-branch validation. The synthetic-host
      experiment was removed. Current planner checks retain scrollable controls
      within the dialog and verify the last control is reachable at all four
      viewport sizes; manual Dungeon rendering expects the real Hearthfold wall.
      Real-artwork acceptance also retains portal travel through the visible
      scene markers rather than retired menu buttons. Portal editors are bounded
      and scrollable, circular-wall clicks avoid the diagonal side tie, and
      legacy construction/manual-room fixtures no longer request retired source
      pickers or enable unfinished automatic-building UI. All 14 focused
      portal/planner/native-room cases pass with the real encrypted assets.
      Non-default elevation edits also reproduced a physical-scale drift:
      generation used an intermediate smoothed unit and later synchronization
      moved rendered openings away from their collision frames. Explicit edits
      now settle the physical unit immediately, while saved-map scale restoration
      remains unchanged. The new regression and 23 coupled unit cases pass;
      both real cave seeds pass framing, terrain interaction and persistence.
      Cave dragging uses the current saved-character cards, sharing their tested
      creation/drag helper instead of retaining the retired free-token palette.
      Village asset preparation now settles all sibling model requests before
      surfacing a failed texture, preventing an immediate retry from observing
      half-failed cache entries. The regression and all 31 construction contracts
      pass; the real missing-texture case rejects without changing the map and
      then retries successfully. Live-client fixtures wait for canonical host
      acknowledgements, use legal spell origins and current access/map controls,
      while legacy grid/network/tree compatibility remains covered through its
      supported APIs rather than restoring retired UI.
      The complete local real-artwork run reached 136/138 passing; the remaining
      two legacy fixtures now await save readiness and use the retained removal
      API. Hosted font overflow is reproduced with wider text and fixed by
      wrapping inspector action rows without relaxing fit bounds. Multi-client
      checks activate the observed UI and await terminal command/visual
      checkpoints before comparing canonical revisions. Heavy initial model
      restoration and layout regeneration have explicit bounded wait budgets,
      separate from ordinary control-action deadlines.
- [x] **Align tests with current application operation** -
      Retire obsolete coverage rather than maintaining it through hidden APIs.
      Removed 34 browser cases for retired Classic/Pure Poly scenery, standalone
      cave/Village/Dungeon generation, disabled automatic building layouts,
      retired manual placeable tools and retired-biome visual preservation.
      Removed their unused helpers, the manual tree/removal unit suites,
      retired standalone-cavern unit/integration workflows, Classic Hearthfold
      terrace contracts and Pure Poly source-selection/generation assertions.
      The useful shared-door marker regression now uses current planned rooms.
      Construction and biome-policy fixtures now exercise current Hearthfold
      assets; selectable-variant checks no longer generate hidden biomes.
      Current planned rooms, native buildings, furnishing, windows, character
      menus, movement, portals, privacy, terrain editing, water and persistence
      remain covered. Shared player startup waits for the finished application,
      and the existing all-biome scenery matrix is split by family without
      dropping its current variants. Heavy Underground variants are independently
      scheduled rather than sharing a six-minute multi-generation deadline.
      The existing CI-only half-pixel-ratio profile now applies consistently to
      host and player contexts, preserving the CSS viewport and all geometry,
      layout and fixed-size pixel assertions. Functional CPU-rendering CI omits
      untested shadow maps; normal desktop rendering is unchanged. Initial player
      opening and saved-host checks without explicit scene-specific budgets use
      the dedicated 120-second CI model budget, with host focus restored before
      reopening. Existing scene-specific budgets and the ordinary default
      30-second action deadline remain unchanged. The 45 real-asset integration
      files are partitioned into two isolated serial shards (23 + 22, verified
      with no overlap or omissions) rather than one 44.7-minute serial job; both
      remain required.
      Current versioned loaders, protocol
      rejection and supported 2014/2024 rules are not obsolete visual workflows.
      Fixed replacement carrying stale scenery-owner indices into cleared room
      data; the existing regression now reproduces it with current native plans.
      DM travel bookkeeping is saved before the next player action. The Scree
      fixture uses the normal 25-square map to provide supported sites for the
      current authored rock footprints, without relaxing density or grounding
      assertions. Complete desktop acceptance passed with the real encrypted
      assets before the CI workload partition, and 588 focused retained unit
      checks pass. The same browser coverage now registers as 120 independently
      scheduled cases instead of 116. Full exact-head CI
      was required for PR #29, which subsequently merged into `7f4b9fe`.
      PR #30 also merged (`4295a43`), as recorded above.
      A software-WebGL cross-check also exposed an old hardware-only assumption:
      scene checks treated the supported renderer-fallback warning as an
      application failure. Only that exact severity/category/context/message is
      allowed; every unexpected warning and error remains a failure. The cottage
      uses the same diagnostic helper rather than a separate raw warning check.
- [x] **Enforce the CI result through repository branch rules (owner policy approved)** -
      Main requires pull requests, an up-to-date branch and the **CI result**
      check from the GitHub Actions app, including for administrators. No reviewer
      approval is required. Force pushes and deletion are blocked. This applies
      repository-wide without per-session setup.
- [x] **Incremental type safety for shared contracts** - Started with `checkJs`
      and JSDoc or targeted TypeScript modules at persistence, protocol and
      command seams. Type scene, command, receipt and snapshot contracts first;
      do not require a whole-project rewrite or weaken runtime validation.
      The initial opt-in gate checks command, public-player, owner, and cloud
      protocol files. Their existing runtime validation remains authoritative.
- [ ] **Bundled frontend delivery with Vite** - Evaluate Vite as a development
      and production delivery tool while retaining vanilla JavaScript and the
      Three.js/cannon-es runtime. Bundle pinned dependencies instead of loading
      them from jsDelivr, provide local development refresh, hash production
      assets and wire the output into local and cloud hosting. Deferred:
      self-hosted pinned dependencies and offline startup are already proved
      above; Vite bundling, development refresh and any delivery migration still
      need their own decision and validation. Vite is not expected to fix
      gameplay-frame latency.
- [x] **Explicit runtime and tooling versions** - Declared the supported Node and
      npm versions in package metadata and a local version file. Keep tooling
      upgrades such as ESLint or Babel separate, compatibility-checked changes
      rather than coupling them to unrelated feature work. CI now reads Node from
      `.nvmrc`, while `packageManager` and `engines` pin npm and the supported Node
      major.

---

## Deferred Platform Work

- Desktop packaging and broader managed cloud availability remain deferred.
  Local disk-backed hosting and the private cloud pilot are available; the
  remaining production rollout is tracked above. A later desktop package
  should reuse the same host/session modules and game-state implementation.
- Procedural biome shader painting remains a future enhancement under ADR-0001.
