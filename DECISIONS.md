# Decisions

Where the brief or the prototype left a choice open, this records what was picked and why.
Rule of thumb from the brief: pick the option closest to the prototype.

## Milestone 1: simulation

**Symmetric map.** The prototype is one-sided: only the east island has flag towers, and the
player's flag sits next to the bunker for scripted raider jeeps to steal. The brief says each
side's flag is hidden in one of six towers and that the AI plays by the player's rules, so both
sides need the same assets. The map is generated for the west half and point-reflected through
the centre (tile `(x, y)` ↔ `(W-1-x, H-1-y)`), so the two bases are identical. The east island
keeps the prototype's tower positions; the west island mirrors them. Island outlines use
even-harmonic wobble so a reflected island lines up with its twin.

**Forward islands.** The prototype put enemy defences on both middle islands. Mirroring
that would stack both sides' guns on both islands, so each side owns one: the north island
belongs to the east side (as in the prototype), the south island to the west side.

**Raids become the opponent.** The prototype's timed raider jeep (`raidT`) is removed from the
rules; the AI commander (milestone 4) replaces it, using the same stock and vehicles as a human.
`systems/raids.ts` keeps the prototype's alarm response: once a flag is taken, the owner's
bunker scrambles up to two drones every 11 s (first after 5 s).

