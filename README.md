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

[![Bomberman Online gameplay](https://bm.upsidesmile.com/normal-zone.gif)](https://bm.upsidesmile.com/)

## Bombers

![All eight bomber colors doing their victory dance](docs/media/bombers.gif)

White, black, green, blue, yellow, red, purple, and orange. Colors shuffle between rounds. With four or six players, you play in pairs and teammates share a color. Friendly fire is on, and the last team standing wins.

### Sprite animations

![White bomber walking left, right, up, and down, throwing a bomb, and punching a bomb](docs/media/bomber-sprite-animations.gif)

## Power-ups

| Icon | Pickup | What it does |
| :---: | --- | --- |
| ![](docs/media/in-game-pickups/bomb-up.png) | Bomb Up | Carry one more bomb at a time. |
| ![](docs/media/in-game-pickups/fire-up.png) | Fire Up | Extend your blast by one tile. |
| ![](docs/media/in-game-pickups/skates.png) | Skates | Move faster. |
| ![](docs/media/in-game-pickups/bomb-kick.png) | Bomb Kick | Walk into a bomb to roll it down the lane. |
| ![](docs/media/in-game-pickups/punch.png) | Punch | Press **Z** facing an adjacent bomb to send it three tiles from where it started. |
| ![](docs/media/in-game-pickups/power-glove.png) | Power Glove | Press **Space** while standing on a bomb you just planted to throw it six tiles. |

### Throw and punch

| Glove throw | Punch |
| --- | --- |
| ![The white bomber throws a bomb over the arena](docs/media/throw.gif) | ![The yellow bomber punches a bomb toward another bomber](docs/media/punch.gif) |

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

- **2:00 into play** — The round clock switches to **HURRY UP!** and the warning sound plays.
- **2:02 into play** — The first block lands at the bottom-left. The drops climb the left edge and spiral clockwise toward the center, skipping existing permanent blocks.
- **Every 450 ms after the first impact** — Another block lands. A pixel shadow marks each tile **850 ms before impact**, and the block starts falling **610 ms before impact**.

Any bomber whose center is on the tile at impact is knocked out immediately, even at full health or during hit protection. The block crushes breakables, pickups, and ground bombs on that tile and stays there for the rest of the round.

![Ten falling blocks close off the left side of the arena](docs/media/hurry-up.gif)

## Stages

![The same layout across six stages, with each stage's breakable block burning away](docs/media/stages.gif)

**Normal Zone**, **Columns**, **Brick Vault**, **Tidal Keep**, **Sand Ruins**, and **Cavern**. Each has its own floor, border, and block art. The layout and power-up rules work the same across stages.
