# TavernTable domain context

- **Scene**: the active board, terrain, placed tokens and camera state.
  Campaign autosave preserves committed scene checkpoints, not unfinished
  terrain previews, routes or animation frames.
- **Terrain editing colors**: temporary elevation visualization while Terrain
  Mode is active. Leaving the mode restores normal/biome colors without
  discarding edited heights.
- **Terrain wall**: a dragged rectangle of edited terrain, previewed and committed
  on release. Filled changes the whole area; Outline changes only its one-cell-wide
  perimeter. Single-row/column drags remain lines. Its target top
  elevation is absolute and exact, raising or cutting cells, including below
  zero for trenches. It is not a
  separate building object and uses ordinary terrain traversal.
- **Terrain owner**: TerrainEngine holds the authoritative heightfield, tool,
  brush and biome state. Live editing, game height queries, resizing and campaign
  capture/restore use its public interface. TerrainCoordinator wires the input
  and 3D scene adapters; it does not hold a parallel height store.
- **Terrain edit**: a complete, release-to-apply height gesture. Previews do not
  change gameplay support or saved heights. Escape, blur, leaving the canvas,
  changing tools or brush size, and leaving Terrain Mode cancel the preview.
  Wall height and fill style can update a pending rectangle without committing it.
- **Map pan chord**: Space + left-drag gives the camera priority over terrain,
  placement and construction input. A canvas grab can claim Space already held
  after using a UI control, without stealing the control's normal keyboard input.
  Cancel unfinished strokes/drags, retain the selected tool and restore its cursor
  when the pan ends.
- **Terrain history**: session-local Undo/Redo for the last 100 committed height
  or geometry edits, including Reset Terrain heights. A whole gesture is one edit. New committed
  edits replace the redo branch; canceled previews and no-op edits do not.
  Loading, resizing or generating a map clears this history. It does not undo
  placeable removal, dice rolls, character actions or movement.
- **Creature token**: one logical gameplay instance with a stable ID, grid/world
  position, facing, movement settings and character-sheet tab.
- **Difficult ground**: sparse `terrain.difficultTerrain` five-foot cells are
  explicit DM paint, not inferred biome/scenery. Reviewed newly cast spell areas
  carry `difficultTerrain: true` and remain source-owned effects, never destructive
  map paint. Their boolean union adds one foot per ground foot, additive to
  crawling. Physical routes split lines/cubics at price boundaries; grid routes
  price entered cells and retain legacy wall navigation. Spell coverage is
  restricted to its targeted map/location. Expiry, concentration, ending and Undo
  remove only the owning source. Unreviewed/conditional effects, partial changes,
  cross-area propagation and remaining movement-feature exceptions are manual
  unless explicitly authored. Floor paint affects ground travel only; spell
  volumes are shared by wall, flight and water/earth routes. Manual ropes retain
  their existing transfer policy.
  Campaign effect geometry declares `areaSpace: 'campaign-feet'`; legacy local-unit
  effects scale once during world upgrade. Map-bound terrain effects can reference
  only the implicit `map-main` on legacy scenes. Public owned-token state carries
  only validated map-local `{id, area}` cost sources, not private effect records.
  Navigation, host validation and geometry-only worker snapshots use the same
  compiled query. Worker keys include temporary area geometry, not only permanent
  geometry revisions. Saved paint stays outside the CSG geometry version.
- **Physical movement (walking/flight preview)**: available movement pays fractional feet
  along approved routes: supported natural curves when walking and measured
  3D line segments when flying. The existing 1e-7-foot budget tolerance treats
  numerical remaining-allowance residue as exhausted without rounding the
  saved spent-distance ledger. Cubic walking uses analytic tangents for timing;
  finite differences on microscopic clipped paths can create spurious heading
  changes and long-lived movement reservations. The grid remains
  a measurement/authoring aid, not a destination boundary. The unfilled reachable
  area uses the same routed costs; it is render-only, not movement authority or
  a traversal-line preview. Its worker uses an immutable terrain/topology snapshot
  and returns only completed perimeter coordinates, never permissions or actor state.
  The last complete perimeter stays visible until its replacement is ready;
  unfinished worker fragments must not be drawn. Adaptive neighbors preserve
  both sampled states at shared crossings rather than joining endpoints across
  untested space. Bound immutable spatial-candidate caches, preserve independent
  result arrays, and never round support coordinates to improve timing.
  Continuous floor contours use conservative physical support bounds, not
  navigation-seed extents: affordable exact connectors can reach beyond the seeds.
  A flat-topped polyhedron with angled vertical sides remains flat support;
  sloping upward faces retain curved-surface handling.
  Between interpolated risers it uses the next supported stopping point with
  that step's remaining cost reserved; the live spent-distance ledger stays
  continuous. Complete indoor contours must visibly update during movement,
  not merely queue new worker requests. Ground clearance rejects obstacles in
  the body band shared by every permitted step-up before clipping support;
  exact axis-aligned support cells do not need polygon clipping.
  Destinations exclude each other creature's own footprint at its actual
  fractional position: 5 by 5 feet for Medium, extending 2.5 feet from its centre.
  Do not inflate this exclusion by the moving creature's tactical space.
  Preserve sharp excluded corners; contour interpolation must not cut across them.
  Perimeters reject impossible standing positions before routed-cost searches,
  while retaining supported incremental departures from existing overlaps.
  Physical body/scenery clearance remains separate.
  Walking, physical connections, window/wall climbing and logical landings share
  [creatureOccupancyRadius](./src/entities/creatures/TokenMovement.js) for other
  creatures' rule-sized space. Account for the moving body's existing sweep
  rather than deriving occupied space from rendered height or adding its own
  tactical footprint. Keep at least the blocker's physical body width.
  Physical ground/flight clearance uses the declared token size and the shared
  [creatureBodyDimensions](./src/entities/creatures/TokenMovement.js) height/width
  policy already used for windows and climbing, not tactical space or rendered
  mesh bounds. Accepted ranges, curved walking, live sweeps, host validation and
  worker outlines carry matching body height/radius. Occupied-space bounds subtract
  the mover's physical width, retaining the blocker's rule-sized exclusion rather
  than inflating it for a larger mover. Flight/worker geometry cache keys include
  mover size; new queries refresh clearance without relocating saved actors.
  Legacy grid clearance keeps its existing defaults. Standing dimensions remain
  declared-size policy; native prone/crawl, crouch and swim heights use trusted,
  build-time appearance measurements, not client-provided mesh bounds. Width and
  creature size do not shrink when posture changes. Optional authored modifiers
  apply the validated bonus and multiplier once to each existing movement speed;
  bonuses do not invent missing Fly, Climb, Swim or Burrow abilities.
  Existing overlaps may separate incrementally without automatic relocation,
  deeper overlap or travel through the other creature.
  Flight contours describe the current-altitude horizontal reach and project onto
  physical support below; clear air yields a circle, not a grid square.
  The version-1 `walking` save/wire key is retained for compatibility and selects
  this measurement profile for walking and flight.
  A reserved route is not distance already travelled: combat-triggered guide
  refreshes wait for the next frame, after the movement playback job is installed.
  Native stair routes retain intermediate tread checkpoints even below five feet
  of allowance. A supported same-map tread click uses precise walking, not a
  whole-connection confirmation. Saved supported ground stops continue only on a
  new request. Physical stair-connection clicks continue from that pose, measure
  only the remaining 3D flight, and clip to supported treads without returning to
  the entrance or offering the legacy whole-flight price. Walking is presented
  before the committed floor ownership/view changes when ascending. Selecting
  the highest native tread or landing completes the upstairs handoff, even outside
  the legacy hit marker. Base-floor and intermediate-tread clicks remain ordinary
  walking destinations. Native ground-layer landings retain their stair identity.
  Beginning descent switches to the lower view and stops on its top supported
  tread with the remaining range; further descent requires a new destination.
  Gait time and animation weight continue across physical tread checkpoints.
  Queued stair redirects retain the original walking allowance.
  Existing owner-side physical wall climbing charges measured 3D segment distance,
  including its climbing multiplier, without five-foot rounding. Exact ground
  approaches and safe-hold redirects share that profile. Partial wall grips remain
  validated saved poses and resume only on a new request. A mantle and its supported
  landing must be affordable together. Grid climbing keeps its historical pricing.
  Outdoor wall/parapet access propagates the selected measurement profile into
  its approach search. A physical climb approach must not label a vertical jump
  beyond the normal step limit as walking; require a separate climb/fall instead.
  Native curved gatehouse roof decks use measured convex floor prisms, not
  rectangular bounding-box support. Existing saved CSG is not regenerated silently.
  [updateHearthfoldCityGatehouseRoofSupport](./src/campaigns/HearthfoldCityCommerceReview.js)
  restores only missing native deck components before owned operations, preserving
  later hatch/manual cuts, actors, camera, gate state and other saved scene data.
  The explicit native-roof upgrade keeps the old enlarged roof as a reference and
  refuses to strand an actor there. The real outdoor roof gets two stair hatches,
  three walk-through control-room doors and solid parapets. The selection ring and
  range contour clear the rendered stone skin only on its patrol deck and vault
  supports. World positions, movement cost and normal depth occlusion are unchanged.
  Owner-side physical floor clicks fall back from typed unsupported-walking
  outcomes to same-map climbing. Short solid/heightfield ledges use partial
  authored short-climb timing; full descents reverse mount/recovery before the
  continuous downward wall cycle. Supported recovery feet reuse the same
  grounded clip and validated toe anchor as accepted ladder landings.
  A controlled descent resolves the coping's real supported height and keeps the
  recovery root at its outside edge so the planted toe stays on stone. Descend
  beside a validated ground-entry column, then walk to the requested floor point;
  projecting that point across curved facets must not produce an unconfirmed
  damaging drop. Legal approach steps are not flat walking curves. An in-place
  release from a supported ground-level grip preserves facing.
  At a projecting crown, the hands can use the recessed tower face only when the
  extended grip is on solid stone and the body clears the coping. Moving out to
  that grip is paid climbing; a short allowance leaves a valid partial hold.
  A click on a low authored wall uses its supported crown for the short mantle,
  even when the face is too short for a hanging pose. Recovery uses the exact
  physical support height, not the rounded intersection from the render mesh.
  The mantle carries its pose into recovery and eases onto the toe's correctly
  rotated support anchor before locking it; the final grounded pose is unchanged.
  A grounded Physical click that would leave a ledge offers Climb down or Fall
  before moving, including in Run mode. Ordinary supported steps and stairs
  remain direct. Falling charges only the grounded approach and action of stepping
  out, not vertical distance. The host checks a player's explicit choice and
  resolves normal damage at the first legal lower support. Explicit Step off
  inside/outside actions remain available at authored crowns.
  An approved Step off plays an upright approach and an airborne descent; the
  committed Prone pose is presented only on the supported landing.
  Ground approach/landing portions use the shared difficult-terrain query, never
  applying ground-column difficulty to vertical wall height. Stop before an
  unaffordable mandatory mount or on a valid fractional grip. Safe same-height or
  upward physical floor clicks while held remain direct. A lower floor click
  from a wall/window hold retains the Climb down / Drop choice, including when
  climbing movement is exhausted. Drop costs no movement and retains normal fall
  damage/landing rules; a moving descent releases at its next validated grip,
  charging the climb actually completed. Any walking after landing is priced
  normally. Surface-climb prices and Drop fall heights display the nearest whole
  foot without rounding plans, eligibility, spent movement or fall damage.
- **Squeezing**: an explicit per-token `movement.squeezing` choice, not automatic
  routing. It uses one size smaller tactical space and the native crouch loop.
  Prone retains crawl presentation and its measured body clearance. 2014
  squeezing adds a separate movement foot and applies attack/Dexterity-save
  disadvantage plus advantage against the squeezing target. 2024 squeezing is
  non-stacking difficult terrain, without importing 2014 combat penalties.
  Explicit terrain-ignore modifiers apply to that classification. Standing and
  releasing Squeeze require clear, supported body space before spending movement
  or changing conditions; they never relocate the gameplay anchor.
- **Movement media**: optional map-owned `terrain.movementMedia` water and
  diggable-earth boxes, authored in feet through Terrain View. Native hydrological
  biomes also supply water above negative-height beds at surface zero.
  Decorative water models grant no movement authority. Water occupies existing
  clear volume; authoring does not excavate. Diggable regions authorize only
  filled native earth, not air pockets or authored walls/rock.
  Physical ground/air movement cannot bypass deep water's swimming requirement.
  `swim` and `burrow` are independent saved poses, never disguised flight flags.
  Their world anchor remains the body's bottom, as for other travel modes.
  Swimming supports surface and underwater 3D movement, using native Quaternius
  loops and declared Swim speed with ordinary swimming fallback. Burrow requires
  its own ability and uses crawl presentation with an explicit surface marker;
  it never carves a tunnel or changes map geometry. Entry, depth, travel and
  supported exit share exact costs, one spent ledger and Dash across modes.
  Entry/exit finish at an affordable safe pose, and saved routes never replay.
  The host validates public movement; withheld private earth/lower-water geometry
  is not re-inferred by player presentation. A burrowing observer sees only its
  own marker, not hidden creatures, rooms or private underground contours.
  Authored water surfaces remain transparent and do not intercept floor picking.
- **Native locomotion data**: the bounded `UAL1-Locomotion.glb` subset contains
  the already-owned CC0 Quaternius Standard crouch/swim loops. Its deterministic
  builder records source/output hashes and provenance. Posture and cover
  measurements regenerate/check from native skins, including protected owned
  appearances; keys remain local and are never shipped as gameplay data.
  Drop labels identify actual height to the supported landing, not the zero
  movement charge; the tooltip explains that falling costs no movement.
  An unavailable landing stays explicitly disabled, never a claimed zero-foot fall.
  Cross-area transfers and damaging
  gaps retain explicit choice. Gap-free same-wall detours may be
  selected with `avoidGapDrops`, with their actual distance charged.
  Native cellar ladders use a distinct validated grip reference with `connectionId`
  and `targetEnd`, backed by enabled connection geometry, actual rail contact and
  body clearance. Ground approaches and remaining climbing distances stay
  fractional; unsupported upper entry/exit portions cannot be saved as stops.
  Ground approaches follow supported floor around the opening to the actual
  ladder-side rim. They must not mount from whichever hatch side is closest to
  the creature. The same rail-derived, full-footprint supported rim is the
  dismount destination; saved opposite-side markers do not override the geometry.
  Newly authored cellar ladders put their upper exit beyond the rails as well.
  The unsupported connection between this ladder-side rim and the
  rail-backed hold is mounting/climbing, including its lateral cost, never a
  walking segment. Ladder-specific visual alignment keeps the supporting hand
  at the physical climbing face without changing movement authority or saved
  world coordinates. Ascent presents the upper floor at the top of the shaft
  before the lateral step-out, continuing the same authored mounting clip in
  destination coordinates. Recovery anchors an actually supported foot and
  releases ladder-hand alignment. These presentation stages share one atomic
  travel transaction and movement charge. Ladder labels alone round to the
  nearest whole foot; plans, eligibility and saved spending stay fractional.
  A partial descending grip is owned by the lower room;
  its view/focus and up/down controls remain available there.
  When an exterior cellar excavation proxy and its authored interior floor
  describe the same physical landing, the interior owns that landing. Ordinary
  same-height support retains its existing current-map preference.
  A saved ladder grip never replays a route: explicit up/down traversal continues
  from its current height, including after reload or another turn. Existing player
  traversal uses the same host planner; public attachment validation retains the
  connection references, without weakening host checks or map-view privacy.
  Finish the hold before selecting grid measurement. Other ladder fixtures
  and new generic player wall-climbing commands are not supplied by this slice.
  Rope passages use instant, door-like transfers until a dedicated rope-climbing
  animation is supported. Their movement cost is deliberately manual in both
  measurement profiles: traversal neither spends nor refreshes movement, and the
  confirmation explicitly labels the manual cost. Preserve normal approach,
  landing, occupancy and host-authorization checks; do not substitute a wall-climb
  animation or invent a saved rope hold.
  Rope interaction targets the actual fixture body, its ground base and the
  upper shaft opening, not only the abstract floor access marker. Public assets
  may include `ropeVolumeId` only for an existing additive volume in that same
  authorized map and access cell; never publish the other floor's binding.
  Hit targets remain render-only and retain terrain and creature occlusion.
  Physical level-floor planning, playback and stair checkpoints share the walker's
  supported step-edge foot clearance. An adjacent legal riser is not a full-body wall;
  raised-body headroom, real walls, unsupported floor and scenery still block.
  Native exterior treads keep
  their navigation anchors and picking precedence over door targets; a short
  riser selects its supported tread rather than a wall climb. Riser probes must
  remain inside the active board's geometry bounds.
  Physical furniture endpoints use exact floor positions, not shared grid cells.
  Only the selected arrival and departing furniture colliders are exempted from
  navigation; other scenery and creature blockers remain. Finish getting up
  before planning from the actual standing pose, retaining the departed
  furniture context. A rejected departure restores the saved resting pose.
  Furniture search uses the exact selected floor anchor as its goal; do not
  reject an affordable route because a grid-centre candidate costs more.
  Standing beside a chair must not automatically reseat.
  Other connection costs and broader ladder/climb holds remain pending.
  Explicit connection/climb traversal and other rule ranges remain separate migrations.
- **Creature interaction**: a short left-click selects a creature and opens its
  radial menu; right-click also opens the menu. Left-drag turns an idle creature
  without opening a menu, while right-drag retains camera orbit.
