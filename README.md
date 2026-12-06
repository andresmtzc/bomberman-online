# Bomberman Online

Recently my 3yr old daughter discovered my iPod touch.\
It had Bomberman Touch 2 installed. She fell in love with Bomberman.\
I used to play Bomberman Online japanese version and then korean Mgame.\
Loved bomberman (:\
So I spent 50usd on tokens to recreate it online due to nostalgia.

[https://bm.upsidesmile.com](https://bm.upsidesmile.com)

Online only\
No single-player mode (yet) only able to test the mechanics solo. So bring a friend.\
Up to 6 in the same room.

No login, no download, no ads, just nostalgia.

If this gets any sort of traction I might continue developing on free time.\
...otherwise enjoyed pushing AI today.

Dedicated to my beautiful Nina

[![Bomberman Online gameplay](https://bm.upsidesmile.com/normal-zone.gif)](https://bm.upsidesmile.com/)

## Install on your phone

- **Android (Chrome).** Open the game, tap **⋮ → Add to Home screen → Install app**, then confirm.
- **iPhone or iPad (Safari).** Open the game, tap **Share → Add to Home Screen**, turn on **Open as Web App**, then tap **Add**.

Launch it from your Home Screen to play without the browser address bar. The game still needs an internet connection. [Open Bomberman Online](https://bm.upsidesmile.com)

## Live game

[![A six-player round in Normal Zone with the timer, player HUD, and Invite friend button](docs/media/guide/live-game.png)](https://bm.upsidesmile.com/)

- **In-game guide.** Open **How to play** for controls, pickups, and animated demos. Switch to **About** for match formats, round limits, survival average, replays, and installation.
- **Kids Mode cheat code.** On mobile, tap **B → A → B → A → B → B → B** during solo practice or the pre-match countdown. **B** counts even while Punch is locked. The heart icon switches to **∞** and a short jingle confirms activation when sound effects are on. You get unlimited hearts and survive falling blocks. Rounds with Kids Mode stay outside survival progression.
- **Custom mobile controls.** Tap the gear, drag the **D-pad**, **A**, and **B** into place, then tap **Done**. Portrait and landscape layouts save separately in your browser.
- **Browser profiles and tab handoff.** Your name and survival progress carry over in the same browser. New profiles get an editable architect nickname. Extra tabs spectate. Select **Play in this tab** to move your player to that tab.
- **Match formats.** Two, three, and five players play free-for-all. Four players play **2v2** and six play **2v2v2**, with randomly assigned teams and friendly fire on.
- **Visible round caps.** If any active player still needs beginner caps, everyone gets up to **4 bombs, 4 speed and 6 flame**. Once all active players qualify, the limits are **8 / 8 / 8**. The countdown shows the shared limits.
- **Survival average.** The HUD shows a percentage after 10 completed multiplayer rounds. Each round counts the share of opposing bombers you outlasted, with half credit for simultaneous knockouts. The rolling 10-round average unlocks full caps permanently when it reaches **50%**. Session standings still show wins.

### Buttons

| Button | Action |
| --- | --- |
| <img src="docs/media/guide/sound.png" width="24" alt=""> **Sound effects** | Toggle sound effects. |
| <img src="docs/media/guide/music.png" width="24" alt=""> **Music** | Toggle stage music. |
| <img src="docs/media/guide/info.png" width="24" alt=""> **Game guide** | Open the How to play and About tabs. |
| <img src="docs/media/guide/edit-controls.png" width="24" alt=""> **Edit touch controls** | Move the D-pad and A/B buttons. |
| <img src="docs/media/guide/reset-practice.png" width="24" alt=""> **Reset practice** | Start a fresh solo round. |
| <img src="docs/media/guide/leave-game.png" width="24" alt=""> **Leave game** | Open the session recap. |
| <img src="docs/media/guide/fullscreen.png" width="24" alt=""> **Fullscreen** | Expand the game to fill the screen. |
| <img src="docs/media/guide/invite-friend.png" width="24" alt=""> **Invite friend** | Share or copy the current game link. |
| <img src="docs/media/guide/dpad.png" width="24" alt=""> **D-pad** | Move on a touch screen. |
| <img src="docs/media/guide/plant.png" width="24" alt=""> **A** | Plant a bomb or throw it with the Power Glove. |
| <img src="docs/media/guide/punch-control.png" width="24" alt=""> **B** | Punch an adjacent bomb with the Punch pickup. |

| How to play | About |
| --- | --- |
| [![How to play tab](docs/media/guide/in-game-guide.png)](docs/media/guide/in-game-guide.png) | [![About tab](docs/media/guide/guide-about.png)](docs/media/guide/guide-about.png) |

## Localization

Language follows your browser’s preferences across the game, guide, and replay screens. It supports **Español**, **Português**, **日本語**, and **한국어**, with English as the fallback.

## Session replays

Click **Leave Game** to see the session standings and replays. Use the date-and-time arrows to revisit sessions played in the same browser. Six players can be in the arena at once, and the standings include everyone who played a round in that session as players came and went.

![Session recap with dated history, round controls, and standings](docs/media/guide/session-recap.png)

The reel plays at **1.25×** with stage music and sound effects. Each win shows the last eight seconds of play and the celebration. Earlier heart losses get up to two seconds of footage on either side. Overlapping footage is grouped under one letter. Tap a letter to jump there or **Finish** to see the winning moment. While watching a letter, **Play all** restarts the current match’s replay. Autoplay advances through the matches and loops back to the first match in the selected session.

While watching a round or heart-loss highlight, select **Share replay**. Use **Copy link** or **Send** to share the moment you’re watching. Anyone with the link can watch the shared session or hit **Play now** to join the game.

![Share replay panel with a clip link and the Copy link and Send buttons](docs/media/guide/share-replay.png)

From the Leave Game recap or a shared replay, select **GIF** to create and download it in one tap. The silent GIF uses one fixed crop that fits all active bombers across the clip.

## Bombers

![All eight bomber colors doing their victory dance](docs/media/bombers.gif)

White, black, green, blue, yellow, red, purple, and orange. Colors shuffle between rounds. With four or six players, you play in pairs and teammates share a color. Friendly fire is on, and the last team standing wins.

## Power-ups

| Icon | Pickup | What it does |
| :---: | --- | --- |
| ![](docs/media/in-game-pickups/bomb-up.png) | Bomb Up | Carry one more bomb at a time. |
| ![](docs/media/in-game-pickups/fire-up.png) | Fire Up | Extend your blast by one tile. |
| ![](docs/media/in-game-pickups/skates.png) | Skates | Move faster. |
| ![](docs/media/in-game-pickups/bomb-kick.png) | Bomb Kick | Walk into a bomb to roll it down the lane. |
| ![](docs/media/in-game-pickups/punch.png) | Punch | Press **Z**, **X**, or **C** facing an adjacent bomb to send it three tiles from where it started. |
| ![](docs/media/in-game-pickups/power-glove.png) | Power Glove | Press **Space** while standing on a bomb you just planted to throw it six tiles. |
| ![Purple star Top Up pickup](docs/media/in-game-pickups/top-up.png) | Top Up | Fills bombs, flame, and speed to the displayed round limits and unlocks Kick, Punch, and Throw. |

### In-game demos

These are the same three demos under **i** in the game.

| Kick | Punch | Throw |
| --- | --- | --- |
| ![A bomber walks into a bomb and kicks it down the lane](docs/media/guide/kick.gif) | ![A bomber punches an adjacent bomb](docs/media/guide/punch.gif) | ![A bomber throws the bomb they are standing on](docs/media/guide/throw.gif) |
| Walk into a bomb with room to roll. | Face an adjacent bomb. Press **Z**, **X**, **C**, or **B** on mobile. | Stand on your planted bomb. Press **Space** or **A** again to throw. |

A blocked landing can send the bomb farther. If it comes down on a bomber's head, they're briefly dizzy and keep their hearts.

### Knockouts and loot

![Blast and falling-block knockouts send six pickups flying](docs/media/knockout.gif)

A knockout can scatter up to six of the upgrades the bomber picked up. Stay to watch the rest of the match.

## Breakable and permanent blocks

**Breakable blocks** burn away and sometimes reveal a power-up. Look for bushes, slabs, rubble, or chests depending on the stage.

**Permanent blocks** stop blasts and stay in place.

| Stage | Breakable | Indestructible |
| --- | :---: | :---: |
| Normal Zone | ![](docs/media/stage-blocks/forest-breakable.png)<br>Bush | ![](docs/media/stage-blocks/forest-permanent.png)<br>Blue rock |
| Columns | ![](docs/media/stage-blocks/columns-breakable.png)<br>Cracked green slab | ![](docs/media/stage-blocks/columns-permanent.png)<br>Carved gold block |
| Brick Vault | ![](docs/media/stage-blocks/vault-breakable.png)<br>Cracked gold slab | ![](docs/media/stage-blocks/vault-permanent.png)<br>Cross-marked stone |
| Tidal Keep | ![](docs/media/stage-blocks/tidal-breakable.png)<br>Gold token | ![](docs/media/stage-blocks/tidal-permanent.png)<br>Dark stone |
| Sand Ruins | ![](docs/media/stage-blocks/sand-breakable.png)<br>Wooden chest | ![](docs/media/stage-blocks/sand-permanent.png)<br>Slate rock |
| Cavern | ![](docs/media/stage-blocks/cave-breakable.png)<br>Blue rubble | ![](docs/media/stage-blocks/cave-permanent.png)<br>Gold chest |

### Hurry Up

In multiplayer and solo practice, permanent blocks fall to shrink the arena as the round runs long. Each stage drops its own indestructible block.

- **1:30 into play** — The round clock switches to **HURRY UP!** and the warning sound plays.
- **1:32 into play** — The first block lands at the bottom-left. The drops climb the left edge and spiral clockwise toward the center, skipping existing permanent blocks.
- **Every 450 ms after the first impact** — Another block lands. A pixel shadow marks each tile **850 ms before impact**, and the block starts falling **610 ms before impact**.

A bomber whose center is on the tile at impact is knocked out immediately, even at full health or during hit protection. In the live game, bombers with Kids Mode enabled survive the impact. The block crushes breakables, pickups, and ground bombs on that tile and stays there for the rest of the round.

At the warning, up to one Top Up per surviving bomber lands on a random clear tile. Any bomber can grab one after it lands. Blasts, rolling or landing bombs, and falling blocks can destroy unclaimed Top Ups.

![Ten falling blocks close off the left side of the arena](docs/media/hurry-up.gif)

## Stages

![The same layout across six stages, with each stage's breakable block burning away](docs/media/stages.gif)

**Normal Zone**, **Columns**, **Brick Vault**, **Tidal Keep**, **Sand Ruins**, and **Cavern**. Each has its own floor, border, and block art. The layout and power-up rules work the same across stages.

## Gameplay math

These are the current values in the [game simulation](game/simulation.js). One tile is **20 game pixels**.

### Movement and upgrades

| Stat | Starts at | Per pickup | Maximum |
| --- | ---: | --- | ---: |
| Bomb capacity | 2 | +1 active bomb | 8 |
| Flame range | 2 | +1 tile in each cardinal direction | 8 |
| Skates level | 1 | +11 px/s in all-desktop rounds, +55/7 px/s with a touch player | 8 |
| Kick, punch, and glove | Locked | Unlocks the ability | 1 unlock each |

In full-cap rounds, a touch player sets the slower speed curve for everyone. Level 8 then moves at **129 pixels per second**, the same as level 6 in an all-desktop round. In beginner rounds, every player tops out at displayed level 4, which moves at **107 pixels per second**. A phone badge marks touch players in the HUD and reflects the controls used in each replay clip.

On a clear lane, movement speed is `74 + boost × (Skates level − 1)` pixels per second. The boost is **11** in all-desktop rounds and **55/7** in rounds with a touch player or in touch practice. The table shows the desktop curve. Divide by 20 for tiles per second or use `20 ÷ speed` for seconds per tile.

| Speed level | Pixels per second | Tiles per second | Time per tile |
| ---: | ---: | ---: | ---: |
| 1 | 74 | 3.70 | 270 ms |
| 2 | 85 | 4.25 | 235 ms |
| 3 | 96 | 4.80 | 208 ms |
| 4 | 107 | 5.35 | 187 ms |
| 5 | 118 | 5.90 | 169 ms |
| 6 | 129 | 6.45 | 155 ms |
| 7 | 140 | 7.00 | 143 ms |
| 8 | 151 | 7.55 | 132 ms |

Desktop and mobile use the same corner assist. When a graze blocks forward movement, your bomber can slide sideways toward a clear lane whose center is within **16 pixels on desktop** or **18 pixels with touch controls** at interior permanent blocks or **11 pixels** at other obstacles. The sideways step is capped at **1.35 times** your normal movement step. A head-on hit against a rock still stops you.

### Bomb fuses

- **Plant.** The starting fuse is **2,500 ms**. The bomb stores your flame range at the moment you plant it.
- **Throw.** The first arc travels **6 tiles in 360 ms**. Each hop takes **120 ms**. Bouncing off a rock, bush, or burning bush adds **120 ms** to cover the hop plus a **50 ms** refund toward the initial arc. The extra refund caps at **360 ms** per throw, so the seventh terrain bounce brings the refund to **350 ms**, the eighth adds **10 ms**, and later terrain hops just cover their travel time. Other blocked hops use up **120 ms** each.
- **Punch.** The first arc travels **3 tiles from the bomb in 360 ms**. Punch hops also take **120 ms** each and use up fuse time.
- **Kick.** The bomb rolls at **142 pixels per second** or **7.10 tiles per second**, about **141 ms per tile**. It can finish its current tile when the fuse expires. When it stops near expiry, its deadline becomes the later of its existing deadline and **200 ms after stopping**.
- **Bonus and chains.** The first kick or punch on a bomb adds **150 ms** once. A bomb whose fuse expires in the air can explode as soon as it lands. Active flames trigger ground bombs immediately, including a bomb that just landed or stopped rolling.

For a throw without a chain reaction, `fuse at landing = max(0, fuse at release − 360 ms + min(360 ms, 50 ms × terrain bounces) − 120 ms × other blocked hops)`. Ten terrain hops take **1,560 ms** including the first arc and add **1,560 ms** to the fuse. With **300 ms** left at release, the bomb lands with about **300 ms** left. The 60 Hz game tick can shift these timings by about **17 ms**. On an empty board, a blast covers up to `1 + 4 × range` tiles, including the bomb's tile.

### Damage and knockouts

- A bomber starts with **3 hearts**. Flames can deal damage for **360 ms** and remain visible for **570 ms**. A hit costs **1 heart** and, if you survive, stuns you for **1,150 ms**. You then get **830 ms** of mobile hit protection, for **1,980 ms** of total protection from the hit.
- A thrown or punched bomb landing on your head stuns you for **250 ms** and costs **0 hearts**. A falling [Hurry Up block](#hurry-up) knocks you out on impact unless Kids Mode is active.
- A breakable block clears after **400 ms**. If it held a pickup, the pickup appears **570 ms** after the blast. An exposed pickup burns and stops that blast from reaching tiles behind it.
- A knockout drops the smallest of **6**, the number of earned upgrades, and the number of eligible landing tiles. Drops prefer clear tiles **2–3 steps away**, then adjacent clear tiles. The first drop launches **150 ms** after the knockout, each successive drop starts **24 ms** later, and each takes **550 ms** to land.
