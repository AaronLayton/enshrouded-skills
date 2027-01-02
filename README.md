# Enshrouded Skill Tree, Gear and Map

The skill tree, character screens and world map from [Enshrouded](https://enshrouded.com), rebuilt for the browser to look, move and sound like the ones in the game. Plan a build, share it as a link, and open links made on [enshrouded-skill-tree.com](https://www.enshrouded-skill-tree.com).

**Live: https://enshrouded-skills.vercel.app**

![The skill tree with a skill card open](docs/screenshot.webp)

![The world map with every marker shown](docs/map.webp)

![The Character page wearing a full set](docs/character.webp)

## What it does

- The whole tree in WebGL2, drawn from the game's own textures and its own layout settings: pulsing links, class-coloured glows, parallax clouds, class names that fade with the direction you look, and the opening, zoom and card behaviour measured from a 1440p recording.
- Plans by the game's rules: point costs, connections, levels, and the points your player level and explored biomes give you.
- Plans gear on the game's Character and Backpack screens: every item in the game with its own picture, card, rarity, level and enhancements, and a figure that wears the armour. Search by name, skill or stat, see what it all adds up to, or have it fill in the best set for damage, survival or both, from every item or only the ones you own.
- The whole world map, drawn the way the game draws it, with nothing hidden: about 7,200 places in 43 kinds (altars, spires, roots, vaults, dungeons, bosses, craftspeople, lore, chests, updrafts, grappling points and more), 19 ores and minerals in the ground, and where every plant and loose resource can be gathered. Filter, search, list by region, drop a waypoint and share a link to a spot.
- Search for any item and see everything that can give it: chests, bosses, enemies, animals, fishing spots, barrels and crates, veins and plants, with the chance at each place and the best places first. Ordinary enemies and animals show up only here.
- Shows how far you have got: load your character's and your world's save, and the map shades what you have not uncovered, ticks what is done, and lists what is left in each region.
- Shows every storage chest in your world where it stands, and finds which one an item is in. Drag things between chests, combine, split, sort one or all of them, make items if you like, undo any of it, and download the result as a new save.
- Point at a marker to see what is there, in the game's black item card: the gear itself, what a chest always holds and what it can draw with the chances, a boss's level and loot, the full text of every lore note, which fish bite, and what else is close by.
- Loads your own character from its save file: face, hair, skills, level, what it wears and everything in its bags. The file is read in your browser and goes nowhere else. Gear can then be picked from what you own.
- Keeps builds in your browser, and shares them as links that carry skills, gear, weapons, spells and a name.
- Worn gear that raises a skill shows on the tree with the game's green badge and "+1".
- 15 languages, using the game's own wording where it has one.
- Works with mouse, keyboard and touch.

| Input | Action |
| --- | --- |
| Click | Open a skill |
| Space | Unlock the skill under the pointer, or the one that is open |
| Right-click or Delete | Refund it |
| Drag, wheel, pinch | Move and zoom |
| Arrow keys, Enter | Move between skills, open one |
| M / N / B / K / H | Map, character, backpack, chests, skills |
| On the map, right click a kind in the list | Show only that kind, and again to go back |
| On the map: 1 / 2 / C | People & places, markers, recenter |
| On the map: 3 / G | 3D land or flat map, walk or fly |
| On the map: 4 | The voxel world and back, where its data is at hand |
| In 3D | Drag to move, right-drag to turn, W A S D, Q / E; on foot Shift runs and Space jumps |
| On the chests | Drag to move or combine, Shift-click to send to the other open chest, Z / Y to undo and redo, ← → to turn the plan, C to show all of it |
| F / T / C / R / P | Search, whole tree, share, reset, settings |
| Esc | Back; on the tree, closes it (H reopens) |

## Your save

Open Character and choose **Load my save**, or drop the file anywhere on the page. With Steam on Windows it is normally `C:\Program Files (x86)\Steam\userdata\<your number>\1203620\remote\character0.ksd` (`character1`, `character2`… for more characters). 

The world's save, `world0.ksd`, is in the same folder. On the map, load both together: the character's knows which land is uncovered and what was found, the world's knows its altars, its Flame level, and which bosses, roots, vaults and special chests are done. A chest with something that lies nowhere else counts as done once you have that item. The game does not record the other chests, the fishing spots or about 60 of the points of interest, so those are shown without a tick, and "Show only what I have not got yet" leaves them out until you click them in the list.

On Chests, load `world0.ksd`. Your save is never written to: what you move about there goes into a new file that you download and put in its place yourself, with the game closed. Everything in it other than the chests you changed is carried over byte for byte, and the file is read back and checked before you get it.

## Links

Swap the domain of an enshrouded-skill-tree.com link for this site's and the same build opens, with or without a language in the path:

| Parameter | Meaning |
| --- | --- |
| `?shortCode=<24 hex digits>` | A build stored in their database. The ids are random database keys, so they can't be worked out from a build. `api/code.ts` looks one up by reading their public page for it, and caches the answer. |
| `?code=<base64 JSON>` | The whole build in their format. Read and written by both sites. |
| `?focus=<node id>` | Opens one skill. |
| `?b=<base64url>` | This site's own short link: the whole build in about 80 characters, with no database. The format is described in `src/share/compact.ts`. |
| `?map=<x>,<z>,<zoom>`, `&pin` | A spot on the map in the game's own metres, and a waypoint on it. |
| `?3d`, or `&3d` after a spot | The map as a landscape. |
| `&g=<base64url>`, `&n=<name>` | With `?b=`: the gear (`src/gear/gear.ts`) and what the build is called. |

## Running it

```sh
npm install
npm run dev     # http://localhost:5173
npm test
npm run build
```

`/api/code` is a Vercel function, so `?shortCode=` links need `npx vercel dev` or a deployment.

| Path | Contents |
| --- | --- |
| `src/render` | The WebGL renderer. `config.ts` holds the game's look: sizes, colours, pulse, parallax |
| `src/ui` | The HUD, cards, dialogs and input |
| `src/gear`, `public/items` | Save reader, gear rules and the item data |
| `src/figure`, `public/figure` | The figure that wears the armour, and its models |
| `src/storage` | Reads and writes the chests of a world save, and sorts them |
| `src/map`, `public/map` | The map's renderer, its places, and progress read from saves |
| `src/core` | Skill data and planner rules, from rossicler's project |
| `src/share`, `api` | Links in and out |
| `tools/build-assets.py` | Packs textures and sounds taken from an installed copy of the game |
| `tools/build-items.py` | Turns unpacked item and enhancement records, and the game's item pictures, into `public/items` |
| `tools/voxels.ts` | Shows the voxel world under `/world3d/` while developing. It looks for `serve_viewer.py` in `../enshrouded-extract`, or in the folder named by `ENSHROUDED_EXTRACT`. That folder holds data unpacked from the game and is not part of this repository, and builds leave the mode out |
| `tools/build-storage.py` | Turns unpacked item records into `public/items/storage.json`: how high each item stacks, and its kind |
| `tools/build-figure.py` | Turns unpacked armour, face and hair models into `public/figure` |
| `tools/build-map.py` | Turns unpacked terrain maps, markers and placed objects into `public/map` |

After a game update, `src/core` needs the new data and the five tools a fresh set of extracted files. Issues and pull requests are welcome.

## What is exact, and what is not

Positions, names, pictures, item numbers and skill rules come from the game's files. These parts are worked out or judged by eye:

- The best-set planner is an estimate. The game does not publish how damage and armour meet, and effects that only sometimes apply count for a fifth.
- What chests can hold, and the chances, follow from the weights in the game's files. One kind of chest was compared with a published table and matched. How a draw picks between weapons, armour, rings and shields is not known, so gear shows the chance of each rarity and which pieces are less common, but no chance per piece.
- Saves written by the Chests page follow the layout of saves the game wrote, checksums included, but have not been tried in the game yet. Only worlds last saved by a current version of the game can be read there. What is in kilns and other stations is not shown.
- Telling a chest is done by the item in it was compared with chests the game does record, and agreed for about 19 in 20.
- How fast the shroud drifts on the map, and how contour lines thin out from afar.
- The figure's pose and lighting. Both body types share one set of body models.
- Ore veins are read from the terrain's own voxels, as 16 m squares. Which materials a column of ground holds was worked out by comparing tiles, so a square may be wrong here and there; how deep the ore lies is not read.
- What enemies leave behind, and how likely, comes from the game's files. Which enemies come out of a mixed spawn point is drawn by weight; where a spawn point draws from several groups, how the groups share the total is an estimate, and so are "~3 here" and the chances there.
- Not on the map: about 7,600 random pickups whose contents the files do not say. For random gear the files do not say how the sorts are mixed, so a piece is listed without a chance.

## Credits and licence

- Skill data, planner rules and many translations come from [rossicler/enshrouded-skill-tree](https://github.com/rossicler/enshrouded-skill-tree), which in turn credits [Glitchiz](https://www.youtube.com/@Glitchiz) for some of its assets. This code is licensed the same way, under the [GPL-3.0](LICENSE) or later.
- The save format was worked out with the help of the notes and tools published by [nicolasferreiraxn](https://github.com/nicolasferreiraxn/Enshrouded-Save-Editor), [PeteMichaud](https://github.com/PeteMichaud/enshrouded-save-editor) and [tremtyachiysr-boop](https://github.com/tremtyachiysr-boop/enshrouded-game-editor). The armour and damage formulas are from the first. How much a shield blocks was worked out from the numbers the game shows, so it may be a point off on some shields. The layout of storage chests was first described in the last, and the checksum is [xxHash](https://github.com/Cyan4973/xxHash).
- The typefaces are [Alegreya](https://github.com/huertatipografica/Alegreya) and, for the numbers on the tree, [Philosopher](https://fonts.google.com/specimen/Philosopher) (both SIL Open Font License). The game uses Harmonique Display, a commercial font that can't be shipped here. If it is installed on your computer, the site uses it.
- The game's artwork, sounds and text belong to Keen Games and are **not** covered by the GPL. See [NOTICE](NOTICE.md).

This is a fan project, not affiliated with or endorsed by Keen Games.