- **Tactical token view**: a camera-driven rendering substitution, not a new
  gameplay instance. Enter at 80 degrees above ground; leave below 78 degrees.
  Circular name/portrait tokens retain the creature's position, selection and
  movement while its original model and animation state remain available.
- **DM tactical overview**: overhead markers show canonical creatures on the
  displayed map and directly above/below its physical footprint, including
  roof/floor-occluded interiors, not unrelated campaign locations. Screen-space
  offsets and leader lines separate stacked floors; labels use structure and
  floor/level metadata. Focus links open the creature's map and center its camera
  without moving or copying gameplay instances.
- **Player physical sight**: published creature rows are filtered on the host
  from one active assigned creature, never the camera or combined party.
  Preserve published-map authorization and physical terrain/wall/floor/opening
  occlusion. Saved opaque tree/rock bounds add sight blockers without treating
  leaves as solids; legacy asset maps need a DM capture before publication.
  Closed doors conceal room geometry as well as creatures; open connections
  reveal only physically visible surfaces. Darkness, invisibility and other
  extended vision effects remain deferred.
- **Campaign**: a named, host-persisted workspace with an explicitly chosen,
  immutable 2014 or 2024 ruleset. Startup offers Create/Open rather than silently
  resuming. Saved scenes contain either a legacy board or a connected map
  collection, never a separate campaign per floor. Switching campaigns flushes
  acknowledged changes; reopening restores terrain, creatures/links, camera and
  committed combat/history instead of starting another campaign's scene.
- **Campaign-owned character**: a character belongs to exactly one campaign.
  Reuse is an explicit same-ruleset copy/import, not a global shared library.
  Character, rest, custom-ability and layout changes must commit atomically before
  the UI reports success or combat spends its in-memory costs.
- **Saved scene checkpoint**: plain versioned campaign data, never renderer objects,
  promises or in-flight animation frames. Actual saved-state changes schedule
  routine autosave after two quiet seconds, with a ten-second maximum wait.
  Short moves save at completion; long moves also save their last safe position
  and matching movement costs at that deadline, never at every waypoint.
  Safe ground steps and wall/ledge holds remain in memory for interruption/rollback;
  Off-map creature checkpoints validate support against that creature's own map
  geometry and physical tile scale, never the displayed board.
  restoring a checkpoint never replays its unfinished route. Atomic
  character/resource/fall transactions still include their safe scene and cost.
  Finite-floor maps retain an explicit geometry snapshot even with no volume
  edits, so cellar access survives capture, focus changes and reopening.
  Completed per-character rolls and turn
  budgets resume; unfinished rolls/routes are not replayed. Undo receipts and open
  sheet windows remain session-local. A creature's linked character and sheet tab
  share its name.
- **Local campaign host**: a loopback-only Node 24.15+ process serving the app and
  persisting campaigns in SQLite outside browser profiles and the served project.
  A successful save receipt follows a committed disk transaction with full
  synchronous durability. Chrome and VS Code share the host's data directory;
  renderer objects, catalog caches and unfinished animations are not saved.
  Host failure never silently falls back to IndexedDB. Authenticated DM/player
  sessions require same-origin cookie identity and a session-specific CSRF
  credential for writes. Players receive assigned sheets, authorized location
  views and host-validated gameplay/nearby-door commands, never arbitrary scene writes.
  Standard development commands enable direct-loopback-only `--dev`: the DM
  workspace opens without creating or asking for a host key. Public origins and
  production cannot enable that mode; hosted Firebase authentication is unchanged.
  Reload after a host restart; development reconnects automatically, while secured
  hosts require sign-in again. Runtime authority is host or explicit cloud storage,
  never browser-only campaigns or automatic IndexedDB fallback. Tests inject
  lightweight stores through the workspace constructor; browser catalogs, artwork
  and private participant caches remain separate. JSON backup import/export remains
  supported. Agent-created browser tabs may have in-memory storage;
  flushing such a profile does not make it survive an editor restart.
- **Hosted account (development sign-in/linking verified; hosting pending)**: Google and
  Firebase-managed email/password are supported sign-in choices. Password
  accounts require verified email for campaign use and password recovery.
  Proven linking keeps sign-in methods on one Firebase UID without splitting
  campaign ownership or assignments; matching names/emails do not prove access.
  Linking requires fresh, single-use current-provider proof and supports explicit
  same-account refresh after uncertainty. A confirmed linked provider is distinct
  from pending email re-verification; Firebase may clear that flag when adding
  password sign-in, and campaign eligibility still requires verified email.
  Initial application participation defaults to invitation/approval controlled;
  an explicitly configured public mode permits verified self-service.
- **Verified cloud principal (development backend/browser implemented)**: backend-verified
  Firebase UID, verification and application-eligibility outcomes. Campaign
  ownership/member access is resolved separately, never inferred from names,
  email text or a global DM claim.
  The account route checks current server-owned eligibility. Pilot mode requires
  approval; opt-in public mode permits verified accounts unless explicitly
  disabled. Local cookie/key credentials are not accepted as cloud identity.
  Owner metadata is separate from membership/live-game permissions, not an
  implied global privilege.
- **Private cloud campaign (development backend/browser implemented)**: canonical
  metadata is owned by a verified UID. Protected create/list/open routes deny
  unrelated UIDs. Firestore transactions recheck the configured eligibility;
  creation publishes its initial head and UID-scoped command receipt atomically.
  Private scene/character saves and coordinated reads are implemented in the
  development backend and explicit cloud workspace. The rendered M1 development
  gate is verified; joined gameplay, live games and hosted rollout remain gated.
- **Protected model**: an optional self-contained GLB encrypted for browser
  delivery. A current owner or joined member obtains its versioned key from the
  cloud API after identity, eligibility and access-generation checks. Source
  models and keyrings remain outside the served checkout. Rendering decrypts
  locally, so protection deters casual extraction rather than preventing it.
- **Cloud campaign settings (M2 development slice verified)**: owner-only
  settings reads return a captured head generation with canonical metadata.
  Updates reuse the existing name/source domain rules, preserve edition and
  version pins, and publish head, receipt and compact change together. Source
  choices retain the local character-revision semantics and exact character/
  scene bytes; an initially empty character snapshot gets a real immutable
  reference when its revision advances. The client requires the captured
  settings snapshot and verifies the predicted metadata before acknowledging.
  Source controls appear only in Owned campaigns, not Joined entries.
- **Portable cloud campaign file (M2 development slice verified)**: complete
  versioned campaign JSON is owner-only on export and imports as a fresh private
  authority, never over the source. Character IDs/rows, images, edition/source
  pins and exact scene data survive; imported owner/role/key claims are ignored.
  The approved cloud file limit is 128,000,000 UTF-8 bytes, independently of
  unchanged scene/record/image/object limits and legacy local import defaults.
  UID-bound immutable one-MiB parts and a durable intent claim keep retries on
  one import. No active head exists until campaign slot, head, receipt, change
  and completed journal publish together. Failed imports retain only private,
  charged staging for later cleanup. Exports stream complete bytes without
  allocating new Storage objects; the client verifies declared size/SHA-256.
  Large previews are explicitly omitted, not truncated downloads. Pending file
  bytes remain memory-only, not an offline upload queue. Rolling history and
  restore-as-copy use that same validated complete-file format.
- **Independent cloud backup (M2 development slice verified)**:
  a private, immutable, standalone complete JSON file, not just canonical
  snapshot references or an import envelope. Owner-only history retains twenty
  points ordered by captured canonical generation/time, not upload completion.
  Current quota-ledger validation precedes any new intent claim. Empty new
  accounts initialize directly; owned data without a valid ledger fails closed
  rather than reconstructing pre-quota storage. A UID-bound claim, captured
  source job and durable receipt keep manual retries on their original point.
  Due/error/pending work survives process loss and runs in bounded owner or
  currently authorized assigned-sheet requests after natural wake, never a
  permanent backend timer. Member-triggered work uses the canonical owner's
  private resource context and never delivers backup files/status to the member.
  Unchanged content skips
  automatic copies; explicit backup can force a point. Late older completion
  cannot move the automatic baseline backwards or hide newer pending state.
  Primary-save acknowledgements and canonical retry state stay independent of
  backup failures. Explicit workspace exit flushes primary data before requesting
  a final changed-state point; a backup-only error is reported without blocking
  sign-out. Live-session pause/end now reuses this seam through an atomically
  captured final-source job and bounded natural-request work.
  Large file IO shares one process-wide slot with export/import finalization.
  Retired/staged bytes stay conservatively charged through fenced cleanup;
  history retirement is not an optimistic storage refund.
- **Cloud restore copy (M2 development slice verified)**: an owner reads a
  retained, integrity-checked complete file and reuses the bounded import-as-copy
  path. A fresh server target/owner and new private object prefix are published;
  original character IDs/rows, images, edition/source pins, topology and committed
  resources survive. Seats, assignments, invitation proofs and imported authority
  are not copied. The source head, records, images, history and access remain
  unchanged. An uncertain restore keeps its original import caller/ID until
  receipt recovery, never a second privileged importer or in-place overwrite.
  Joined/unrelated accounts cannot read the owner file to begin a restore.
- **Selected private rehearsal (M5-01 through M5-05 verified; no production cutover)**:
  the owner delegated selecting one original testing campaign for the existing
  pilot. Independent trusted-host/read-only exports preserve the originals.
  Actual verified-Google-owner import and a separate export/import verification
  copy retain all eight sheets, eight actors, 42 maps and 116 connections,
  except fresh campaign/revision/time metadata. Two approved disposable
  returning accounts keep their new UID-bound seats and original 4 + 2 assigned
  records through managed sign-out/sign-in. Legacy keys/invitations/ownership
  are never migrated as authority. Private copies and fixture identities are
  tracked separately; full gameplay/session rehearsal and production/cutover
  approvals remain gated.
- **Participant projection source**: private server-only native geometry belongs
  to one exact canonical snapshot, not an account's cached authority. Weak source
  identity, complete captured-content and catalog/ruleset checks prevent stale
  reuse; bounded render views include their full assignment/observer/map/arrival
  inputs. Every participant still passes fresh access/head checks, and sheets,
  image slots, transient Undo and public gameplay remain separately projected.
  Reuse the current observer's server-derived sight only for that same actor;
  other controlled actors and actual commands retain their own physical queries.
  Native query maps are immutable snapshots; editable map copies and replacement
  checkpoints keep their existing behavior. Query-world forks retain compiled
  immutable terrain only for byte-identical maps while rebuilding fresh actors,
  combat and permission-filtered views; edits and transforms invalidate reuse,
  and mutable geometry operations remain independent. Unpublished geometry edits
  never enter a new canonical query fork. Immutable location obstacles are
  revision-checked; explicit preview geometry bypasses their snapshot cache.
  Public artwork reuse is bounded to eight graphs/eight MiB and requires exact
  map, connection and location content plus the current visible-map selection.
  Actor poses and access still refresh independently. Only fully validated,
  deeply frozen public asset graphs receive structural-validation certification;
  a merely frozen or previously valid mutable input never skips validation.
  Certification is not authorization. Receipt budgets use native
  combat/location state without rebuilding geometry merely to format a receipt;
  intermediate physical route conversions still use the native world.
  Sight rays reject only solids wholly outside their vertical segment span
  before the existing exact convex tests; boundary hits and true floor/ceiling
  occlusion remain unchanged.
  Live motion filtering shares the same exact captured query world and immutable
  map snapshots instead of rebuilding a private world for every recipient.
  Current per-view route visibility and final access/head checks still run
  separately; this reuse never publishes old movement on a rejoin.
  Authorization helpers may retain the head and seat already read within that
  same Firestore transaction. Public grant/live-admission projections exclude
  this private context. Every later authorization transaction and retry reads
  current eligibility, membership, epoch and head again; this is not a
  cross-request permission cache.
  This is measured CPU reuse, not an
  offline authority, historical-animation cache or relaxed admission limit.
- **Private cloud images (M2 development slice verified)**: preserve canonical
  embedded image rows while finalizing immutable, hash-addressed private bytes.
  Current JPEG/PNG/WebP files use bounded HTTP uploads and exact-byte delivery.
  Image headers and full raster contents obey the selected 16,000,000-pixel/
  8192-side limit; stored bytes are not silently resized. Participant manifests
  expose only current assigned-character IDs/fields and verified references,
  never embedded data, hidden names, bearer credentials or signed URLs. Delivery
  rechecks current UID/seat/generation after Storage work. Map/NPC asset grants
  and browser cache reconciliation remain later participant-view tasks.
- **Fenced cloud object cleanup (M2 development slice verified)**: normal account
  requests evaluate bounded work for the caller's owned campaigns and import
  intents, without a permanent backend timer. A durable UID lease, target
  cursors and object-page cursor survive replacement. Current heads/images,
  retained complete files, pending backup sources and active unpublished import
  prefixes remain protected. Unreferenced generations spend at least 24 hours
  in quarantine; publication activity can postpone them. Atomic deletion claims
  fence new publication, and physical deletes require the exact GCS generation.
  Retirement and its generation-specific byte hold commit together. Replacement
  bytes at the same path receive a fresh reservation, not the old generation's
  credit. Physical creation refreshes quota after a missing-object lookup, so
  a delayed reply cannot reuse an already retired generation's reservation.
  Charges remain for at least seven days and until bounded current/
  noncurrent/soft-deleted inventory proves that exact generation absent.
  Incomplete inventory, ambiguous reservations and retained accounting
  without retirement evidence never receive speculative refunds. Intent and
  receipt tombstones survive source-part cleanup. Maintenance errors are logged
  and retained separately from successful canonical receipts.
- **Private-pilot usage (M2 development slice verified)**:
  no enabled-account count or daily custom-image-volume cap. Each UID can own
  ten campaigns and allocate 20 GiB of private object bytes across them; joined
  campaigns count against their owner, not each member. Current, retained,
  soft-deleted and staged objects remain charged, including conservative upload
  reservations after uncertain failures. A shared ledger precedes campaign
  creation; counter/head/receipt claims and whole-checkpoint admission are atomic.
  Malformed or damaged accounting fails explicitly instead of resetting usage.
  Authenticated app requests share 300 admissions in a rolling 60 seconds across
  routes and backend instances. Transport acknowledgements spend precharged
  request-budget leases of at most eight admissions, not a quota-document write
  per heartbeat. Capacity remains charged through its spend window plus a full
  rolling minute, including unused capacity; cached consumption rechecks pilot
  eligibility. These conservative reservations can temporarily reduce available
  slots but cannot grant extra rolling-window requests.
  Four renewable live-stream leases per UID have
  crash expiry, not a total session-duration cap; they do not grant campaign
  access, replace session lifecycle, or enable the still-gated live transport.
  Bounded heavy-request and image-decoder work protects backend memory. Quotas
  never delete saved data or constitute a Firebase spending cap.
- **Campaign-local access (initial M2 development slice implemented)**:
  server-owned UID membership indexes must agree with the campaign's current
  player seat. Owned/Joined metadata uses an explicit minimal projection; joined
  membership never authorizes raw canonical owner snapshots or a global DM role.
  Player gameplay is visibly gated until its authorized participant path exists.
  Seven-day single-use invitations also approve a new verified app account,
  but never override an explicitly disabled account. Issuance stores only a
  client-generated secret hash; redemption atomically consumes it and binds the
  original seat/assignments to the verified UID. Link fragments are consumed
  before Auth loads. Same-document links are consumed by the existing sign-in
  screen or reopened after save coordination; uncertain acceptance stays bound
  to its original UID. Invitation onboarding, returning login and owner
  removal/assignment controls are verified. Removing membership leaves saved
  characters and assignments on the empty seat; explicitly shared character
  control is allowed. Per-seat access generations never decrease, and scoped
  reads check the current UID/seat/generation instead of reusing an old grant.
  Version-1 seat/index pairs explicitly retain their legacy generation zero;
  version-2 records require matching valid generations. Canonical character
  deletion revokes affected assignments in the same publication transaction.
  Player gameplay and live-stream/asset revocation remain gated for later work.
- **Cloud campaign Trash**: only the current owner can trash or restore a
  campaign. Trashing ends live play and fences both owner and member access at
  the campaign head without discarding the saves, backups or seats. Restore
  checks the Trash entry's identity and the server's 30-day deadline, then
  returns the same paused campaign. The normal bounded cloud maintenance
  retires expired data and confirms private storage retirement before releasing
  account capacity. Starting cleanup durably prevents a late restore.
- **Cloud emulator loop (implemented development tooling only)**: explicit
  `demo-taverntable` Auth/Firestore/Storage endpoints are loopback-only and
  conflicting SDK settings fail closed. Real SDK integration uses native Node
  tests; ordinary unit/UI checks remain Jest. `npm run dev:cloud` serves the
  explicit demo shell/API on loopback without local campaign authority. Scoped
  Java 21 tooling does not change the system default or authorize deployment.
- **Online assigned cloud sheets (M2 local and bounded live API verified)**:
  Joined campaigns expose only current assigned saved-character rows through
  short UID/seat/generation-bound requests, with no scene/NPC/private owner data.
  Reads recheck the grant and canonical head after Storage IO. Saves share the
  local assigned-record/source/world-protection policy and immutable head/CAS/
  receipt pipeline; a rename can update the saved token name, never position,
  combat or movement/action resources. Storage, images and backups charge the
  campaign owner, not the member's separately owned campaign allowance. Paused
  edits do not start a game, stream or offline upload queue. The sheet UI closes
  inaccessible tabs on account changes/denial and requires online refresh after
  reconnecting. Uncertain saves retain their original caller/body/scope; an
  eligible original UID can recover its minimal accepted receipt after removal,
  but that historical scope never grants current data access.