**Who shoots whom.** The prototype's defences only ever had one target (the player). Now:
- Gun turrets: the enemy's commander vehicle (ground or air) and enemy drones.
- Bunker guards (indestructible, the prototype's friendly turrets): any enemy vehicle or unit.
- AA sites: enemy helicopters only.
- Patrol tanks: the enemy's ground vehicle, within their leash (13 tiles from home).
- Drones: the enemy's commander vehicle.
Defences never fight other defences, so the map does not grind itself down with nobody playing.

**What projectiles hit.** As in the prototype, shots from defences do not collide with structures,
and shots from vehicles do. Vehicle shots only hit *enemy* structures and pass over your own
(the prototype player never had walls of their own to worry about).

**Mines** go off under enemy ground vehicles and enemy patrol tanks (prototype: enemy tanks only,
because there was no other enemy ground unit).

**Flags.** A flag revealed by a destroyed tower lies on the ground where the tower stood. If its
carrier is destroyed on land the flag drops there; at sea it returns to the tower site (prototype
behaviour). There is no "return your own flag" action; defending means killing the carrier.

**Defeat.** You lose when the enemy docks with your flag, or when your last jeep is lost with none in
stock (prototype: "no jeeps left, nobody can carry the flag").

**Respawn delay.** 1.5 s after a vehicle is destroyed, 0.75 s after one sinks (prototype: 1.5 s and 0.7 s).

**Turrets need land.** A few prototype turret slots fall in the sea on the mirrored map; turret and AA
placements now require land and are skipped otherwise (the prototype silently turned sea under a
turret into grass).

**Slow motion** on tower collapse (`slowT`) is presentation, not simulation; the sim always runs at a
fixed 60 Hz. The client may slow its own clock in single-player.

**Fixed step.** `step(state, intents, dt)` throws unless `dt` is the fixed 1/60 s, so a caller cannot
silently break determinism. Side 0 and side 1 alternate who acts first each tick so neither has a
systematic edge.

**Unchanged from the prototype:** fuel burns while idle; vehicles do not collide with each other;
heavy vehicles flatten trees (even on a blocked move); the jeep is blocked by trees and swims at 45 %
speed; ground vehicles other than the jeep start sinking as soon as their centre is over water.

**Pathfinding.** A* on the tile grid, 8-way, no corner cutting. If no open route exists (flag towers
are often fully walled in), the planner retries treating enemy destructible structures as passable at
a high cost and reports which structure blocks the next step, so the driver can shoot through it.

**TypeScript 5.9**, not 7.0: 7.0 is the new native compiler and the Vite/Vitest toolchain is
validated against 5.x. Revisit later.

## Milestone 2: render and controls

**Rendering split.** `src/render` builds its scene from a `GameState` once, then reads positions each frame
and reacts to sim events (`treeCrushed`, `structureDestroyed`, `explosion`, ...) for discrete changes.
It never writes to the state. Effects use `Math.random`; they are not part of the deterministic sim.

**Terrain** is a heightfield with two vertices per tile edge. Heights come from distance to the shore
(land rises over two tiles, sea deepens over four), blurred near the coast so shorelines are curves
rather than tile steps. Sand is coloured by height, not by tile, for the same reason. Roads, pads and
the ground under structures stay exactly at deck height. The terrain and trees are split into 16×16-tile
chunks so off-screen parts are frustum-culled; trees in a chunk are one merged mesh, rebuilt when one
is crushed.

**Camera.** Same tilt and distances as the prototype (elevation 0.7, distance 480–1100 depending on
aspect ratio), with the heading fixed north-up in play. Portrait screens get a slightly closer camera
(half-width 170 instead of 200 world units) so vehicles are not tiny on phones. The camera only orbits
on the start and victory screens.

**Single player pauses while choosing a vehicle**, as the prototype did. (Split screen will not pause.)

**Input.** Keyboard: arrows or WASD, Space/J fire, M/E/K mine, Escape/P pause. Gamepad (standard
mapping): left stick or D-pad, A/RT/RB fire, B/X/LT/LB mine, Start pause; it also navigates the bay.
Touch: drag on the left 60 % of the view for a floating stick; fire and mine buttons on the right.
On-screen buttons are shown only on coarse-pointer devices or after a touch.

**Quality presets** (selectable with `?quality=low|medium|high`, menu setting in milestone 5):
high = 2048 shadow map, DPR ≤ 2, explosion lights; medium = 1024 shadow map, DPR ≤ 1.5 (default on touch
devices); low = no shadows, no explosion lights, DPR 1, half the particles. Three.js r187 dropped
`PCFSoftShadowMap`; PCF with a blur radius is used instead.

**Performance could not be measured on a real GPU here.** The container has no GPU; Chromium renders
with SwiftShader on the CPU, which manages 3–11 fps for this scene regardless of optimisation (it is
fill-rate bound). What can be measured is main-thread cost: about 4–5 ms per frame on desktop, 10 ms
under 4× CPU throttle with mobile emulation (6 ms on low), at ~80 draw calls and ~80k triangles
including the shadow pass. That leaves headroom for 30 fps throttled, but the 60 fps and 30 fps targets
still need confirming on hardware: run `node scripts/perf.mjs <url> [throttle] [mobile]` against
`npm run preview` on a machine with a GPU.

## Milestone 3: models, effects, audio

**Models are procedural glTF.** The brief allows CC0 packs or procedural models. Kenney and Quaternius
were not reachable from the build environment, and one consistent style beats a mix of packs, so every
model is defined in `src/render/modeldefs.ts`, exported by `npm run models` (a ~150-line GLB writer in
`scripts/glb.ts`, no new dependencies) to `public/models/models.glb`, and loaded at startup with
Three's GLTFLoader. Parts that move are separate named nodes (`turret`, `rotor`, `tailRotor`, `head`).
Team colours and wrecks are baked as variants (`tank.0`, `tank.1`, `tank.wreck`, ...) because vertex
colours are cheaper than per-instance materials. GLTFLoader renames repeated node names (`base_1`),
so lookups match by prefix.

**Music.** Recordings are used where a public-domain or CC0 *recording* could be verified and
downloaded: helicopter (Valkyries, Edison 1921) and jeep (Bumblebee, US Air Force Band). Wikimedia's
rate limiting stopped the Mars and Mountain King downloads; both have verified candidates listed in
ASSETS.md, and until they are added the tank and launcher play the prototype's synthesised arrangements.
Recordings loop; synthesised tunes loop (Mountain King speeds up each pass, as in the prototype).
Music starts when a vehicle launches and stops when it docks, is lost, or the game ends.

**Sound effects are synthesised** (no sample files) and attenuated by distance from the nearest
player's camera; machine-gun sounds are rate-limited so a long burst does not saturate the mix.

**One mute control.** Everything (effects, music, laugh) goes through one master gain; the sound
button in the bay sets it to zero. The choice is remembered in `localStorage`.

**Skull.** As in the prototype: when a vehicle is lost the wreck burns for 1.5 s, then the skull
laughs for about 3 s (tap to skip after 0.6 s) before the bay opens. On defeat the skull stays behind
the end screen. On victory, fireworks go off over the winner's pad for 12 s.

**Tower collapse:** the tower sinks and tilts over 1.25 s while the sim slows to 30 % for a second
(single player), with debris, a ring of dust, fire and smoke for 14 s, a scorch mark and rubble.

## Milestone 4: AI opponent

**Where it lives.** `src/sim/ai/commander.ts` is pure and deterministic (its own seeded RNG, no
wall clock), so AI matches run headless in tests. It only acts through `Intent`s, the same channel as
a human, so it is bound by the same stock, fuel, armour and docking rules.

**What it may know.** What a player can see: the map, all structures, both commander vehicles, and
flags once revealed. It never reads `hasFlag` or a hidden flag's `towerId`/position; a test moves the
hidden flag to another tower and checks that every AI intent is identical until a tower falls.

**How it plays.**
- *Search*: picks the enemy tower with the lowest cost (distance + 220 per gun/patrol tank covering
  it; AA counts for helicopters). Tanks and launchers besiege: they knock out each gun near the target
  from just outside its reach (tank turret 235 vs gun 215; launcher rockets 420), then the tower.
  Paths that are walled off are breached by shooting the blocking wall.
- *Vehicle choice by purpose*: tank/launcher to breach, helicopter for towers with no anti-air (and to
  intercept), jeep only to grab a revealed flag after the guns around it are cleared.
- *Defend*: when its flag is being carried, or is exposed while an enemy jeep is out, it hunts the
  enemy vehicle (helicopter first, then launcher, then tank); a launcher drops mines by its exposed flag.
- *Self-preservation*: goes home to repair/refuel at 30 % armour, when out of ammo, or when fuel would
  not last the trip back.
- *Movement*: A* paths (see milestone 1), heavy vehicles turn almost in place before driving so they
  stay on the path, routes avoid the side's own pad (driving over it after leaving docks the vehicle),
  a watchdog turns away and replans after 1.6 s without progress, and a reflex stops tanks and
  launchers from driving into the sea.

**Difficulty = reaction time and aim only.** Reaction is intent latency (hard 0.1 s, medium 0.3 s,
easy 1 s) plus how often the situation is reassessed (0.3 / 0.6 / 3 s). Aim is a slowly wandering
error on hull-mounted weapons (±0.03 / ±0.12 / ±0.6 rad) and the heading error at which it fires.
Turret auto-aim and homing rockets are vehicle features and work the same for everyone. Reflexes
that keep a vehicle out of the sea act on the current state, not the delayed decision; otherwise easy
tanks drove off bridges because of their own latency.

**The "scripted competent player"** used in tests (`tests/helpers/scripted.ts`) knows which tower
hides the AI's flag (that is its scripted knowledge) and plays sensibly: launcher-first sieges from
outside gun range, repairs at 40 % armour, clears guns and patrol tanks around the revealed flag, and
hunts the enemy's vehicle with a launcher before sending the jeep. Measured over 30 seeds it beats easy
AI 25 times; the required test uses seeds 1–10.

**Results (seeds 1–10).** AI vs AI (medium): 10/10 decided within 15 simulated minutes, typically
4–12 minutes; most end when one side has thrown away its last jeep, which matches the prototype's rule.
Hard AI vs do-nothing: 10/10 (3–7 minutes). No AI ground vehicle was stuck for 20 s in any match.

**Single player** fights the AI as the east side; difficulty is `?difficulty=easy|medium|hard` until
the settings menu exists (milestone 5).

## Milestone 5: two players and polish

**Flow.** The game opens on a main menu over a slowly orbiting view of the chosen map. Choices: one or
two players, map (three hand-made maps or a random one with a visible, re-rollable number), AI
difficulty, settings. Settings hold graphics quality and three volume sliders plus mute; they are
remembered in `localStorage`. Esc/P/Start pauses; the pause screen offers resume, settings and quit.
End screens offer a rematch or the menu. Quality changes rebuild the renderer immediately, mid-match too.

**Split screen.** Side by side on wide screens, stacked on tall ones. Each half has its own camera, HUD,
minimap, messages, vehicle bay, skull and music; music channels are panned left/right so both themes
can be told apart on one speaker. Devices: keyboard + gamepad, two gamepads (keyboard joins player 1),
or, with no gamepads, a shared keyboard (WASD/F and arrows/Enter) so it can be tried on a laptop.
Unlike single player, the match does not pause while one player is in the bay. Slow motion on tower
collapse is single-player only.

**Maps.** *Two Shores* (the prototype's archipelago, now symmetric), *The Strait* (one causeway through
three islets, everything funnels into it) and *The Atoll* (corner bases, a zig-zag road through a big
central island, outlying islets reached by long bridges). Random maps use the same `MapDef` format; the
generator rejects any layout the world generator refuses or where tanks cannot drive pad to pad, and
tries again with the next draw from the same seed, so a seed always gives the same map.

**AI changes found on the new maps.** Patrol tanks near a revealed flag are cleared before the jeep
goes; a vehicle told to go home while still on its pad drives off first (it cannot dock without having
left); a tower the AI keeps retreating from costs more next time, so it tries another one instead of
repeating a losing attack. A broader change (guard-aware targeting and longer launcher standoff) made
the AI worse in measurement and was reverted.

**Graphics "low"** turns off shadows and the explosion point lights (the only lighting particles have),
renders at device-pixel-ratio 1 and halves particle counts; a test checks this and that switching to
"high" mid-match turns them back on. Frame-rate targets could not be confirmed without a GPU; see
milestone 2.

**Subfolder hosting.** Vite builds with a relative base (`./`); fonts are bundled, models and music are
fetched relative to the page. A test serves `dist/` from `/games/mivtza/` with a plain static server and
plays a few seconds.

**The two-player test** drives player 1 with the keyboard and player 2 with a simulated gamepad (the
page's `navigator.getGamepads` is replaced before load). Player 2 keeps sending jeeps into player 1's
guns until none are left, so the match ends with a real `noJeeps` victory. Routes for the simulated
player come from the sim's own A* on an identical world. It runs at `?speed=6` because the CI browser
renders on the CPU.

## After milestone 5: four more maps

*The Lagoon* (one landmass around a central lagoon), *The Archipelago* (islets; one long central bridge
for tanks, the rest is sea, so towers on bridge-less islets are for the helicopter or a jeep),
*The Canals* (a plateau cut by two canals with three crossings each) and *The Two Rivers* (one continent,
rivers crossed by long bridges). Maps may now cut lakes and channels out of land (`lakes`).

Towers and the bunker must stand on land. A tower drawn slightly off the coast moves to the nearest
spot within four tiles that fits on both mirrored sides; the generator only fails when there is none.

The AI learned two things from these maps: tanks and launchers skip towers they cannot drive to
(checked once per tower with A* on an open map), and the helicopter is sent instead; and after two
failed armoured sorties against the same tower (typically one under the indestructible bunker guards),
it switches to the helicopter, which can bring a tower down in about five seconds of fire.
Measured over seeds 1–10, AI-vs-AI finishes within 15 minutes 8–10 times on every map, and hard AI
beats a do-nothing player on every map tested.

## Distribution and online play

**An installable web app, not an .exe.** Your brothers use Windows and phones; one build serves both.
The game is published to GitHub Pages and installs from the browser (Chrome/Edge on Windows and
Android; Add to Home Screen on iOS). A service worker generated at build time precaches every file of
the version, so the installed game runs offline; a new deploy changes the cache name and replaces it.
A native Windows installer (Electron, ~100 MB) was the alternative; it adds a dependency and covers
only Windows.

**Online = deterministic lockstep over a relay.** The sim was already deterministic, so both machines
run the same game and send only their inputs (five small numbers per tick), `delay` ticks ahead
(4–20 ticks, chosen from the measured latency when the match starts). A tick runs only once both inputs
are known; if the other side is late the game waits rather than guessing ("waiting for the other
player" appears after half a second). Every two seconds both sides compare a hash of the whole state;
if they differ (e.g. iPhone and Windows computing a trigonometric function differently) the host sends
its state and the guest replays from it. A bug found this way: `Math.round(-0.1)` is `-0`, which JSON
sends as `0`, and `atan2` treats the two differently; the wire format now normalises it.

**Relay, not peer-to-peer.** A ~150-line Node server with no dependencies (`server/relay.mjs`, a minimal
WebSocket implementation) pairs two players by a four-letter code and forwards messages. It works behind
any home router, unlike direct WebRTC, at the cost of one free hosting account (Render blueprint in
`render.yaml`). Online games do not pause (the pause menu stays available) and end when either player
leaves.

## The FPV drone (רחפן נפץ)

A fifth vehicle, the modern addition. Five in stock, 20 armour, fast (235), 45 s of battery, flies low
(36 above ground). Firing starts a dive: 0.75 s at 330 px/s with half steering, detonating on the first
enemy structure, unit or vehicle it touches, or on the ground at the end. The blast does 110 damage
within 46 px: a gun turret (70) or jeep (45) dies, a tank survives badly hurt, a tower (260) takes three
drones. A drone that detonates is "expended": it is gone from stock, there is no laughing skull, and the
bay reopens after a second. Like the helicopter it can be shot by anti-air, turrets and homing rockets.
If it docks unused it returns to stock. Its theme is the gallop from Rossini's *William Tell* overture
(public domain, synthesised).

The AI uses drones to intercept a jeep carrying its flag (the fastest answer) and, now and then, to knock
out a gun covering its next target. The drone's dive is steered with the same difficulty-dependent aim
error as every other weapon. Drones made easy AI stronger: over 30 seeds the scripted test player now
beats it 21 times (70 %, was 83 %); the required test (seeds 1–10) still passes. The scripted player
was taught to use its own drones on covering guns, as a competent player would.

Two AI fixes came out of this: on a routine replan the AI keeps its current route unless the new one
is clearly shorter (equal routes round an island made a tank turn back and forth on the spot), and the
AI never fires a drone "opportunistically" on the way, only on purpose.

## Aiming reticle

The drone and the helicopter aim with their nose, which is hard to judge from a tilted camera. Both now
show a marker on the ground: for the drone, where its dive would end if it dived now (it keeps updating
during the dive); for the helicopter, where its machine-gun fire lands, at most at the end of its range.
The marker turns red and pulses when something hostile is on the line. The prediction lives in the sim
(`systems/aim.ts`) and uses the same contact rules as the real dive and bullets; a test checks a real
dive detonates within 12 px of the predicted point. Only locally played sides get a marker (online, you
do not see your opponent's). It ignores the helicopter's small random spread.

## Enemy health bar

A bar floats over the opponent's vehicle (the AI's in single player, the other player's online and in
split screen), green above 60 % armour, yellow above 30 %, red below. It is a billboarded sprite drawn
over everything so it stays readable; your own armour stays in the HUD. Patrol tanks and towers do not
get bars (towers already darken as they take damage).

## Survival mode

A single-player mode on the same maps: the player keeps only their own island; the enemy island's
structures are removed. Waves of attackers come from the far side: light tanks (ground, follow a
Dijkstra flow field to the bunker; water impassable, walls cost more so they prefer to go round but can
break through), gunships (fly straight in) and, every fifth wave, a battleship boss that sails a sea
route (open water preferred, passes under bridges) and shells the base from 380 px offshore. The bunker
is destructible in this mode (2000 hp); losing it ends the run. Best wave reached is kept locally.

Every kill pays points (10 / 16 / 150 for the boss) plus a wave-clear bonus. The shop (opens itself
after each wave, B or the button any time) sells: turret upgrades (3 levels, more damage and rate,
heals the guns), repair (rebuilds destroyed guns and walls), bunker repair, roaming helpers (an escort
tank that patrols near the bunker, a hunter drone that chases gunships), extra vehicles, and the
Armageddon: one charge at a time, it destroys every attacker on the map and takes 45 % off the boss, so
the boss still has to be fought. Purchases travel as an intent (`Intent.buy`), so the sim stays
deterministic and replayable. While the vehicle bay is open the game keeps running in survival (in
CTF single player it pauses), otherwise choosing a vehicle would be a free time-out.

Particle sprites are now capped at a quarter of the view: a smoke puff right in front of the camera
could otherwise black out the screen (seen after an Armageddon near the helicopter).

## Graphics overhaul

Replaces the milestone 2 and 3 look; the presets described there are superseded by the table below.
The simulation is untouched, so matches, replays and online play behave exactly as before. No new
dependencies and no downloaded art: every texture is generated at startup.

- **Models** (`modeldefs.ts`) were rebuilt with bevelled edges, tracks, wheels, bricks and sandbags.
  `scripts/bake.ts` ray-casts ambient occlusion and dust into the vertex colours when `npm run models`
  runs. The alpha channel says what a vertex is made of (paint, metal, stone, cloth...), so one shader
  (`surface.ts`) draws everything without texture files.
- **Ground and sea** (`terrain.ts`, `water.ts`) blend grass, sand, dirt and paving with ragged edges;
  the sea reads the real seabed height for its colour, surf and caustics.
- **Frame** (`post.ts`): HDR with antialiasing, contact shadows, bloom, tone mapping and colour grade.
- **The skull** is sculpted from merged ellipsoids, once, shortly after loading.

| Preset | Shadows | Pixel ratio | Contact shadows | Grass and flowers |
|---|---|---|---|---|
| high (desktop default) | 4096 | up to 2 | yes | full |
| medium (touch default) | 2048 | up to 1.5 | no | 45 % |
| low | none | 1 | no | none |

Low also skips the HDR frame and uses plain shading (`PLAIN` in the shaders), with simpler lights.

**Automatic detail.** Because no GPU is available here, real frame rates are unknown. `autodetail.ts`
therefore watches the frame rate and sheds resolution, contact shadows and grass one step at a time
when it stays under 48 fps. If two steps do not help (a display capped at 30 Hz), it gives them back.
It is off when `?quality=` is in the URL, so tests and screenshots are repeatable.

**Cost.** On high about 150 draw calls and 0.75 to 1 million triangles including shadows. In software
rendering, low runs at about 8 fps against 13 before the overhaul, mostly from the more detailed models.
The driving, tower and music browser tests now run on low, since software rendering manages under
1 fps on high; the visual test still covers the default presets (high on desktop, medium on mobile).

## Seat view (POV)

V, gamepad Y or the camera button (comma for player 2 on a shared keyboard) steps through the overhead
camera, a chase camera (next section) and a view from inside the vehicle. It works in every mode, per player, and the choice is remembered.

- **Steering is relative to the vehicle**: left and right turn it on the spot or while driving, up drives,
  down reverses at 55 % speed. `src/input/driver.ts` turns that into ordinary intents plus a `gear`, so the
  sim stays deterministic and online play works. Without a `gear` the sim behaves exactly as before, so the
  overhead controls and the AI are unchanged. Turning is slower than the sim allows, or the view would spin.
- **Weapons that aim themselves** (tank turret, launcher rockets) only pick targets within about 37 degrees
  of straight ahead in this view. Shooting at something behind you is baffling from the seat.
- **Online**, both players should be on this version: an older copy ignores the gear and would keep having
  to resynchronise.
- The crosshair uses the sim's own hit rules (`sightPoint`). The sim has no vertical aiming, so a wall right
  below the helicopter still counts as the target, and the crosshair drops to the bottom edge to show it.
- The camera (`src/render/pov.ts`) rides on the vehicle model and swoops between the two views. With
  reduced motion it cuts instead, and does not lean or shake.

## Chase camera

The seat turned out to show too little of the battlefield, so there is a third camera behind and above the
vehicle. It shares the seat view's steering, crosshair and targeting.

- It swings round with a short lag, so turning feels like the vehicle turning and not the world.
- With a fortress right behind the vehicle it rises and moves in to look over it. Low walls do not count.
- Players who had the seat view on start with this camera instead.

## Sound, second version

The first effects were one filtered noise plus one oscillator each, and there were no engines at all.

- **Effects are computed as samples** (`src/audio/dsp.ts`): a crack, a body, a sub-bass drop, a tail and debris
  per effect, with several takes so repeats differ. It is plain arithmetic, so tests can check levels and loops.
  Guns, shells and explosions also have public-domain recordings laid over them.
- **Placement**: stereo direction follows the player's camera, distance muffles, and far sounds are mostly echo.
- **Engines** run for the five nearest vehicles, with pitch following speed. They are kept well under the guns
  because they never stop.
- **Mix**: a compressor on the effects, a limiter at the end, and the music dips briefly under explosions.
- **Music**: orchestra recordings for four of the vehicles. The drone (and later the boat) has a synthesised tune, now with
  layered players, a hall and timpani instead of a bare square wave.

## The missile boat (סירת טילים)

A sixth vehicle that turns the sea from an obstacle into a road.

- **Water only.** It cannot go ashore and does not sink. Bridges are too low, so a causeway is a real barrier
  and the choice of side matters. The bow needs water as well as the middle, so it does not poke into beaches.
- **The dock.** The generator picks the open-sea water nearest to each pad (clear for a tile all round, joined to
  the map's rim) and mirrors it, so no map needed editing and random maps get one too. Tests check every map:
  both docks are joined by sea, and at least two enemy towers are within missile range of open water.
- **Weapons.** Fire is a gun that turns to targets by itself, so it can shoot broadside while running. The mine
  button launches homing missiles at whatever lies ahead, flag towers included. Unlike mines they repeat while
  held. Ten missiles take about two towers; then it has to go home.
- **Only the jeep carries flags**, still. The boat escorts it, or catches it swimming.
- **AI.** Medium and hard raid coastal towers by sea about one sortie in four. When a boat shells its towers, any
  AI answers with its own boat or the helicopter. On easy it does not raid: with raids, the scripted
  average player no longer won often enough.
- Boats expose flags on islets quickly, which showed that the AI kept sending the same vehicle against guards it
  could not clear. It now changes vehicle after each failed sortie, and after three risks the jeep.
- The boat's theme is the traditional *Sailor's Hornpipe*, synthesised from notes.
- **Online**, both players must be on this version: an older copy does not know the vehicle or the docks.