- **Cloud API runtime (local package and bounded live API verified)**: the production
  entry serves only authenticated cloud routes and a minimal health endpoint,
  not the website or private/tooling files. Explicit project/bucket/HTTPS origins
  and production mode reject emulator overrides and credential-file configuration.
  Production and demo adapters share SDK initialization, not authority or data.
  The pinned Node 24 image runs as a non-root CPU-only process without copied
  credentials, local campaign databases or development tools. Local validation
  uses a read-only filesystem, isolated network and no mounts. Current hosted
  identity/private-store/configuration/IAM gates pass M4-10; scaling, load and
  cost remain separate acceptance gates. The owner approved
  one private repository and one keyless `us-west1` API test service in the
  existing Firebase project, min 0/max 1 and request-based CPU. Actual managed
  Auth/Firestore/private object access and three-UID isolation passed using only
  disposable fixtures, then verified cleanup. The public readiness path is
  `/health`; legacy `/healthz` remains an internal/local alias because Cloud Run
  reserves some `z`-ending public paths. That runtime gate alone implies no website
  rollout, real campaign migration, measured sleep/load/cost claim or spending cap.
- **Public cloud frontend release (bounded M4-09 pilot verified)**:
  a separate static-only Hosting directory contains the reachable native-ESM
  application graph, explicit runtime-art families and verified pinned catalogs/
  notices, never the repository root, server/admin tools, raw configuration,
  SQLite or campaign exports. Only validated public production-cloud runtime
  fields enter its HTML; local/emulator fallback is rejected.
  Content-addressed release URLs preserve relative asset/resource paths, and
  the stable redirect preserves query strings/fragments. Hosting redirects inherit
  their destination entry's cache policy: entry HTML and stable metadata use
  `no-store`; other versioned assets remain immutable with a one-year lifetime.
  One verified previous
  release may be retained for open clients; schema/runtime changes require
  deliberate handling, not infinite compatibility or offline authority.
  The published website and managed sign-in UI load without API requests. Client rendering,
  progressive private artwork and existing gameplay gates remain unchanged.
  The owner reports free use of the tropical pack and explicitly permits the
  bounded hosted pilot while its formal license is unrecorded; that gap stays visible,
  not silently relabeled CC0. The owner separately approves the first bounded
  existing-project Hosting/test-API pilot and at most ten disposable accounts/
  two synthetic campaigns. Public route/integrity and real synthetic-account
  API/verification/recovery checks pass. The owner confirms normal Google sign-in
  and campaign-home access after explicitly approving their existing account's
  app-only pilot enrollment; UID, providers, verification, credentials and campaign
  roles are unchanged. Real-data cutover is separate; no new runtime IAM or billing
  change is implied.
- **Authorized cloud participant checkpoint (M3 initial wire verified)**:
  active live-epoch and current UID/seat/generation admission precedes projection;
  membership, assigned IDs, epoch and head are checked again after Storage IO.
  The shared public rendering policy uses one assigned observer, not combined
  party/camera vision. Explicit DTOs exclude raw canonical/legacy view data,
  unrelated rooms/origins, construction authoring records and private NPC sheets/
  budgets while retaining authorized physical surfaces. Assigned records and
  visible actors carry image references rather than embedded image bytes.
  Observer-scoped image delivery can reveal a visible NPC portrait without
  granting its private sheet; existing assigned-only image permissions remain
  unchanged. A view key binds access, epoch, observer/render frame and authorized
  assets/actors. Client guards reject foreign/private/malformed projections and
  verify reused graphic bytes against their hash.
  Deltas require the exact base generation and next committed generation within
  the same account/access/epoch; gaps or scope changes require reconciliation.
  Unchanged records/assets are not resent. A changed authorized view replaces
  state atomically rather than retaining revoked actors or replaying historical
  movement. Local/native and bounded real API acceptance passed.
  Native world commands and live-only motion are described below; browser cache
  and full player UI activation remain gated.
- **Durable cloud change observation (M3 backend and transport verified)**:
  creation/import/canonical/settings publication writes a compact ordered event
  with the head/receipt transaction. Private history retains at most 1,000
  reconnect changes and no more than 24 hours; expired/pruned/legacy cursors
  require a fresh authorized checkpoint. Bounded natural-request work retires
  up to 100 metadata entries and advances its durable floor atomically, never
  modifying primary data/receipts or using an always-on timer. Corrupt sequences,
  backwards heads and invalid clocks fail explicitly.
  Active participants share one per-campaign head/live/access observation group
  and one private canonical body load per generation, while each viewer still
  receives current-scope authorization and an explicit private-data-free
  projection. Each viewer drains sequentially but independently: another
  viewer's pending authorization, projection or presentation must not hold back
  current or subsequent updates. Committed history is shared only within the
  same frame and cursor, so a lagging cursor cannot force current peers to
  discard live motion. A captured head can be superseded, but a fresh read
  begun after a known generation cannot move backwards. Presence pings do not
  reload scene/character bodies. Bursts
  supersede stale work with a latest checkpoint, not historical movement.
  Warm checkpoints omit unchanged graphics; scope revocation, owner pause and
  final subscriber close stop observation. Event listeners enqueue synchronously;
  one rejected/failed listener is isolated and logged without private details.
  The backend callback seam alone grants no HTTP stream or bypass of the
  separate renewable per-UID stream quota.
- **Direct cloud Fetch SSE (M3 transport verified; gameplay UI gated)**:
  explicit POST streams use the API origin and managed bearer headers, never URL
  tokens, cookies, native EventSource or a long-lived Hosting rewrite. Exact
  preflight/origin policy is separate from authentication. Startup and renewable
  admission bind current UID, campaign role/seat/generation and live epoch,
  including a final check after presence IO. Four durable leases per UID apply
  across campaigns; actual transport outcomes connect/renew/disconnect presence.
  The stream emits 25-second comment heartbeats and renews identity/access and
  UID leases no later than one minute, with 30-second UID-lease headroom.
  Public streams require versioned client-originated proof: a protected response
  header identifies the ephemeral channel, and authenticated scoped POST
  acknowledgements every 25 seconds refresh its 90-second last-client-seen proof,
  coalescing durable writes for 30 seconds. This leaves proof and campaign-summary
  headroom when background browser timers clamp ACKs to roughly one minute;
  ordinary 25-second ACKs still do not each write durable state. Server renewal
  cannot extend that proof or revive it after expiry. Its actual deadline, without
  subtracting UID headroom, bounds the physical stream; legacy internal presence
  retains its original 60-second batching and expiry-aware schedule.
  ACKs never poll scene state or renew meaningful
  activity. After fresh campaign eligibility/access checks, missing and foreign
  channels share the retryable client-presence-expired denial, not campaign
  removal; neither can renew another account's channel. Genuine membership
  revocation remains a denial, and accepted proof still requires its original
  access and live epoch. Hosted client-proof and hard-loss acceptance is verified. Mandatory
  channel/ACK support is a paired client/backend contract; retaining old static
  asset URLs is not permission to treat an old live client as current authority.
  A bounded explicit close uses its captured UID/campaign/seat/generation/epoch.
  The physical owner stays registered until in-flight cleanup finishes, so an
  explicit close joins existing socket cleanup rather than racing another
  presence transaction. On a different worker, durable presence can close but
  the original owner retains its UID lease until actual transport cleanup.
  It closes at a 55-minute transport deadline, not a
  total game-duration cap. Slow clients are bounded to sixteen queued events/
  32 MiB UTF-8; denial drops queued data. Cleanup waits for in-flight renewal
  and independently releases watches, presence and the final lease.
  Members receive the existing authorized checkpoint/delta/resync protocol.
  Owners receive a separately authorized compact head/revision notification,
  not a fabricated member view or raw canonical body. Both share campaign
  observation. The managed incremental UTF-8/CRLF parser and campaign Adapter
  validate frames, scope, epoch, participant schemas and graphic integrity;
  account change, malformed/stalled bodies and campaign close cancel transport.
  Local cookie transport is unchanged. Native, container and approved real
  HTTPS/renewal/revocation gates passed. Managed reconciliation is described below;
  native world commands and owner motion synchronization are described below;
  full player UI activation remains gated.
- **Managed cloud live reconciliation (M3 recovery verified; UI gated)**:
  explicit `observeEvents` captures the UID/campaign/access/live epoch/view and
  publishes only verified current checkpoints or contiguous deltas. Readiness
  follows synchronous atomic state publication; gaps, duplicates, partial EOF,
  transport loss and replacement recover a fresh latest checkpoint without
  replaying missed movement. Changed views reconcile atomically; backwards
  replacements fail rather than rewinding. Warm graphics stay memory-scoped and
  integrity checked, not a browser/offline authority.
  Transient failures use exponential jitter bounded to 1-30 seconds. An
  intentional 50-52-minute rotation refreshes the same managed identity before
  the 55-minute transport deadline; an expired streaming bearer also refreshes
  before retry. Revoked managed identity, account change, paused/ended epoch or
  lost campaign access stop retries. Current identity remains observed during
  backoff, and explicit close aborts opening HTTP/readable bodies and releases
  timers, observers and retained state. Listener failures are typed and redacted.
  Actual process-kill/latest-member recovery and approved real HTTPS interruption/
  warm-rejoin/revoked-refresh gates passed. These are data-readiness Interfaces:
  native world Adapters are described below, while full player activation and
  persistent account/view cache remain later work. No polling, offline writes
  or local fallback.
- **Cloud native world authority and motion (M3-05/M3-10 development verified; activation gated)**:
  member commands capture current UID/seat/access generation, live epoch, real
  assigned actor/observer and scene/character revisions. A private domain draft
  reuses native gameplay rules, geometry, budgets and CPU dice; shared canonical
  publication atomically writes references, quota accounting, compact change,
  minimal durable receipt and meaningful activity. A same-ID retry returns its
  original applied proof, never another debit, dice result or historical motion.
  Membership loss does not erase that caller's minimal receipt or revive its view.
  Native owner scene/character saves may publish validated FROM/route metadata
  for the explicitly bound live epoch. Immutable, owner-charged accepted-route
  objects are transient presentation references, not per-frame state; complete
  backups retain canonical campaign/scene/characters rather than route metadata.
  Ordinary saves clear the old presentation reference. Member deltas retain
  physical sight/map fences and remove foreign costs; checkpoints, resync and
  changed-view recovery never replay historical routes.
  A separate owner-authorized world feed carries its canonical checkpoint and
  bounded sparse actor/record/object patches, avoiding unchanged terrain/art.
  It is not a fake member view or a replacement for compact owner-head events.
  Both feeds share canonical downloads and recheck admission after IO.
  Owner/player renderer Adapters reuse the existing native animated models,
  movement/camera handling and single terrain owner without scene polling or
  spending costs again. Own command echoes do not animate twice; reconciliation
  always cancels obsolete movement, even for an issued local command. Public
  player disposal hides the world immediately and serializes model removal
  after in-flight hydration, preventing stale restoration after teardown.
  The native owner checkpoint recorder uses the same explicit live-cloud
  presentation binding as autosave, not a local-host-only storage check.
  Paused/unbound cloud checkpoints discard pending presentation routes; resumed
  movement begins at its latest safe pose rather than replaying a prior epoch.
  Owner Start/Pause/Keep Active and scoped Joined-game launch are wired but
  `sharedSessions` remains false until progressive assets and full-world
  acceptance are ready. Paused preparation never auto-starts a game. Explicit
  owner transitions flush pending scene/character work; manual pause treats its
  final backup confirmation separately. Progressive artwork, persistent cache
  and warm/private-loss behavior are described below. Cloud action Undo, nearby
  doors and explicit arrival grants now have focused M5 development gates.
  Live visual-action replay and authoritative native Cover also have focused M5
  development gates below. Complete control-family/full-session acceptance remains
  gated, not silently supported gameplay claims. Ten distinct managed principals (one owner
  and nine members) converge to canonical poses/revisions and scoped budgets,
  with stale-CAS retry, original lost-reply recovery, no duplicate costs/physics
  and latest-only reconnect. Current revocation clears private state and fences
  stale cache puts; all transports close. Cold admission is batched, while all
  ten streams are live in steady state. Local body-byte/timing measurements and
  the full stable gate do not prove hosted RTT/p95, idle payload or cost targets.
  The private Linux
  authority packages exact `cannon-es` 0.20.0 and only its required native d20
  model; CPU physics remains separate from client-side GPU rendering. Native
  rules/models, scoped SDK authority, isolated Linux runtime and approved real
  HTTPS off-turn/Free Play/bidirectional motion/physical-dice/pause/rejoin gates
  passed without changing real accounts, hosted frontend or routine-save UX.
- **Visible-grid dice**: the board's terrain and token collision snapshot
  determines each die's actual resting face. The local roller's camera clips
  the board to a convex set of physical walls. Shared rolls keep their existing
  authority and visibility rules: a player's host-resolved trajectory can be
  re-positioned over another visible grid without resimulation or a new face.
  Stuck dice relaunch at most twice without changing any other die's value.
- **Scoped participant cache (M3-06 through M3-09 development gates verified; activation gated)**:
  private IndexedDB checkpoint entries are separate from edition-local public
  resource databases and are keyed by UID hash, campaign, schema, member seat/
  access generation and authorized view key. Stored UTF-8 payloads carry exact
  size/SHA-256; reads verify integrity and the current participant schema before
  returning a cache candidate. A delayed older generation cannot overwrite a
  newer entry. These candidates never prove current eligibility, live epoch or
  write authority; online reconciliation remains required.
  Private Cache Storage holds verified image bytes under the same account/
  campaign/access/view namespace. Only references in the supplied authorized
  manifest are accepted; MIME type, size and SHA-256 are checked on write/read.
  Keys are synthetic cache-only URLs with no query credentials; responses keep
  only required integrity metadata, not bearer headers or reusable signed URLs.
  Typed corruption/unavailability failures and exact entry invalidation support
  explicit re-download rather than a local/cloud fallback or offline editor.
  The user-approved private-cache target is 256 MiB per account/browser,
  adjustable in Settings, independent of cloud quotas and public catalogs.
  UID-wide accounting and least-recently-used eviction protect the active view;
  reducing the target below protected bytes reports an explicit temporary
  over-budget state, then evicts released views to the new target. Browser-wide
  coordination is required for application cache writes. Missing coordination,
  corruption, quota denial and unavailable storage produce visible recovery
  status, not offline authority. UID-only clear fences old writes.
  Native browser page-reload persistence, budget changes, UID/access isolation,
  exact synthetic-entry cleanup and persistence-denial handling are verified.
  Authoritative warm-rejoin reuse and logout/access-loss purge are verified.
  Persistent UID/campaign epochs fence historical hints and delayed reads/puts,
  including writes that begin after a peer purge from an older observed scope.
- **Progressive participant artwork (M3-07 development gate verified)**:
  the live connection publishes fresh authority synchronously while a separate
  readiness gate loads the active authorized area and assigned sheets. Visible
  actor/active-character images load first; other assigned-sheet artwork and
  permitted areas load on demand, never from the owner's private workspace.
  Managed image requests bind UID, seat/access generation, live epoch, view and
  exact immutable reference; identity/view changes cancel late work. Cached
  checkpoints and canonical edits remain image-reference-only and history-free.
  Display-image providers and artwork-only renderer updates do not persist
  downloaded bytes into sheet edits, restore actor placements or replay routes.
  IndexedDB/Cache Storage and persistence are replaceable conveniences, not
  an offline editor or upload queue. Complete shared gameplay remains gated
  until the remaining world-action and migration acceptance tasks pass.
- **Authoritative warm rejoin (M3-08 development gate verified)**:
  a current-access-scoped cached checkpoint supplies only observer/map and
  verified graphic-digest hints. Candidates are most-recently-used, not proofs
  of newest canonical generation or current live epoch. Rejoin always performs
  fresh managed HTTP/SSE authorization using the current constructor access and
  session; cached actors, revisions, capabilities and routes never enable
  commands. Rejected observer hints cause a fresh unhinted authorized lookup.
  Immutable image reuse may cross historical seat/access/view/session cache
  namespaces only within the same UID/campaign, with a validated historical
  checkpoint and exact full current-manifest reference/MIME/size/SHA-256.
  Ordinary strict cache reads remain isolated; reused bytes are promoted into
  the current namespace. Corruption, eviction, stale schemas and changed
  references produce explicit authorized recovery. Actual SDK instrumentation
  records zero unchanged graphic/image bodies on warm rejoin while both fresh
  authority requests remain present. No offline editor or old motion replay is
  introduced.
- **Private session loss (M3-09 development gate verified)**:
  managed identity invalidation cancels HTTP/streams and clears live memory
  before purging every private checkpoint/image namespace for the superseded UID.
  Membership/observer/map/view changes purge the affected campaign, including
  historical access generations; public catalogs, other UIDs and canonical cloud
  saves remain untouched. Ordinary close preserves valid warm copies.
  Offline/new mutations are blocked; only original, already-submitted,
  unacknowledged UID/body/command IDs remain in memory for explicit online receipt
  recovery. Connectivity alone does not reopen editing. Recovery of an ended
  view confirms the original receipt but never restores that old world; current
  identity/authority must reconcile and the user must reopen explicitly.
  A fresh semantic world denial (HTTP 422, such as an off-turn move) releases
  that rejected command; the same denial cannot erase an earlier uncertain
  submission or permit a replacement before its original receipt is recovered.
  Verification-unavailable errors are reported separately from account changes;
  unexpected errors are redacted and surfaced. There is no offline editor,
  durable queue or automatic merge. Routine-save flash/toast behavior remains
  deliberately deferred until after migration.
- **Cloud live-game authority (M4 development foundation verified)**: a live game
  is distinct from managed sign-in and the saved combat turn. A private per-campaign
  state record carries a live epoch and monotonic control generation. Only its
  current owner can start/end/keep-active through UID-bound durable command
  receipts; status reads and membership/login never start or extend it.
  Transaction-time admission rechecks current access and the active epoch; M3
  world commands/streams must reuse that seam at publication/renewal. Owner
  preparation may reposition tokens while paused without spending movement or
  actions or changing saved sheets/turn budgets. Live state is not copied by
  campaign export/import/restore. Inactivity is derived from the last accepted
  meaningful activity: authoritative status warns at 55 minutes, and natural
  requests persist a pause at the original 60-minute deadline. Changed canonical
  world/sheet publication and explicit owner keep-active renew atomically; view,
  unchanged, rejected and replayed saves do not. Cold replacement cannot renew
  it. Private transport callbacks coalesce presence at campaign/runtime-instance
  level: a 90-second durable observation lease is refreshed at most once per
  minute across participant pings. Public SSE additionally requires the bounded
  client-originated proof above; an orphaned proxy request is not proof of a
  connected player. Last explicit disconnect starts a 15-minute grace; unknown
  disappearance falls back to the stored client-proof expiry. Natural
  wake evaluates the earlier grace/inactivity deadline. Current UID/access and
  connection generations fence renewal/cleanup; reconnect never renews meaningful
  activity. Presence is not stream permission or a replacement for the global
  four-stream quota. Actual SSE now uses these callbacks; pause stops that
  campaign's streams and reconnect loops without stopping another live campaign.
  Final-source backup scheduling/drain and actual container-kill/overlap are
  verified below; full hosted gameplay/load acceptance remains separately gated.
- **Final live backup (M4-04 development gate verified)**: every durable
  live-to-paused transition captures its exact canonical source in the same
  transaction, including permitted primary publication at an expiry boundary.
  Existing private pending backup jobs preserve immutable source references
  through later paused preparation and fenced cleanup. Complete-file IO and
  owner claim/quota work happen on bounded natural HTTP requests, not during
  pause, after a response or in a shutdown callback. Unchanged automatic sources
  skip a copy; explicit owner final confirmation reuses a matching original job
  and clears that job's original failure. Preparation/file errors remain
  independent of successful pause and primary receipts. A current member may
  trigger owner-billed work but receives no private file or result. Status reads
  recheck current membership/eligibility after backup IO; removal cannot deliver
  a stale authorized result. Active combat,
  HP, budgets and resources remain saved; another live campaign stays active.
  Automatic SSE expiry can leave the durable source pending until the next
  online wake. No always-on timer or offline edit/upload queue is introduced.
- **Cloud lifecycle replacement (M4-05 development gate verified)**: actual
  SIGKILL container replacement and temporary overlapping workers use the same
  durable canonical head, receipts, pending complete-file sources and stored
  inactivity/presence deadlines. A killed uploader cannot acknowledge an
  unpublished point, replace its frozen source with later preparation or spend
  gameplay costs again. One concurrent canonical winner and exact same-ID replay
  remain distinct from a stale-revision rejection. A real abandoned SSE lease
  expires from stored time, not shutdown/restart; current-only reconnect does not
  replay routes. Runtime memory, local files, shutdown callbacks and the initial
  maximum-one-instance setting are not authority. The explicit local container
  test Adapter leaves production emulator/credential guards unchanged.
- **Cloud revision head (development backend implemented; not deployed)**: compact committed metadata
  references immutable private scene/character objects by path, UTF-8 bytes and
  SHA-256, with coordinated revisions and a monotonic head generation.
  Serialization/cache/reference data is not another live terrain owner.
- **Private immutable cloud object (development storage/publication implemented)**:
  server-scoped content-addressed JSON, exact UTF-8 bytes/SHA-256 and GCS generation.
  Existing content is verified, never silently overwritten or repaired.
  The source-patched Firebase emulator enforces upload generation conditions;
  deterministic SDK races require one immutable generation. A separately
  approved, cleaned-up real canary proved real-service 412 rejection. Normal tests remain
  demo-only, and production-only fault branches have explicit external-service
  fixtures. Upload completion alone is not a committed campaign save.
- **Durable cloud command receipt (canonical/access/import development implemented)**: a UID/context-bound
  command ID and intent fingerprint recover the original committed result after
  uncertain delivery. Prepare domain work and verify object uploads outside
  retryable transactions; publish head/receipt/change marker atomically.
  Journal expiry is not permission to re-execute an old command.
  Recovery precedes preparation and still checks current access; immutable
  candidate upload is not an acknowledged save before the Firestore publication.
- **Cloud browser save (M1 development gate verified; hosted deployment pending)**:
  managed Auth identity and explicit cloud runtime select a UID-bound workspace,
  never a host-key or writable browser-campaign fallback. Global feedback is
  attached before creation and observes scene checkpoints. Routine in-flight
  saves, scene checkpoints and confirmed saves stay hidden without taking focus
  or blocking game input. A lost reply retains
  the original caller and command ID/body in memory until explicit same-command
  recovery. Uncertainty, definitive conflict and offline access pause new input;
  final exit flushes before SDK sign-out. This is not an offline upload queue.
  Terrain snapshot `scaleChanged` events identify `source: 'load'`, so scene
  wiring restores perception settings without recalculating the saved physical
  elevation. Explicit user elevation edits retain the existing scale behavior.
  Actual process-kill and fresh-client tests recover the same canonical state.
  Recovery errors and offline/account safety states remain visible; explicit
  leave/sign-out operations retain their guarded final flush. Unobtrusive
  routine saves are part of the current user-visible responsiveness requirement.
- **Hosted campaign (approved design, not implemented)**: the hosted frontend
  uses Firebase Hosting and the authoritative backend uses Cloud Run in Oregon
  (`us-west1`); rendering stays on each participant's device. Ownership and player
  membership belong to individual campaigns. Only the campaign owner starts,
  ends or explicitly keeps active its live game session. Migration copies selected
  local saves non-destructively, with verification and rehearsal before a
  separately approved cutover. These design decisions do not change the local host.
- **Hosted updates (approved design, not implemented)**: authenticated HTTP
  requests submit commands for backend validation and durable commits. SSE
  pushes participant-filtered updates during live games; clients render and
  animate locally rather than saving/transmitting animation frames. Paused
  lobbies do not keep a persistent game stream open.
- **Live-game inactivity (approved design, not implemented)**: no fixed total
  duration cap. Pause after 60 minutes without meaningful accepted activity in
  that campaign; warn at 55 minutes. Authorized participant actions reset the
  hour, as does an explicit owner-only Keep Session Active control. Heartbeats,
  reconnects, animations, unchanged autosaves and duplicate retries do not reset
  it. Preserve deadlines across backend restarts. All-disconnected grace remains
  15 minutes; the first applicable pause condition wins. Pausing retains campaign
  and combat state and does not block between-game online sheet editing.
- **Cloud editing scope (private-owner development implemented; hosted/player work pending)**: the planned hosted mode
  requires Internet access. Assigned character editing between games does not
  require a live game session; short authenticated requests wake the backend
  briefly to read/validate/save, then allow it to sleep. Local caching reduces
  repeat downloads, not the need for an authoritative online save. No offline
  viewing/editor, offline update queue or automatic local/cloud merging is
  required. Existing local-host behavior is unchanged by this scope decision.
- **Hosted budget and observability (M4-11 verified; cost acceptance pending)**:
  read-only inspection found no existing budget on the linked USD billing
  account, including an explicit project-scoped query. The owner separately
  approved enabling only the Billing/Budgets APIs, then one project-only USD 25
  calendar-month alerts budget. Actual-spend email thresholds are 50/90/100%;
  forecast is 100%. Existing billing-admin/user and project-owner recipients
  are enabled, across all project services with credits included. Exact read-back
  verifies one budget, no spend cap, Pub/Sub shutdown hook or IAM-role grant.
  These alerts do not prevent overspending. Forecasts must use the verified
  currency and measured regional operations/transfer/storage, without counting
  mirrored metrics twice. Isolated provider-minute saves measure actual reads/
  writes with client/server request-count agreement. A validated store receipt,
  SDK operation readiness and remote SDK delivery are separate observations;
  the public player call also waits for fresh SSE authority. Neither readiness
  nor animation completion substitutes for the durable-receipt latency target.
  Additional resources, privilege or production cutover
  still require their own approval.
- **Hosted command performance (M4-12 technical acceptance verified)**:
  the exact R8 pilot's ten managed UIDs and 105 ordinary moves, including
  due-backup work, pass a 1,789.49 ms validated durable-receipt p95 at actual
  approximately 200 ms RTT. All 245 retained R8 observations have 1,815.48 ms
  p95; slow samples are not dropped, and the too-fast-network control stays
  explicitly rejected. Already-charged immutable objects
  renew their publication fence through a fresh authorized transaction, not
  repeated full quota initialization. The complete candidate set is still
  reserved before any upload; a missing reservation must regain quota before
  recreating an object. Cleanup claims, owner eligibility and final canonical
  publication checks are unchanged. Expected participant access is only a
  batched-read hint: stored ownership, membership, seat and access generation
  still determine authority. A stale hint cannot select another seat or bypass
  a fresh access check. ACK-inclusive healthy idle is below 600 B/min/person;
  warm unchanged asset bodies are zero. Actual 55/60/15-minute boundaries,
  owner Keep Active, ten managed rotations, over-hour continuity and fresh
  current-revision active=0/idle=0 observations pass. Static HTML/managed Auth
  do not wake the game; authorized cold-sheet read takes 5.22 seconds, saves
  correctly without a game/stream and re-sleeps. Hosted memory sample means
  remain below 1 GiB, not a claimed instantaneous peak. The new full stable
  regression passes 307 suites / 4,017 tests; separate real-data/production
  approvals still gate release;
  neither shared-game capability nor deferred save-notice UX is enabled.
- **Hosted cost/readiness (measured R8 report)**: one group at thirty shared
  hours/month, 36,000 accepted moves and declared active-tail/maintenance/
  storage/log reserves projects USD 12.43 paired / 15.57 gross-minute upper,
  assuming shared free grants already consumed. The recommended upper leaves
  USD 9.43 against the existing USD 25 alerts budget, not a cap or invoice.
  ACKs and all cost categories are included without duplicate background/
  backup/network charges. Actual provider request identities/method/path/status/
  completion windows match one-to-one; raw Monitoring request-minute buckets
  are reported separately, not mistaken for exact request-event timestamps.
- **Hosted backup history (implemented; real-source cutover gated)**: retain 20 rolling
  complete backups, targeting five-minute intervals when changed; no additional
  daily restore-point tier. Full campaign backups are owner-only, support manual
  JSON download and restore as a separate private campaign. Primary save success
  and backup success/failure remain distinct.
- **Automatic JSON snapshot**: an independent complete campaign backup after
  committed changes, scheduled every five minutes and bounded to 20 files per
  campaign. Manual backup flushes active changes first; restore creates a
  separate private campaign. Backup failure is reported separately from the
  acknowledged primary save. Credentials and access assignments are not included.
- **Legacy local player invitation**: a reusable, revocable private credential for one
  campaign/player identity. Reissue/revocation invalidates previous access
  without deleting the player's saved characters. Invitations/assignments persist;
  browser session cookies expire or require renewal after host restart.
- **Cloud campaign invitation/access scope**: a hashed, seven-day single-use
  invitation binds a verified UID to a campaign seat. Admission receipts are
  minimal access summaries, not live grants. Participant-access manifests bind
  the current UID, campaign, role, seat and monotonic access generation; removing
  or changing assignments invalidates old scoped reads even after reinvitation.
- **Character assignment**: permission to edit an existing campaign-owned saved
  character ID, independent of temporary scene tokens. Player writes merge only
  assigned records, preserve unrelated records, validate against pinned rules and
  cannot replace campaign scenes or grant permissions.
- **Player location access**: derive public render data and visible creature
  positions from one active assigned creature's physical location. Connected
  areas in that location do not require individual publishing permission.
  Other locations and unassigned private sheets are not transmitted as part of
  that view. Cameras are participant-local; switching assigned characters can
  switch locations, while opening a sheet alone does not change the observer.
  Room layout is available in the current interior; other rooms require sight
  through an open connection. Closing a door hides the entire room again,
  including previously visited walls and stairs. Room visits persist by player
  identity, not party or camera, and do not override a closed door. The DM remains
  unrestricted. Public assets include only authorized maps, baked physical volumes,
  safe door panels and derived floor context, never private authoring definitions.
  Nearby door controls serialize with gameplay and reveal only a freshly authorized
  snapshot; failed transitions block world commands until refresh/reconnect.
  Internet access requires a configured exact HTTPS origin through a
  trusted proxy/tunnel; no listener or firewall exposure is created automatically.
- **Source pack**: an attributed, edition-compatible content collection pinned to
  an explicit version. Core SRD content is always enabled; optional packs are
  opt-in. Disabling a pack prevents new additions without erasing owned content
  or changing its pinned source version. Alternate game systems are not editions.
- **Edition-local catalog**: a physically separate IndexedDB resource database
  for each edition, selected through the campaign's ruleset. Missing or unsupported
  rulesets are errors, never a fallback to 2014. Edition-specific mechanics belong
  to separately selected rules implementations; generic math and UI may be shared.
- **Bundled seed**: reviewed, versioned resource data downloaded during development,
  validated and shipped with the app. Runtime installation uses same-origin files,
  never live provider APIs or automatic mid-campaign content updates. Campaign
  backups include settings, characters and committed scenes, not bundled databases.
- **Saved character**: a persistent rules record, independent of a
  creature token's name, appearance and ephemeral scene ID. A token can load a
  record through `characterSheetId`; saving the record does not save the board.
- **Saved character roster**: the Tokens menu lists all campaign records for the DM;
  player workspaces retain assigned-only access. Unplaced sheets reuse the same
  library through isolated presentation tokens, never canonical world actors or a
  new rules record. Placing first acknowledges a validated scene checkpoint,
  then creates a linked sprite without resetting character resources. Existing
  actors are focused/opened, not duplicated or moved. Removing a sprite retains
  its record. Unplaced sheets cannot spend world actions or stand without movement.
  The saved `tokenAppearance` is separate from the placed actor's `type`.
  Roster removal saves a placed actor's known model before removing it if the
  character has no appearance, without replacing an existing choice. Unknown
  unplaced records cannot be placed from the roster; neither a portrait nor the
  current palette default supplies a saved model.
- **Character images**: optional embedded raster images owned by the saved
  character and shared by its linked tokens. The center-cropped portrait is used
  for tactical tokens and sheet identity; separate proportional artwork belongs
  on Bio & notes. Uploads stay in the local host's records and travel in character/campaign
  backups. Renderer textures and temporary image-loading state are never saved.
- **Character speed**: the saved record's authoritative ground-distance setting for
  linked tokens and their grid ranges, editable only on Core. Combat displays
  remaining movement as feet/allowance and a progress bar. Pace (Walk/Run) and animation style
  (Default/Drunk) remain per token. Free play has a per-move allowance; manual
  combat shares remaining movement across committed routes. Walk/Run is not Dash,
  and there is no separate editable board-speed field.
- **Climbing allowance**: existing wall routes automatically use an explicitly
  declared Climb speed when helpful, then normal double-cost climbing if walking
  movement remains. Walk, Climb and Fly share spent movement; Dash extends each
  allowance without replenishing it. Ground approaches use walking movement and
  reduce the climbing allowance too. Full mantles and their supported recovery
  remain mandatory; subsequent walking and post-fall redirects cannot borrow a
  larger climbing allowance. Holds save at real grips and resume only on request.
  The common rules are in the
  [2014 movement rules](https://www.dndbeyond.com/sources/dnd/basic-rules-2014/adventuring#ClimbingSwimmingandCrawling)
  and [2024 Climbing/Speed glossary](https://www.dndbeyond.com/sources/dnd/br-2024/rules-glossary#Climbing).
  Swim/Burrow execution and special speed/posture/terrain exceptions remain manual.
- **Ladder movement**: an explicit project exception to the ordinary climbing
  surcharge. Ladders spend one movement foot per physical foot, including their
  mount, without a ladder-specific speed reduction. Automatically use the higher
  applicable walking or declared climbing allowance. Rough ground still prices
  and clips the approach; floor paint does not extend its penalty up the rails.
  Native climb loops use normal walking presentation pace while mounts/recovery
  retain their full authored poses. Stops require supported ground or real rail
  grips, including an exactly funded entry or descending mount. Legacy grid
  rounding remains, and logical floor ladders have no extra ladder charge.
  Native ladders require standing; ordinary condition gates remain enforced.
  Ropes retain their separate instant, manual-cost behavior.
- **Movement redirection**: the latest destination click replaces an active
  route at its next safe step, climbing hold or landing. Completed costs remain;
  the old untraveled reservation is refunded. An unreachable destination chooses
  the closest legal reachable point. Redirects retain one free-play journey's
  allowance and the existing combat turn budget, never resetting movement.
  Ground redirects retain the playing gait's phase. Checkpoint capture preserves
  navigation's facing rather than steering from a possibly corner-spanning delta.
  Live flat-ground previews advance one safe step ahead so a redirect can replace the
  remaining route without publishing an abandoned destination.
  Pending destinations are session-local and are not replayed from checkpoints.
- **Manual combat turn**: a scene-memory owner and action/bonus/reaction/attack
  ledger. Without a turn tracker, Start/End Turn is explicit. Starting a turn
  refreshes that creature's budgets and global turn-limited custom uses; ending
  it does not refresh them. Persistent slots/resources are separate.
  **Attacks left** is derived from unspent actions and any ongoing Attack-action
  sequence, honoring class/level and manual attack-count overrides. The internal
  ongoing sequence starts at zero; it must not grant free attacks at turn start.
- **Turn tracker**: the optional initiative order saved with combat state. The DM
  starts combat by choosing combatants (the viewed map is preselected); each one
  rolls initiative from its sheet, and players use a host-derived roll. The first
  roll counts, while the DM may type any value, add or remove combatants and swap
  exact ties. Higher initiative acts first, then the higher modifier. Turn 1
  starts once everyone has a value; any End Turn or **Next turn** starts the next
  eligible combatant, and wrapping increments the round. NPCs at 0 HP are
  skipped; player characters at 0 HP still act. **Take turn now** is a DM-only
  out-of-order override. A DM mass NPC roll is digital and unpublished. Players
  see order, round and current turn for creatures they can see, never values.
  Concurrent DM and player changes to different combatants merge instead of
  pausing; changes to the same combatant still require explicit resolution.
- **Player action Undo**: bounded server-owned transient receipts, scoped to the
  authenticated session and actor, pinned to committed scene/character revisions.
  Accepted player commands carry matching receipts forward; turn changes, external
  canonical edits, reassignment, history expiry or a new sign-in can invalidate
  them. Publish receipt-cache changes only after storage commits. Never accept
  client Undo receipts or include them in public snapshots/checkpoints.
  Cloud development uses the same bounded policy, with current UID, campaign,
  seat/access generation, live epoch and verified Firebase authentication time.
  Token refresh does not change that sign-in scope; a new provider authentication
  time does. Head observers wait for the matching committed transient update,
  so the first authoritative player HUD includes the correct Undo availability.
  An unavailable Undo returns its typed denial, not an invalid-response fallback.
- **Player control eligibility (M5 development verified; activation gated)**:
  actual input, sheets, dice buttons and the native traversal popup consume the
  server's current assigned-actor capabilities; never substitute a local combat
  session. Offered actions reuse native cost/requirement filtering, including
  reactions. Undo uses only server-owned receipts. Facing, pace/style and ordinary
  rolls do not require an active turn; movement and paid elevation still do.
  Standing publishes its native half-maximum-Speed cost. Flight visibility uses
  effective scene-granted speed, not just base traits; elevation choices also
  respect remaining movement. Drop retains native no-movement-cost semantics.
  An explicit map-local flight elevation is a destination intent, never a
  supplied pose or cost. Authority validates the vertical sweep, then horizontal
  reachability and their combined flying cost. Closest-legal movement is an
  explicit opt-in and shares the native distance/cost selection rule; it cannot
  cross a solid or supported floor. Exact support lands normally without a fall.
  Hydrate canonical flight state before creating a received airborne model.
  Read-only public geometry may preview a connection, but approach and crossing
  are authoritative commands. Local and server traversal share crawling costs.
  Clear traversal offers with the rest of the private world presentation.
  Known native refusals remain definitive typed responses, never uncertain
  transport failures requiring another same-ID attempt.
- **Cloud arrival grant (M5 development verified; gameplay activation gated)**:
  the owner chooses an assigned saved character, current seat generation and
  explicit destination cell through Players and invitations. One durable grant
  per character is replaced by reissue; assignment/member/character revocation
  clears old grants. The grant's command receipt and head/change publish together.
  The owner approved a render-only preview of the granted area. It reuses native
  terrain/cache without an observer, actors, nearby-door controls or movement
  authority; no other room or location is inferred from that grant. Player
  placement reuses native floor/occupancy/combat/model checks and preserves the
  original character data. The accepted real actor becomes the observer only
  after canonical publication. Same-ID recovery retains its original actor ID
  and cannot place twice or roll a newer grant back. Fresh online access is
  required even when private preview artwork is cached.
- **Cloud room discovery (M5 development verified; activation gated)**:
  a seat remembers only floor-map IDs physically occupied by its assigned
  characters. New visits publish with the canonical change or current assignment;
  a verified read can backfill a previously unrecorded current visit once.
  Repeated reads/ACKs do not write discovery. The local and cloud hosts share the
  same physical-occupancy rule. Discovery survives backend replacement and
  leaving the room, but never grants current terrain, actor, image or door sight;
  those remain bound to the active real observer.
  The cloud transport consumes the native local-host `trackRoomVisits:true`
  hint instead of forwarding it into canonical changes. It rejects false or
  malformed overrides; server-derived visit tracking cannot be disabled by a client.
- **Shared movement presentation**: receiving DM/player models replay committed
  safe routes with native locomotion variants, without spending costs again.
  Free play permits assigned movement and refreshes its per-journey allowance;
  combat keeps active-turn restrictions. Compatible queued routes remain
  continuous. DM motion has two distinct Interfaces: a bounded, participant-
  filtered live route stream starts at the accepted segment boundary without
  advancing canonical scene revisions, while a durable checkpoint coalesces safe
  placements/combat state and remains the recovery authority. A route-finish
  event closes the live animation; reloads never resume historical live motion.
  A follow-up route gets a new live identity even if the previous route's
  checkpoints are still waiting for a durable save.
  A local combat/free-play or active-turn transition is durable before its first
  live movement forecast. Queue the latest movement intent behind that turn save;
  ordinary movement checkpoints do not pause streaming. A captured scene waits
  for its pending live packets before committing, not for later movement batches.
  Keep server actor/turn
  conflict checks strict rather than accepting forecasts in an obsolete turn.
  Exact command/actor/origin/route presentations are idempotent, and contiguous
  same-journey checkpoints coalesce under one presentation identity that is
  retained by the durable checkpoint. Late canonical echoes therefore cannot
  replay or rewind an already-presented live route. Durable saves may catch any
  accepted waypoint or the interior of its straight live segment without
  conflicting with a farther provisional endpoint. Provisional render jobs
  retain continuity across bounded transport gaps. Level and ordinary stepped
  ground legs on layered maps can start live playback before the DM reaches
  their endpoint; curves and falls still publish completed safe checkpoints.
  The player may hold a known live endpoint through a lagging snapshot, but
  canonical corrections outside that route still apply. During approved
  playback on the DM, a reconciled canonical player placement, not the sprite's
  interpolated position, supplies the durable checkpoint. A player refresh
  promise drains revisions queued during hydration before reporting convergence.
  Player commands similarly publish a compact durable acknowledgement to their
  origin and an authorized route to visible peers before private projection
  hydration completes. Preserve local cameras, per-actor shared-draft merging,
  conflict protection and physical sight; hidden waypoints and unassigned
  budgets stay private. Asset-scope changes apply the authoritative destination
  rather than replaying against replacement or unauthorized terrain. This is
  event-driven route interpolation, not frame-locked live networking.
- **Managed Free Roam ground move**: the DM and assigned player submit the same
  canonical move intent against the active live epoch. A bounded per-campaign
  writer validates against the current board. An intervening placement-only move
  for another actor is not a conflict; occupied destinations, changed authority,
  active combat and an already-moved actor still use the applicable rule or
  revision check. The approved pose, movement-budget state and retry receipt
  commit atomically without uploading another copy of the map on every move.
  Complete exports and final backups materialize the checkpoint plus its
  committed movement records. A bounded rollover keeps recent routes available
  even after their positions have been folded into the scene checkpoint.
  The origin can animate the approved route from the direct reply before a
  scoped observation catches up. Live observers can receive multiple contiguous
  movement-only changes together; a matching saved endpoint does not stop or
  replay its animation. True resyncs never replay old routes. The compact head
  is versioned separately from legacy heads so an older writer fails closed
  rather than silently dropping saved moves.
- **Live cloud visual action (M5 development verified; activation gated)**:
  bounded, canonical action/variant IDs and the visible actor's accepted placement
  travel only with contiguous live changes. Player and DM recipients reuse native
  clips; same-ID retries, own HTTP/SSE echoes, checkpoints, resync and later
  visibility never replay an old action. Hidden actors and foreign budgets do
  not enter these packets. Approved projected-floor replay does not grant manual
  control over an off-map creature.
- **Authoritative cloud Cover (owner-approved M5 development)**:
  preserve native wall alignment within the same supported cell, including
  canonical position/facing, without spending movement, actions or resources.
  The server uses trusted per-appearance measurements generated from actual
  native models/retargeted clips and shared wall/destination math, never client
  coordinates or approximate offsets. Native replay validates and interpolates
  the authorized FROM/end once, without an echo save. Model normalization records
  its tile basis so projected floors use their source-map units, not the viewer's
  grid. Regenerate with `npm run resources:cover`; verify with
  `npm run resources:cover:check`. Sampling is local build-time work; production
  does not load FBX, textures, a DOM or a GPU for Cover.
- **Flight**: a per-token airborne travel state using the character's effective
  flying speed. Take flight rises 5 feet. Raise/Lower offer 5, 10, 15 and 20 feet,
  spending one foot of flying movement per vertical foot. Horizontal routes retain
  absolute altitude, not a free terrain-following offset. Walking and flying share
  movement spent; Dash increases each travel speed's allowance without resetting it.
  Lowering exactly to ground lands normally. Drop relinquishes flight for a
  zero-movement-cost fall and ignores flight's own damage protection, not Feather
  Fall or other protections. It does not erase the ability or cancel concentration.
  Base/manual flight stays in Flying speed; reviewed Fly supplies a separate
  scene-owned grant to selected token IDs. Use the higher active speed without
  modifying base traits or granting every character clone flight. Project flight
  policy grants hover protection to every active flying speed, including temporary
  grants only while active. Prone/incapacitated flyers remain suspended, but their
  voluntary movement restrictions still apply. Merely owning/preparing Fly grants nothing.
  Other spell/item flight remains manual. Loss of support or a lower speed interrupts
  a route at its stable checkpoint, refunds its unfinished tail, and falls if unsupported.
  Can hover is a read-only indication of the active flight capability; an animation
  alone never grants flight or protection.
  Safe airborne waypoints and their costs remain in memory during the move.
  Routine saves include the last safe airborne waypoint and its costs at the
  ten-second deadline during long flights, and save again after completion.
  Unfinished routes, animation frames and unresolved fall outcomes are never saved.
- **Falling**: an actual vertical terrain/airborne drop, measured in feet.
  Finish the landing presentation, then roll 1d6 per complete 10 feet, capped at
  20d6; apply temporary HP first, then current HP. Ordinary damage dice do not
  pause the actor in the air; available reaction choices remain before descent.
  The landing clip uses a conservative minimum-damage preview, not an early roll.
  Slow Fall may therefore use a softened normal landing even when the final dice
  leave damage. Positive damage imposes Prone unless immune. Damage avoidance
  does not clear existing Prone or grant a free stand.
  An already-Prone creature retains its exact approved landing; in-place prone
  root offsets are pose rendering, not additional gameplay travel.
  Interrupt damaging routes and refund their untraveled tail. HP, condition,
  completed roll and movement ledger commit with the safe ground checkpoint,
  not an unfinished airborne animation.
- **Prone**: a persisted character condition, not a temporary emote. Hold the
  sleeping/lying pose through idle, turns, rests and reloads. Surface-click
  movement plays the existing forward crawl instead of a stationary lying clip;
  manual reverse retains backward crawl. Stopping returns to prone idle.
  Crawling adds one movement foot per foot traveled, additive with ordinary
  difficult terrain; ordinary attacks have disadvantage. Standing is an explicit
  sheet choice costing half current maximum Speed, rounded down, with no action,
  bonus action or reaction. Do not use half remaining movement or half Dash's
  allowance. Core condition clearing uses this same operation.
  Ground the prone skin and fit any scenery overlap with a bounded render-only
  correction into clear supported space. The unchanged game point remains inside
  the fitted horizontal footprint; placement, map, facing, fall height and movement
  accounting never change to accommodate the pose. Revalidate after scenery
  changes, relax the correction during crawling and clear it when standing.
  Missing supported clearance is an explicit error, not a clipping fallback.
  This presentation fit does not change navigation body-size rules or implement
  squeezing, dedicated-speed exceptions or new posture physics.
- **Fall protection**: available flight/hover, an explicitly active Feather Fall,
  Monk Slow Fall, flat manual reduction and Prone immunity. Prompt for an available
  Monk reaction before descent; its damage reduction is 5 times Monk level.
  Slower descent/softer landing are cosmetic. A deliberate flight Drop uses
  `ignoreFlight` without disabling Feather Fall or Slow Fall. Active flight
  protection is shared by both editions; Stunned movement remains edition-specific.
- **Combat use**: a declared attack, spell or feature that reserves its cost,
  selects targets, resolves any roll, revalidates the actor/board, then commits
  persistent and turn costs. Cancelled/stale/failed uses spend nothing; each completed
  projectile retains its own single-use roll context even when the use is canceled.
  Hits, damage and saves remain manual. Reviewed Fly automatically applies its
  temporary flight grant. Reviewed Enlarge/Reduce and explicit size profiles
  resize creature visuals; other spell mechanical effects remain manual.
- **Targeting profile**: an edition-local reviewed definition or an explicit static
  override in the action companion. All 319 classic and 339 revised core spells
  have an explicit initial-casting definition: 298/314 structured profiles and
  21/25 specific manual cases at base level. Complex or unsupported modes require
  explicit manual confirmation rather than guessed rules.
  Profiles describe range, minimum/maximum allocations, repeated projectiles,
  creature restrictions, sight, area shape/origin and visual duration. Weapon modes
  distinguish reach, thrown and normal/long range, including enhanced variants.
  Candidate legality is shared by availability, preview and final confirmation.
- **Fly effect**: willing Touch targets, including self, explicitly confirmed by
  the caster; Friendly does not imply willing. One target at level 3, plus one
  per higher slot. Grants flying speed 60 for 100 later caster turns (10 minutes),
  tied to the caster's owned spell concentration ID. Every active grant provides
  hover protection in both editions. Retained source flags remain compatible with
  existing effects/backups, not separate switches for effective protection. Casting grants the
  capability, not takeoff. Replacement, concentration ending, expiry, End spell
  and Undo remove the source; preserve natural flight and other active grants.
  Casts and concentration-changing expiry/end operations stage the scene ledger
  with character costs. Character-only copies and unlinked token base-trait saves
  never contain temporary grants. Restore effects before flight support checks.
- **Targeting tags**: saved per-token allegiance, biological creature type and size,
  not humanoid appearance IDs. Defaults are Neutral/Humanoid/Medium. Friendly/Hostile
  are relative sides; neutral tokens are not automatically hostile. Heavy weapons
  use the selected edition's size/attribute rule.
- **Creature size effect**: source-owned recipient sizing, not a base-model or
  character edit. Enlarge/Reduce offers double/half creature dimensions in both
  editions; its object mode remains a manual-sized point reminder. Explicit custom
  profiles can multiply dimensions, become a size or grow to a minimum size,
  relative to the token's base size tag. Recasts of one source do not compound.
  Models, overhead tokens and public player views share the
  scale; end, expiry, concentration loss and Undo restore surviving sources.
  Ground-locomotion cadence compensates for scale without changing world speed
  or rules costs; live size updates preserve the playing clip's phase.
  Saves, space limits, grid footprint, size tags, bonuses and damage remain manual.
- **Combat controls**: Action/Bonus/Reaction choices are separate from free skill
  checks. Combat omits duplicate Search/Study cards while keeping their domain
  definitions and action costs; a DM correction can account for a declared check
  action. Empty Bonus sections explain unavailable/spent options. Saved play
  ordering remains intact. Pace/Style/manual Roll mode use pressed buttons;
  targeting tags live only on Core. Spell cards distinguish fixed base level
  from the expended slot level, and manual/complex targeting gets a compact gear.
- **Casting level selection**: available slot-level buttons live in the targeting
  popup, not spell cards. Preview choices recalculate upcasting while keeping the
  original reservation immutable. Confirmation revalidates that reservation before
  replacing its casting choice; committed costs use the confirmed level. A canceled
  preview spends nothing. Roll-only spell damage retains the last confirmed level.
- **Spell template choice**: supported wall/ring/sphere/dome options are preview
  choices in the same popup. Confirmation revalidates the original reservation
  before committing the chosen template and slot. Static overrides are one
  explicit template; resetting restores the reviewed choices.
- **Spell reminder**: a scene-only recipient list or point marker with a caster-turn
  duration or an explicitly manual-ended lifetime. It does not apply HP, conditions,
  movement grants or other statistics. Declared-target reminders can be pruned
  after manual saves; the last removal ends matching concentration. Recasting
  Mage Hand, Light, Minor Illusion or Simulacrum replaces the previous matching
  source marker and Undo restores it.
- **Spell-effect movement**: a source-owned ongoing effect action, not another cast.
  Measure from its previous origin, preserve duration and concentration, and spend
  the reviewed Action/Bonus action. 2024 Magic actions obey Action Surge restrictions
  but do not enter the spell-casting/slot-use ledger. Moonbeam becomes movable on
  later turns. Stage location, history and costs atomically; failed, canceled or
  stale movements spend nothing, and Undo cannot resurrect an ended effect.
- **Targeting geometry**: 3D five-foot grid distance, feet/center-point area inclusion,
  and terrain/instanced-structure clear-path bounds. Full creature volumes, partial
  cover, door openings and 2014 around-corner propagation require manual confirmation.
- **Active spell area**: a plain source-owned record in combat checkpoints, never renderer
  objects or automatic damage/conditions/creature movement/visibility. Reviewed
  difficult-terrain tags additionally supply ground costs; other areas stay visual.
  Durations tick only on
  later matching caster-token start/end turns. Concentration replacement/ending,
  manual ending and Undo synchronize the visuals. Fixed areas can outlive token
  removal; caster-following and movable source-bound areas cannot. Until-dispelled
  areas have no invented finite timer. Selection previews are never saved.
- **Custom ability**: a saved activation/reminder with either its own use limit
  and reset policy or a link to an existing class pool, never a duplicate pool.
  Definitions/attack overrides and non-turn usage live in an action companion;
  per-turn usage lives in the scene ledger.
- **Play layout**: per-character, per-page section/card ordering and Favorites in
  a separate companion record. Customize mode disables play uses while arranging.
  Favorites move cards rather than duplicating them; their real costs and
  availability never change. Layout reset is page-scoped, not a resource reset.
  General sections and Action categories stack vertically; choice cards within
  each section/category use responsive columns, returning to one column when narrow.
  Bonus actions and Reactions are flat lists, with no generic manual-reaction card.
  Category drag restrictions
  apply only where an Action category exists; flat lists retain mixed-choice
  ordering. Favorites occupies a full row. Only the saving/skill/ability check
  panels themselves sit side by side, each retaining a single-column check list.
  Legendary actions and recharge checks precede Actions by default, including
  legacy orders that do not yet contain those sections. Explicit user reordering
  and existing card/favorite identities remain intact.
- **Health adjustment**: a manual current/max HP bar operation. Damage consumes
  temporary HP before current HP; healing caps at maximum. Temporary HP is separate
  from maximum HP. This is not automatic attack/spell effect resolution.
- **Rest state**: persistent spent Hit Dice and class-use counters in a companion
  record, separate from the primary version-1 character shape but included in
  edition-scoped version-5 character backups alongside custom abilities/usage and play layouts. Recovery follows the
  resource's short/long/daily policy. Rest recovery is unavailable during combat.
- **Short rest**: a declared qualifying game-time rest, not a real-time timer.
  It restores supported short-rest resources and Pact slots, then allows optional
  one-at-a-time Hit Dice healing with Constitution. It does not refill ordinary
  spell slots, Hit Dice, temporary HP or every class ability.
- **Long rest**: a declared qualifying rest restoring HP/slots and tracked
  short/long-rest uses. Hit Dice and resource recovery follow the campaign's
  edition: 2014 recovers at most half total Hit Dice, rounded down with a minimum
  of one, while 2024 recovers all spent Hit Dice. Calendar-day counters require
  an explicit new game day; 2024 Arcane Recovery uses its long-rest reset instead.
- **Compendium entry**: a locally bundled, attributed resource with a
  stable content ID, rules text and explicit automation coverage. It is not a
  humanoid appearance definition or access to a paid rulebook.
- **Compendium destination**: the selected creature or explicitly chosen saved
  character in the standalone sidebar. Browsing does not need an open sheet;
  dragging onto a sheet uses that sheet, while Add confirms its chosen destination.
- **NPC combat profile**: supported attacks, action categories, Multiattack
  choices and use pools derived from the NPC's retained statblock, not invented
  equipment or an assigned player class. Multiattack spends one full action and
  records the chosen sequence's manual attack/damage rolls in history; it does
  not grant interchangeable extra actions. Printed bonuses/ranges remain source
  data. Named edition-compatible spells populate the ordinary spellbook with
  declared casting ability, caster level, slots or innate-use costs. The NPC
  Spellcasting action's explicit activation cost takes precedence over the spell's
  reference time. Self-only spell profiles require the caster as the sole target.
  Other qualified variants, unresolved lists and complex effects stay visibly manual.
  Passive statblock traits remain non-activating references in Non-combat, including
  during combat. Imported combat options remain visible in free play without
  inventing a turn budget; limited resources and spell slots are still enforced.
  Unavailable NPC combat choices remain visible but disabled; native targeting
  failures explain their existing denial rather than hiding the imported attack.
  Attack, damaging spell/NPC, Multiattack, legendary and recharge options do not appear
  in Non-combat. Printed NPC attacks never become Equipment entries.
  Movement summaries include only positive walking/flying/swimming/climbing/
  burrowing speeds, including effective temporary flight. Core > Movement exposes
  all five base speed fields, including zeros. Swim/climb/burrow speeds are saved
  character values; legacy NPC records inherit missing values from their retained
  statblock, while explicit zero overrides remain zero. These rates are references
  for manual adjudication rather than new traversal modes.
- **NPC use pool**: character-local usage in the existing rest companion, with
  optional DM maximum corrections in the action companion. Per-day monster uses
  recover on a long rest. Recharge permits one explicit d6 attempt during a
  subsequent own turn, never an immediate reroll after spending the ability;
  short/long rests restore it too. Legendary uses share a pool refreshed only at
  the start of that NPC's turn. Legendary Resistance shares the legendary UI group,
  not that pool: its own declared day/rest counter and free activation remain
  independent. Applying a replacement resets NPC usage and slots
  atomically with the character; manually added equipment/abilities/spells survive.
  Only statblock-granted spells are retired when replacing a block. Copies and
  portable backups retain independent remaining uses and maximum corrections.
- **Owned equipment**: an inventory instance with quantity, equipped and attuned
  states. Ownership alone grants no equipped bonuses. Supported active effects
  derive effective values without overwriting base ability scores.
- **Prepared spell**: a saved spellbook choice, separate from casting. Casting
  spends an available slot and tracks concentration. Reviewed profiles automate
  targeting, projectile attack rolls, lingering-area visuals and reviewed
  difficult-ground coverage, not hits, saves, damage/healing or other timed effects.
- **Sheet roll**: a shared-dice request using the current derived modifier.
  Generic checks/saves and follow-up damage/healing do not cast, apply effects
  or spend another action. Declared Attack/Cast buttons use the combat ledger.
- **Dice preference**: an issuer's own 3D/digital choice, not a viewer filter.
  Personal browser preferences are keyed by stable participant identity, not a
  short-lived login session. Optional campaign `diceMode` defaults to `choice`;
  DM `on`/`off` overrides are authoritative and preserve those personal choices.
  Each accepted command captures its choice; same-ID recovery returns its
  original result even after settings change. Digital results remain
  host-generated, and an unreadable physical roll never silently changes mode.
  Genuine approved trajectories are shared with authorized peers and the DM;
  replay is deduplicated and never suppressed by the viewer's own preference.
  DM rolls publish their actual captured trajectories separately from canonical
  scene data. Hidden actors/maps and private geometry remain scoped.
- **Character history**: session-memory uses and sheet rolls keyed by saved
  character, separate from token turn budgets and persistent backups. The fixed
  right-hand rail filters All versus the current manual turn. Rolls retain the
  character/turn captured when requested; ending combat/resting does not erase
  them. Unrolled follow-ups remain usable. A completed child roll records its
  original parent sequence and follow-up index; its result replaces that button
  inside the use, without duplicating a top-level row. Pending buttons are disabled;
  failed/cancelled rolls remain retryable. All preserves grouped results; This turn
  shows a later-turn child independently when its parent is outside the filter.
  Scene snapshots retain and validate those links. Undo never removes actual dice results.
  Shared/history tooltips omit physical/digital provenance footers without
  modifying the underlying summaries; values, modifiers and advantage remain.
- **Compact sheet**: labels, counters, actual rules/user notes, validation errors
  and essential warnings remain; redundant tutorials and coverage disclaimers do
  not. Movement Style is a saved per-token dropdown. Pace and roll mode retain
  their existing pressed controls and permissions.
- **Sheet disclosure**: native details/summary regions for lower content, not the
  fixed overview, health/recovery, condition, movement/roll controls or turn
  tracking. Ignore legacy collapsed preferences for those restored fixed areas.
  Keep Pace, Style and Roll together horizontally, with narrow-width wrapping.
  Reconciliation preserves existing open state and live controls;
  personal browser preferences restore new nodes without writing character or
  campaign data. Check panels form three responsive columns, each with a
  single-column list. History remains independently scrollable when open and
  releases its layout column when closed. The title/navigation and explicit
  dialog close controls remain accessible.
- **Character definition**: a reusable humanoid appearance and rig, not a separate
  movement implementation. The prototype characters share the current one-square
  footprint and movement rules.
- **Reference character**: the existing Mannequin, whose established movement
  clips and normalization are preserved while new appearances use compatible
  retargeted clips.
- **Animation role**: a clip used by existing locomotion or traversal behavior,
  such as walking, wall climbing, a ledge grip or landing recovery.
- **Manual action (visual)**: a user-triggered creature-menu performance, separate
  from a cost-tracked sheet action. It does not implement
  combat or consume movement. Dodge returns to its original logical position;
  cover alignment may shift within the same cell. Committed cinematic movement
  must remain protected.
  Cloud Cover's in-cell endpoint/facing is server-authorized as described above;
  a cosmetic clip alone never grants a client an arbitrary placement change.
- **Facing**: one of eight grid-relative headings, independent of camera orbit.
  Changing facing does not translate the creature.
- **Traversal**: a committed terrain transition, including stepping, mantling,
  controlled lowering, hopping, vaulting, wall climbing and falling. Height bands
  use physical feet rather than raw terrain levels.
- **Vault**: a Run-only crossing of a one-cell waist-high obstacle onto clear,
  same-height support. The whole movement must be affordable and cannot end
  midway through the airborne action.
- **Rig compatibility**: verified bone mapping, bind-pose/proportion handling,
  root-motion scale, grounded feet and contact timing. Matching names alone do
  not establish compatibility.
- **Character catalog**: the shared source of playable character identity, labels
  and model metadata.
- **Action catalog**: the shared source of animation and manual-playback metadata,
  so adding a clip does not require independent loading, menu and dispatch edits.

Multi-level map geometry, multiplayer, full combat rules
and guided character progression remain separate work. Free-play movement
allowances and visual actions are not silently converted into turn enforcement.

Campaign settings, characters and scene checkpoints use acknowledged,
revision-checked host transactions. The same campaign rules support an explicit
IndexedDB adapter for storage fixtures and tests. Session-local Undo receipts and
unfinished visuals are not substituted for committed scene/combat history.

## Connected-grid map-building direction (foundation implemented)

The user has replaced the layered shared-world direction with separate grids
for buildings, floors and larger areas. The connected-map data, physical-coordinate,
persistence and targeting foundation is implemented. The visual parametric Build
palette replaces numeric construction controls; automatic outline-to-floor-grid
authoring remains separate work. Sight-gated cross-grid
character projections now render the original creature's model. Live Locations, areas & focus
controls switch local views without transferring creatures. Physical connection
travel and parametric building assemblies are implemented; the closed-outline
builder and actual multiplayer remain further implementation chunks.

- **Campaign location**: a separately rendered physical space within a campaign.
  Optional version-3 `locations` records and per-map `locationId` distinguish
  independent spaces without invented giant offsets. Legacy maps share one
  implicit location until explicit location creation. Spatial queries, targeting,
  occupancy, projections and spell visuals remain within one location; a raw
  coordinate is not an identity shared by every location.
- **Connected grid**: an independently editable and viewable tactical area within
  one location. A building interior, another floor or a larger area can have its
  own grid. Character location belongs to the campaign world, not to whichever
  map a participant happens to be viewing.
- **Building outline**: a closed, straight-line footprint drawn on the map.
  Meeting the first endpoint completes the outline. The simplified tool starts
  with Build and a height choice, using 10-foot floor increments. It generates
  a hollow building and separate floor grids rather than filling a solid box.
  Cut/carving in the builder is undecided and deferred; curved outline editing
  and circles are later work; whole-floor removal and rectangular cutouts are
  already available for parametric structures. The separate curved-volume
  foundation and playable shape proof do not implement that closed-outline
  workflow. Parametric rectangular buildings and turrets already generate
  connected floors through the illustrated Build controls.
- **Grid connection**: a link between locations in different grids. Doorways
  and stairs use explicit Enter / Use stairs interactions, transferring only
  the acting creature. Only views following that creature switch maps;
  unrelated participants keep their current view.
- **Logical cavern passage**: a versioned, bidirectional link between entrance
  sides on maps in different campaign locations. Each side can be used once;
  its endpoint follows that map's current grid edge and terrain height rather
  than imposing physical alignment. Chambers and outside destinations begin as
  blank, independently editable maps; multiple entrances may share an outside
  map at distinct sides. Traversal preserves the creature and spends movement,
  checking approach, support, obstacles and occupied landings. Players receive
  only entrance IDs and sides for visible maps, not hidden destinations.
  Physical cavern connections remain separate and continue to work.
- **Magical portal (planned)**: a transport-only connection represented by a
  floating circular gate or vortex, not an ordinary doorway/window opening.
  Portals do not transmit sight or targeting to the destination. Implement
  physical doors/stairs and two-floor sight validation before this later feature.
- **Spatial relationship**: the aligned position, orientation and elevation
  connecting grids within one location in physical feet. These connected grids are not disconnected
  spaces: sight, attacks, flight and falling across openings are required from
  the outset. Walls, floors, ceilings and openings still determine obstruction,
  clearance and landing. Physical links are part of the foundation, not a
  later replacement for doorway-only teleportation.
- **Campaign spatial record**: one creature ID with a map-local position,
  transformed into campaign coordinates in physical feet. Maps carry an origin,
  quarter-turn orientation and physical render scale; camera zoom does not change
  distances. A projection is derived view data referring to that same creature,
  never a second token with its own HP, effects, occupancy or movement budget.
- **Cross-grid projection**: one viewer-local rendering of an off-map creature,
  using its original identity, translated position, elevation, facing and animation.
  The focused character's physical sight query gates the model; Blinded observers,
  invisible targets, walls and floors can hide it. Rendering and ray picking refer
  to the original creature, never an added gameplay token. Ordinary camera
  occlusion still applies. Hiding a roof or moving the DM camera does not grant sight.
  Committed network movement reuses these models; frame-locked synchronization
  and broader vision rules remain future work.
- **Projection terrain context**: render-only supporting ground/floors from the
  visible creature's source-map checkpoint. A bounded sight corridor can join the
  viewed grid to the projection where actual terrain exists, instead of leaving
  an isolated floating sprite. Preserve actual elevations, rotations and scales,
  avoid duplicate active-map surfaces, and keep the creature's real support at
  narrow window edges. Character sight gates the context; hidden/invisible
  creatures and unfocused exterior views do not reveal this token support.
  Interior surroundings render independently of exterior creatures; player
  surfaces use exact eye-to-surface occlusion rather than creature-height samples.
  Preserve native curved solids and clip existing faces, never repartition the
  physical source or add vertical cut caps. Reuse floor appearance consistently
  and avoid coincident grass/floor surfaces. It never adds editable cells,
  navigation supports, gameplay creatures or saved geometry to the viewed map.
- **Interior wall cutaway**: a floor-map view renders the existing physical
  enclosure and its actual window/door cuts without ceiling coverage. Project
  shared source geometry into the current map and clip it to the room/story;
  interior-owned geometry uses the same roofless mesh query. The local wall
  layout is shown to the DM even without a focused creature, separately from sight-gated
  exterior sprites and their terrain context. Never delete physical roofs,
  duplicate authoritative walls, add navigation supports or save the cutaway
  meshes. Exterior rendering and character-sight geometry remain unchanged.
- **Map-aware occupancy**: translate foreign creature positions into the viewed
  grid and compare actual body elevations before blocking movement. Ground,
  supported-surface and flight ranges do not reserve another map's raw local
  coordinates. Real nearby creatures still block at their physical location,
  independently of whether a projection is visible. Local placement/selection
  lookup is scoped to the current map.
- **Participant view**: that participant's focused creature, displayed grid
  and camera. These are separate from shared character locations. A player can
  stay focused on their own character; the DM can explicitly focus a character
  on any map. A view follows its focused creature across transfers, but another
  character's transfer must not change it. Targeting a creature on another grid
  does not by itself change viewing focus.
- **DM location browsing**: selecting or creating an independent location changes
  no actor position, character resource or player viewpoint. Empty-location
  creation is acknowledged on disk before updating the local world. Player views
  follow their active assigned character's authoritative location/area changes.
  Selected-character/party relocation commands and their active-combat policy
  remain a separate milestone; ordinary physical transfers cannot cross locations.
- **Map view change**: a local view transaction, not a creature transfer or turn
  transition. Browsing clears focus; explicit creature focus selects its actual
  map and centers its local position. The live Locations, areas & focus controls preserve
  canonical creatures, character resources, movement spent, combat and shared
  roll history. Each map's camera survives save/reopen independently of other
  local views. Same-map refocusing does not reload terrain or clear its Undo.
  Unfinished movement, actions and terrain gestures block a switch. Failed loads
  roll back the old view; a failed rollback blocks saving and actions until reload
  rather than persisting a partial scene.
  Opening or explicitly activating a character-sheet tab uses this transaction
  to focus its canonical map and local position, never a projected render
  position. Passive token-selection events still update sheets without changing
  viewing focus. Sheet-driven changes use the same loading/ready notifications
  and controls as direct Locations, areas & focus changes.
  Publish combat movement/availability state at both view-transition boundaries:
  the animation loop is paused during the switch and cannot observe its temporary
  busy state. A tab must leave the canonical sprite selected and its turn controls
  ready without another sprite click, while preserving the active turn and costs.
- **Cross-grid creature transfer**: relocation of the same logical creature,
  not deletion and recreation or a character copy. Its stable ID, linked
  character, HP, conditions, concentration, resources and combat/movement ledger
  survive the transfer. Changing grids does not refresh a turn or grant movement.
- **Physical connection**: an optional version-3 scene record connecting two maps
  through an existing doorway, staircase, window or wall opening. Each end stores
  map-local physical feet; intermediate route points use campaign feet.
  A feature reference names
  the owning map and its opening/stair volume IDs, rather than duplicating
  authoritative geometry. Validate references on load/save and derive click bounds
  from those volumes using the maps' physical transforms.
  Doors carry optional `open` and `locked` booleans, defaulting to closed and
  unlocked. An open door cannot be locked. The same fitted, hinged opaque leaf
  supplies rendering, sight and movement obstruction; closing over a creature
  is rejected. The DM may change locks; players may only open/close an unlocked
  door within five physical feet and unobstructed reach of their active assigned
  creature. Persist state with the scene, retain it across assembly reconciliation,
  and reject stale revisions before changing resources or presentation.
  A climbable `window` references exactly one subtractive aperture and declares
  `outsideMapId`; it can represent a bare wall opening, not only a glazed window.
  A supported walk-through arch uses `opening`. Do not infer traversability from
  every arbitrary carve.
- **Traversal popup**: left-click a physical opening or staircase to offer
  Enter / Exit / Use stairs / Fly through for the selected canonical
  creature (or the focused creature when none is selected).
  Keep the prompt to a short question and cost-bearing action buttons.
  Show "Not enough movement." when unaffordable and retain genuine blocker/error
  messages; do not append rule explanations, actor/destination prose or falling
  paragraphs. Nearby clicks open the popup directly. A distant click explicitly
  requests an approach using normal supported movement, not a transfer: move
  toward the source entrance as far as the remaining allowance permits.
  Stop short if unreachable within that allowance; on arrival, offer traversal
  only if its remaining movement cost is affordable. Continue showing actual
  blocked-route reasons rather than treating every unavailable route as exhausted
  movement. Cancel, Escape and outside clicks dismiss an offer without transferring;
  completed walking is never refunded. A new destination, selection or view change
  supersedes the pending offer. No radial action, automatic proximity transfer,
  copied actor, free turn or alternative movement engine.
  Combat approach and traversal share the same turn ledger. Free play keeps its
  existing per-move allowance refresh after the completed walk, before offering
  traversal; do not introduce a combined-click speed cap outside combat.
  Preserve foreground sprite picking, opaque visual occlusion, camera gestures,
  terrain editing and active spell targeting.
  Confirmation revalidates the live route. The creature must be within
  five feet and on the viewed map; combat transfers require its active turn.
  Walking requires support; flying requires an already-airborne creature with
  effective flying speed. Flying approach explicitly pays vertical alignment
  and horizontal travel, then waits for confirmation. Door/window crossings
  preserve campaign-space altitude; stair flight pays its explicit route rises.
  Validate continuous support, real stair rises, swept standing clearance,
  occupied landings and remaining allowance. Include the approach, elevation and
  prone costs using the existing five-foot movement convention.
  Reserve movement, keep a safe source checkpoint, and acknowledge the destination
  with its completed cost before finishing the reservation. Restore/refund a
  failed load/save; a failed rollback requires reload and blocks partial saves.
  Free-play physical travel completes the per-move allowance, but a zero-distance
  map-only switch must not erase the cost of standing.
  A locally selected sprite also follows its confirmed crossing or physical
  lower-map landing, even without sheet/map focus. Unselected background actors
  do not move a view deliberately watching another creature.
  Other views and canonical actor identity,
  resources, combat and turn remain intact. Transfers remain atomic save
  operations. For ground window crossings, the following view switches first,
  then plays grounded climb/recovery clips forward for entering and reversed for
  exiting. Keep partial poses unsavable, permit presentation frames while input
  stays busy-blocked, and settle the final pose before committing the cost.
  Background transfers do not steal an independent view. Above a stairwell, render only the real connected
  lower treads as read-only context; the current floor still occludes them.
- **Opening hold**: saved `ledge` pose with map-local `world` and `openingId`,
  bound to the exterior of a real climbable aperture. Validate the wall/sill grip,
  exterior body clearance and owning map before capture/restore. Unsupported
  Climb out ends in this hold, not an automatic fall. A normal window crossing
  costs 5 ft in/out, separately from paid approach/ascent. Do not bill the
  animation clearance arc or force a nearby valid handhold to the opening centre.
  Wall ascent/descent spend double movement: grid totals round to five feet,
  while the opt-in physical profile keeps exact routed feet. As with ordinary
  wall climbing, clear Prone first. Insufficient movement can stop at a safe
  jamb/wall hold across turns. Same-map progress
  must not rebuild terrain or erase editor history. Preserve height through
  normal height resyncs. Render a paused ledge or wall pose, neutralize embedded
  clip translation and align actual hands to the physical grip in the viewed
  map frame, including projections.
  Opening clicks offer crossing only; grid ground/platform clicks provide the
  follow-up climb or free Drop actions, while safe same-map physical floor clicks
  continue directly. Drop clears attachment, animates descent
  and uses shared falling reactions, protections,
  damage and Prone. Like deliberate flight Drop, it relinquishes flight's own
  protection but not Feather Fall or Slow Fall.
- **Physical wall grip**: version-3 `grip` pose stores creature-local `world`
  and `{ mapId, pointFeet, normal, offsetFeet }` for a hand contact on real
  owner-map geometry. Validate the axis-aligned normal, finite reach, hand
  contact, body clearance and map transforms independently of any connection.
  Old opening holds remain readable and can become independent grips when moving.
  Window clicks offer crossing only. Grid ground/platform clicks while held offer a
  climb route or free Drop; safe same-map physical floor clicks continue directly.
  Wall clicks approach, climb and redirect at paid safe
  checkpoints. Preserve normal movement reservations, including interrupted routes
  and the last climb waypoint before a free fall. Grid totals retain five-foot
  rounding; physical totals retain fractional routed costs and shared ground
  terrain pricing.
  Use the authored upward/downward clips rather than teleporting between holds.
  Keep their unwrapped cycle clocks through safe waypoints and resume held clips
  at the sampled phase. Use the existing authored root-height curves for physical
  progress, with short blends only when changing clips/attaching, not hard resets.
  Available clips also animate basic same-wall lateral travel; dedicated lateral
  clips and general corner routing are not yet implemented.
  Solid support is required throughout attached routes. Confirm damaging physical
  opening gaps (all grid-mode gaps) before releasing into a shared animated fall
  and automatic physical catch.
  Apply normal catch damage/protections atomically with the new grip, suppressing
  Prone only for that catch, not by granting a character immunity. Each
  catch measures only unsupported descent to its grip, never distance to ground.
  Keep confirmations brief; catch distances and full-release Drop remain distinct
  in the rules and roll history. A failed catch save pauses and retries without rerolling; failed post-ack presentation
  requires reload and blocks overwriting the acknowledged grip. If damage leaves
  the creature unable to hold, release it into the normal falling pipeline.
  Platform routes can mantle reachable lips or clear nearby real railings from
  a supported wall hold, but never invent a climbing face beneath an overhang.
  Ground-to-window partial approaches also use animated wall movement. Full
  cross-map interactions remain separately confirmed transfers.
- **Fall preparation and landing**: owner-side `FallingController.begin` prepares
  protections/reactions and a guaranteed-impact animation hint, not a damage roll.
  Physical descent and landing/impact finish before `land` rolls and commits the
  resolved outcome. A once-only pre-commit callback settles actual movement and
  placement before the atomic character/scene write. Retry reuses the roll and
  settled movement; a queued post-fall redirect starts after that acknowledgement.
  Run edge falls use a clear standing-body column and real lower support. Their
  vertical descent is not voluntary movement, and a damaging prone landing stops
  the old run unless the user explicitly queued a new destination.
- **Physical support across maps**: query real finite floors/platforms below the
  campaign-space position, using live geometry only for its owner. Interior
  floor holes are not imaginary local ground, and balconies remain physical
  support even when another map owns them. Hidden floors/roofs still block
  flight, navigation and sight.
  Adapter ground-ring positions use the viewed map frame; convert from that
  frame, not the creature's home map, for campaign-space targeting. Read-only
  queries without a live terrain owner use the saved physical geometry.
  Exterior physical floor slabs render independently of visible creature context;
  they retain source ownership, real occlusion and read-only geometry. Picking
  interior cutaway walls and these slabs retains the owning map reference.
  For a lower-map fall landing, stage the destination placement only in that
  fall's character/combat commit so HP, Prone and landing persist atomically.
  Keep the safe source checkpoint while unresolved; retry failed storage without
  rerolling or double damage. After acknowledgement, settle other motion before
  rebuilding a following view. A post-commit presentation failure requires
  reload, never a false rollback of acknowledged damage or position.
  A view change may wait for an already-running character save. Its checkpoint
  flushes must not indefinitely retry SceneNotReady while the view has paused the
  very frames needed to settle; expose the error and release view-busy state.

New campaigns still start single-board. Version-3 scene
checkpoints store independent maps, one campaign-wide creature collection,
shared combat state, a local default view and optional per-map camera histories;
live capture/restore,
host saves and backups preserve inactive maps and their creature poses.
Versions 1 and 2 remain supported without automatic conversion. Explicit
migration preserves physical distances and rescales existing spell-area/history
coordinates exactly once. Participant-view objects keep focus and camera histories
independent, but are not authenticated network participants. Live map/focus
controls are hidden for legacy single-board scenes; those scenes are not
automatically converted.

Cross-grid targeting uses campaign feet, actual geometry from every relevant map,
the active terrain owner's unsaved edits, and stored cover bounds for unrendered
structures. Spell picks transform into campaign coordinates; overlays transform
back into the displayed map. Connected creature sight checks target centre and
head heights from the same observer eye, allowing upper windows without ignoring
physical floors, roofs or walls. Interior base floors are finite half-foot slabs,
not columns of earth extending through floors below.

Connected-player ownership and synchronization still require explicit work;
the durable local host is not an authenticated multiplayer session server.
Terrain ownership continues to follow
[ADR-0001](./docs/adr/ADR-0001-terrain-engine-event-seam.md): each grid needs one
authoritative terrain owner, not duplicate gameplay and renderer height stores.

## Paused shared-world prototype

The retained proof implements bounded solid boxes, hollow box cuts, multiple
support floors, stairs, physical flight clearance and next-floor landing on one
board. Final prototype validation was paused when the direction changed.
The following terms describe that prototype, not the connected-grid plan.

- **Constructed geometry checkpoint**: version-2 campaign scene data contains
  ordered Add/Subtract volumes and stable creature support IDs. Legacy version-1
  heightfield scenes remain valid. Views and Undo/Redo are session-local.
- **Surface navigation**: constructed maps route between clear floor supports
  and stair tops, spending existing five-foot grid costs (double while prone).
  A drop from a platform uses the shared falling lifecycle. Connected version-3
  scenes also support physical wall grips/climbs; standalone version-2 scenes
  retain their supported-floor navigation for this slice. Size-specific
  full-volume creature collision remains future work; heightfield-only maps
  retain their existing traversal pipeline.

- **Layered shared world**: one physical 3D board with common coordinates and
  real elevations. Floors can be edited and viewed separately without becoming
  disconnected gameplay maps. Stairs, shafts, bridges, flight and falls connect
  space within that same world.
- **Level layer**: a named authoring and visibility group, such as a basement,
  ground floor, upper floor or roof. The prototype can isolate and hide layers;
  locking and duplication remain planned. Hiding a layer does not remove its physical geometry
  or change collision and traversal.
- **Prototype structure**: editable constructed geometry, including walls, floors,
  ceilings, roofs and openings. A structure can span level layers and belongs
  to the shared world rather than being a raised terrain rectangle.
- **Walkable surface**: a valid support at a position and elevation. Multiple
  surfaces can occupy the same horizontal map position, such as a path beneath
  a bridge. Navigation, landing, flight clearance and saved token support must
  distinguish those surfaces.
- **Volume edit**: a bounded 3D addition or subtraction that can produce solid
  geometry or actual empty space, including cave chambers, tunnels and arch
  openings. Lowering a heightfield alone is not a hollow volume.
- **Hybrid authoring (prototype)**: combine outdoor terrain sculpting with
  editable construction and targeted volume edits. The revised builder keeps
  outdoor sculpting and simplifies construction; carving is not currently
  required.
- **Grid-aware detail**: preserve five-foot-grid gameplay while allowing smooth
  curves, thinner walls and sub-grid construction dimensions. Shape detail does
  not silently change movement distances or rules.

## Visual construction and biome structures (implemented)

Clipped ellipsoids, rotated cylinders and convex prisms extend the terrain owner's ordered
Add/Subtract volumes. Their faceted convex boundaries are shared by rendering,
support/ceiling queries, body clearance and physical campaign sight/flight queries.
They are not decorative meshes or staircase heightfield approximations. The
primitive's center/radii remain independent of its clipping bounds so shrinking
a board crops a shape rather than squashing it.

Editable structure records and grouped volumes use geometry version 3. Curves
without authoring records use version 2; legacy box-only version-1 geometry
and the existing campaign-scene versions remain supported. Visibility is still
presentation-only. Undo/Redo, save/reopen, stable surface IDs, physical feet,
map rotation/scale and normal movement accounting are preserved.
Gentle curved ground routes follow the physical support between grid centers.
Fall landings retain their actual position rather than snapping to a different
support height at the cell center. Walking/takeoff clearance accounts for the
supporting slope without relaxing headroom, foreign-map obstruction or step limits.

The illustrated Build palette places walls, turrets, domes, rectangular buildings,
caves and tunnels. Plain walls and battlements share one arbitrary-angle drag
workflow with ghost preview. Select / resize edits diameter, height and applicable
length/width through direct side/corner/top handles as well as numeric fields.
Handle release commits; numeric fields require Apply. Footprints snap to 5-foot
sizes, or half-foot sizes with Shift, with the opposite edge anchored.
Placement, resizing and removal are atomic
Undo/Redo actions. Changing a structure cannot trap a creature, remove its support
or grip, or break a manually linked opening. Angled wall climbing uses real
horizontal unit normals and swept-body geometry, preserving movement accounting.
General curved-wall wraparound and corner routing remain later work.

New rectangular buildings/turrets have a versioned building definition. Default
spacing is 10 feet; custom profiles support taller rooms. Roof rise is not another storey. A linked assembly
owns one finite floor map per storey, stable managed door/window/stair connections,
automatic editable windows, and manually wall-dragged balconies with deck, rails
and doorway. Flat/gabled/hipped/conical/domed/open roofs use the same physical
geometry as support, collision and sight. Convex polyhedra represent pitched roofs.
Turret apertures use the four cardinal wall directions. Stair voids and landing
clearance constrain automatic openings and balcony doors.
Optional `building.windowLayout` version 2 records residential/civic/fortress
spacing, allowed local wall sides and a saved composition seed,
and deterministic dimensions, sill heights, staggered arrangements, blank rows
and tall hall features. Version 3 supports symmetric fortress compositions.
Version-1 spacing recipes are retired; current profiles without the field use
the default automatic layout.
Sparse layouts cap automatic windows at two per facade/floor, and generated
castle turret sides are chosen by their physical inward normals. Manual window
definitions override the automatic pattern and remain editable on any wall.

An optional ground-floor `building.entryDoor` records the south-wall position,
width and height; absent records retain the original centered five-foot door.
The experimental `hearthfold-cottage-v1` is one fixed 20-by-20-foot modular
cottage. `hearthfold-log-home-v1` is a compact 6-by-4-metre log house, and
`hearthfold-village-shop-v1` is a longer 8-by-4-metre shop with a shopfront.
These are fixed, versioned building pilots, not yet a settlement generator.
Authored model proportions, physical openings and linked floors stay aligned;
opaque window panes are closed walls. Their floors rise 1.5 feet above level
ground with a solid intermediate step. The showcase aligns step edges to grid
lines so the neighboring cell centers remain clear and within entry reach.
Entry connections use the saved step height so older pilot geometry remains
valid. Procedural doors lie at the outside face of each physical opening; the
kit's animated doors are not yet integrated. Native wall visuals are derived
from saved structures, and public clients receive only visible-map render
placements, not private building definitions. The physical wall is never removed
when its rendered face is replaced.

The exterior remains the shell owner; interior maps own their slabs and stairs,
not duplicated upper floors in exterior geometry. Small interiors use the normal
minimum tactical grid dimensions with unused margins physically carved away.
Stretching preserves the interior grid lattice, manual content, physical actor
positions and per-floor cameras. A synchronous prepared geometry participant
coordinates topology with the terrain edit. Rejected edits leave both unchanged;
Undo/Redo archives managed interior maps/cameras, never HP, resources or combat.
Occupied removed floors and manual connections are protected. New assemblies
cannot be nested inside owned interior floors. Serialize topology edits against
pending scene writes so an old acknowledgement cannot replace newer floors.
Legacy shells keep their old semantics until an explicit upgrade preview/Apply.

Building profile version 3 stores stable level identifiers, explicit physical
elevations and per-level rectangular openings. New ordinary buildings still start
at 10-foot intervals. Room heights are editable in 5-foot steps with a 10-foot
minimum; changing one shifts higher levels and the roof. Removing an upper slab
preserves higher IDs/elevations. Adding a level never reuses a removed ID. The
base/lowest floor stays, and custom windows/balconies anchored to a removed floor
must be moved or removed first. Occupied moved/removed/cut floors are rejected
atomically. Manual interior geometry moves vertically with its level, while
footprint reframing retains the existing grid lattice.

Stairs are real thin-tread switchbacks with 1.25-foot risers. Repeat alternating
flights and supported intermediate landings for larger gaps; never stretch eight
steps into unsafe jumps. A battlement roof adds stable deck ID 100 at shell height,
with connected stairs and masonry parapets/merlons, not a decorative cone.
The Turret card defaults to this castle crown; Building -> Round retains roofed
round buildings. A separate Castle wall preset exposes battlements with optional
parallel, flush side stairs. Their actual run constrains minimum wall length.

Wall stairs have independent ascent direction, wall side and along-wall offset,
not an implicit dependency on the wall's rotation. Normalization validates the
full stair footprint. Automatic layouts use straight runs through 10 feet and
55-foot-long switchbacks above 10 feet, with risers up to 1.25 feet and sufficient
landing/body clearance. New stair recipe version 2 uses solid masonry flights
stepping progressively wallward, with the highest flight adjacent to the wall.
Each flight needs 7.5 feet outward; higher runs spread out rather than filling
walking space under stacked flights. Saved earlier recipes remain loadable;
explicit editing opts into version 2. Saved walls without layout metadata retain straight
geometry until explicit editing. A position handle slides the stairs; field/button
previews and release-only commits share existing guards, history and persistence.

Grid centres alone are insufficient at stacked stair turns and arbitrary wall
angles. Terrain geometry exposes bounded physical tread/landing anchor points
only for authored wall stairs. Surface navigation joins nearby anchors with the
same paid five-foot edges, step-height/body/occupancy checks and physical support.
Exact swept-body hulls replace over-conservative diagonal AABBs where necessary;
they never relax headroom or permit a free rise. Animation and saved placement
use each approved physical waypoint rather than substituting its tile centre.

Placed structures have centre move handles as well as resize handles. Whole-building
translation moves its finite floor grids, lattice, furniture, manual terrain and
saved local cameras together, including fine half-foot shifts. Footprint stretching
remains a separate grid-reframing operation. Creatures never move with an authoring
edit: editing an occupied structure is rejected until the creatures leave, whether
they are assigned to a managed floor or physically occupy the exterior shell.
Manual links must be unlinked before relocation; independently authored cellar
connections must still fit their real access. Undo restores the prior complete
assembly without reverting character resources or positions.

Cellars are separate editable/excavated structure groups. They may extend beyond
an overlying building, own finite negative-elevation floor maps and preserve the
surface except for deliberate hatches/cuts. Access may be absent, stairs or a
ladder, attached to the exterior or an explicitly chosen building ground floor.
The access hole, landing and stair run must fit their maps and prevalidate body
clearance. Ladder travel animates the real route with doubled vertical cost and
the same canonical turn, identity and save transaction. Editing stays on the
exterior; an Edit cellar selector makes buried groups selectable. Interior
cutaways use the real level ceiling, including the natural ground cap over a cellar.
Curved-mesh rendering preserves finite wall/cutaway bottoms all the way to the
displayed cellar floor. An artificial render cap applies only to unbounded earth;
its original bottom provenance survives convex clipping without entering saves.

Castle, cliffside, mountain and ruined-castle generation now adds one native
Cellar with storage and deeper dungeon levels, extending beyond its keep. Safe
placement respects the active terrain scale, map margins and other underground
structures. The optional `building.cellarLayout` version-1 recipe saves a
`castle-dungeon` style and seed. Managed floor creation uses it to build real
room walls and doorways and name the storage/dungeon areas. Existing floor
geometry is preserved rather than regenerated on load or resize; manually
authored Cellars without the recipe remain unchanged.

Generation passes an explicit authored-cellar protection context through the
building editor. Removing generated underground maps that contain edited walls,
painted terrain, furniture or custom names fails atomically. Ordinary editing,
removal and Undo retain their existing semantics. Seed-locked generation reuses
the saved floor identities and room content; stair access and internal floor
crossings use the existing paid, physically supported travel.

Show underground is a manual Terrain Mode toggle available before selection;
choosing the Cellar tool also enables it. A render-only scene adapter reveals all
cellar outlines and the selected level, with visible candidate previews and
underground resize/move handles. It clones/restores exterior materials, caches
outlines/active floor geometry, bounds large preview grids, and avoids authoritative
world-CSG work on idle frames or pointer drags. Normal rendering returns on disable,
deactivation, interior map changes and disposal. Reveal picking selects a buried
floor without changing gameplay raycasts, support, physical sight or saved state.

Structure display names are shared by map generation, editor menus and clickable
on-map labels. Selected structures retain blue outlines; a cellar's chosen
connection target has a separate gold outline/label without changing selection.
Candidate targets must contain the actual access hatch and landing inside their
inner footprint at the same elevation, rather than merely being on the same board.
Round/rotated footprints are checked physically, and unavailable previous links
remain explicit instead of silently defaulting to another building. Final topology
edits still validate real connection support, obstacles and body clearance.

Partial openings are 5-foot-snapped rectangles on a selected level plane, previewed
without rebuilding world solids and committed on release. Filling, whole-floor
removal, level heights and cellar access share compound history. Ground-floor
cutouts remove the corresponding exterior cap as well as the finite slab.
Falling through a hole transfers to the actual lower support, using the same
landing-placement helper as flight. Do not capture a stable placement in the old
map between finishing a fall route and atomically committing its new-map landing.
Ordinary shallow crossings to foreign stairs/floors still require their explicit
connection, rather than saving a pose on unsupported local terrain.

Building profile version 2 matches rectangular conical/domed roofs to the whole
footprint (pyramid or squared curved vault), while round turret bodies retain round
caps. Rectangular hipped roofs have a real ridge. Version-1 profiles keep their
stored silhouette until an explicit roof/base/feature edit opts into version 2.
The base chooser changes the whole building between rectangular and round, reusing
the existing building/turret recipes and stable structure/floor identities.
Incompatible off-centre features on a round base are rejected, not silently moved.

Selected windows and balconies have reusable edge/corner/centre gizmos. Selection
does not mutate a definition or reset its dimensions. Pointer drags use relative
plane deltas, preserve the opposite edge (or a round feature's centre), preview
without querying whole-world boolean solids, and commit only on release. Size
fields are a secondary precise control. Window dimensions can reach half a foot
and extend across storeys; sill/roof/post constraints remain authoritative.
Window dragging uses half-foot steps and Shift tenth-foot steps; balcony resizing
uses five-foot steps and Shift half-foot steps. Cancellation restores the draft.

Tall window definitions remain one authoring feature and one real facade cut.
Managed connections clip their interaction bounds to each overlapping room,
leaving all floor slabs intact. Narrow openings derive their normal from the
defined wall, not the shortest bounding-box side. Insufficient body clearance
produces an explicit denial. Wide rectangular apertures use the nearby clear
lateral position for ground/flight entry. Slab-edge holds may reference an
interior floor while the canonical actor remains outside; saved grip contacts
must reframe with their actual owner, separately from the actor's current map.

Crossings reuse physical entrance clicks and existing paid travel, climbing,
flight and falling; no radial traversal commands. A window crossing costs 5 feet
at its attachment, with actual approach/ascent charged separately. Window-drop
damage uses the actual fall from the hanging pose to the first physical support,
including balconies, rather than the height of the storey or exterior ground.
Actor-only checkpoints retain cached local map geometry. Map revisions invalidate
physical-floor/interior-wall meshes only when maps or the active terrain change;
idle frames must not repeatedly deep-copy boards or rebuild their meshes.
Point/swept clearance queries use a shared five-foot footprint broad phase for
ordered local operations, final solid fragments and foreign campaign obstacles.
Exact convex checks still decide collision; candidate indices invalidate with
terrain/geometry changes. Range-local support memoization and early visited-state
checks reduce repeated work without caching stale occupancy or turn allowances.

Structure recipes are deterministic, renderer-independent volume data shared by
manual authoring and seeded generation. Town, City and Castle/Fortress have
separate ruined variants, including Ruined Town and Ruined Castle. Settlement
ordinary foundations remain level. Towns use irregular green-side cottages, winding lanes,
gardens and local landmarks; cities use dense trade districts, alleys, a civic
hall and market. Ordinary grand castles join a high keep, residential wing,
great hall, court wings, gatehouse and northern watch around an open-sky
courtyard, retaining outer bastions and real arched access. Compact maps retain
connected halls without cramped wing stairs. Ruin openings leave stair attachment
points clear.
Castle geometry now follows a separate deterministic architecture stream:
citadel/bailey/palace compositions vary keep/wall dimensions and heights, flared
side walls, towers, supporting buildings and gatehouse presence. Locked seeds
repeat exactly; names/colours are not the only differences. Planner bounds include
actual wall rotation and stair footprints so optional buildings do not occupy
the stairs. Existing saved layouts only change on explicit generation/editing.
Rectangular building snaps use immutable, cancellable previews and matched
same-elevation floors. Commit adds ordinary subtractive openings and existing
`kind: 'opening'` connections between stable managed-floor IDs; transient
`buildingJoins` transaction context is not a saved scene/schema field. Scene v3
and buildingAssemblies v1 remain unchanged. Atomic construction Undo includes
poses, floor maps, cameras and owned joins, never historical character resources.
Preview prepares the same assembly transaction without applying it and exposes
a copied, frozen `buildingContext` for authoring only. Commit prepares again
against current actors/resources; unsafe occupied Undo rejects without resetting
positions or paid movement.
Manual snaps adopt both generated members and reject occupied/protected geometry.
Disconnecting a member restores its shared walls before independent editing.
Joined cutaways follow enabled same-level connections and union the individual
room footprints, not an enclosing box. Foreign source rendering uses the native
CSG cells rather than globally refining a large board at every construction cut.
Projected-facing updates remain visual-only and never checkpoint an actor against
the viewed map's geometry. Public render adapters use authorized
`map.floorContext` owner/member/level references, never private `map.building`.
They supply
`getBuildingFloorRenderContext(mapId)` with resolved world-foot ceiling (explicit
null for an unbounded deck), terrain thickness and floor appearance; missing
public context fails visibly rather than reading private structure definitions.
The shared `getBuildingFloorRenderContext(world, mapId)` export delegates to that
hook in public mode; native worlds retain canonical resolution of only
ceiling/thickness/floor appearance for authority projection. Public adapters read
authorized render data directly instead of invoking private scene restoration.
Do not publish `building.signature`: it contains the complete sorted authoring
definition, not an opaque hash. Ordinary castle visual signoff remains open.
Cliffside Castle and Mountain Fortress are explicit terrain-site biomes with
60-square defaults and a 20-square minimum. Full castles fit both 50- and
60-square boards; compact sites retain a keep, four towers and a complete
curtain. Cliff architecture stands on a high painted escarpment with positive
and negative elevations and an arched approach. Mountain architecture emerges
from the lower face of a painted mountain, with below-zero wards and, on larger
sites, an embedded hall. Preserve the mountain heightfield beneath below-zero
structures. Landforms use existing editable grid heights, not new shape types
or added mountain/terrace solids. Buildings, halls and supported stair exits
reuse existing construction/excavation geometry; ordinary wall stairs keep their
saved walkway exit. Revised site recipes use a distinct generated-ID namespace
on regeneration. Existing saved/manual structures and landforms are not
remodeled on load; changes require explicit generation or editing.
Per-structure appearance/names are saved; tint, material and generated-source
metadata survive convex clipping. Original procedural materials share a shader,
and façade details batch into a non-pickable, render-only mesh on terrain rebuild,
never a second collision model or an idle-frame authoring pass.
Linked floor slabs render in a merged batch, with the per-map source meshes kept
as the picking authority. Visibility masks retain construction material attributes.
Eligible natural terrain can contain connected cave/tunnel networks or sparse
intact/broken building landmarks on dry, gentle sites without changing the biome.
All five Underground biomes instead generate full-map interiors. Optional
`terrain.cavern` version-6 recipes save the seed, area kind and entrance sides.
They sculpt existing heightfield terrain: low floors and high irregular rock
ridges. New Caverns place reviewed source-pack stalagmite clusters and rock
columns, while Crystal Spires uses taller tinted stalagmite clusters.
Their seeded scale, orientation and fractional tile offsets are persisted and
their footprint stays within its tile, away from reserved entrances. Higher
density adds nearby cluster members, with a bounded 800-formation budget at the
maximum UI setting. Opaque Cavern formations contribute player sight bounds; the
translucent crystal variants do not. They are scenery rather than solid movement
geometry. Instance-group bounds are invalidated after changes so visible models
are not culled using a previous layout. Map restoration synchronizes the terrain
mesh scale with the authoritative grid and placement scale.
There are no new cave-wall volumes or floor-mask schema. Version-1 previews and
version-2 elevation-pillar recipes remain identifiable for explicit regeneration.
Version-2 authoring baselines are reconstructed before deciding whether an old
generated room has manual edits. The terrain geometry core remains unchanged.

**Dungeon layout** fills the selected grid with connected rectangular rooms and
straight, T-shaped or cross corridors. The review chooses 1-16 rooms and rejects
counts that cannot fit before replacement. The seed determines room partitions,
passages and torch placements; the selected count is saved in the generation
recipe. Explicit **Next Dungeon layout** cycling retains that count and the grid
size, selects a new seed even when locked, and compares merged generated wall
lines so changed doorways alone do not count as a different room layout. Ordinary
locked generation stays repeatable. Cycling uses the same atomic active-map
replacement and safety checks as biome generation. Its warning is enabled by
default; the opt-out is browser-local, saved only on confirmation and reversible
from the Biomes toolbar. Physical wall and doorway geometry remains authoritative,
and existing saved maps are not remodeled on load. Door lintels can obscure their
openings in overhead views even though the ground-level routes remain traversable.

**Underground visual lighting** is map-local presentation, not a gameplay sight
or darkness rule. The Dungeon and five natural underground variants use a fixed
ambient profile and no outdoor sun, regardless of time of day. A reviewed CC0
torch is a removable terrain placeable and is included in newly generated Dungeon
rooms; suitable fungi and crystal-like scenery can also provide local light.
At most eight nearby point lights are active, without shadow maps or wall
occlusion. They follow live placeable changes and the displayed map, and are
cleared on map transitions. Returning outdoors restores the stored sun profile.

Procedural stalagmite/stalactite generation and Build tools have been removed.
Prototype recipe versions 3/4 and their saved construction definitions remain
readable for save compatibility and explicit removal; they are not offered as
new construction tools. Current regeneration uses version 6 and the reviewed
model placeables rather than generating those old construction volumes.
Native ground maps and `map.cavern` references identify the root and connected
side chambers. Cave passage connections retain real supported, paid movement
and separate visual areas, without copying actors or restoring old resources.
Terrain passage features reference bounded `terrainCells` instead of inventing
opening volumes. Existing volume-backed doors/windows/stairs retain their path.
The ordinary terrain renderer shows full wall relief rather than an eight-foot
cap; this pass does not create an overhead ceiling. Cave flora stays on low
floors and outside entrance corridors. Candidate filters treat those depressed
floors as dry cave terrain, not surface water. The grid follows cave floors in
normal viewing and shows all terrain tiles while editing.

Generate explicitly reconciles automatic side areas through the existing
transactional edit participant and scene capture. Same-seed areas keep
their saved content; edited/occupied areas and manual branches block destructive
regeneration. Ordinary capture/load never synthesizes missing cave areas.
Locations, areas & focus can add a native chamber or winding tunnel on a free side, validating
map bounds, overlap, existing entrances and current occupancy before an
acknowledged scene save. The active cavern renders only its own visual area;
outdoor/manual cave shapes and building projections retain their previous paths.

Joined caves share a floor and apply all room/bore cuts after their additive
shells. Editing interleaved structure volumes preserves their CSG slots, so a
chamber edit cannot silently seal its neighbours. Masonry, roofs and rock follow biome palettes.
Generation runs only on explicit Generate, never on a palette change or load.
The Generate control displays its pending/success/error status inline, including
occupied-structure and unsupported-creature denials; it must not fail only in
the console. Generation passes a new random seed transactionally, so failed
attempts retain the prior seed and board. Only one selected biome is aria-pressed.
It preserves manual structures/ground and adopts resized generated structures as
manual. The Structures & landmarks option persists with the map. A generation
pass uses biome budgets: natural 8/220, town 16/800, city 32/1200, castle 21/1100
(structures/volumes), with finite floor-map budgets and the campaign map limit.
Flora avoids structures and paved/site feature footprints.
Generate may enlarge only a fresh empty default 25-square canvas, or an unedited
canvas already automatically sized in this session: town35, city45, castle50,
terrain castles60.
Manual edits, custom dimensions or creatures prevent automatic resizing, and
failed enlargement restores the previous scene. Existing saved maps do not adopt
new layouts or appearances merely by loading.

Previews tessellate only the small candidate shape, not the world's boolean
geometry. Coalesce pointer updates to one render-frame preview; bake authoritative
solids on commit. Preserve old low-level geometry as-is rather than attempting an
ambiguous automatic conversion to editable records.
