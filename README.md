# Enshrouded Skill Tree

The skill tree from [Enshrouded](https://enshrouded.com), rebuilt for the browser to look, move and sound like the one in the game. Plan a build, share it as a link, and open links made on [enshrouded-skill-tree.com](https://www.enshrouded-skill-tree.com).

**Live: https://enshrouded-skills.vercel.app**

![The skill tree with a skill card open](docs/screenshot.webp)

## What it does

- The whole tree in WebGL2, drawn from the game's own textures and its own layout settings: pulsing links, class-coloured glows, parallax clouds, class names that fade with the direction you look, and the opening, zoom and card behaviour measured from a 1440p recording.
- Plans by the game's rules: point costs, connections, levels, and the points your player level and explored biomes give you.
- Loads your own character from its save file: skills, level, what it wears and everything in its bags. The file is read in your browser and goes nowhere else.
- Builds carry gear, weapons, spells and a name as well as skills. Worn gear that raises a skill shows on the tree with the game's green badge and "+1".
- 15 languages, using the game's own wording where it has one.
- Works with mouse, keyboard and touch.

| Input | Action |
| --- | --- |
| Click | Open a skill |
| Space | Unlock the skill under the pointer, or the one that is open |
| Right-click or Delete | Refund it |
| Drag, wheel, pinch | Move and zoom |
| Arrow keys, Enter | Move between skills, open one |
| N / B / H | Character, backpack, skills |
| F / T / C / R / P | Search, whole tree, share, reset, settings |
| Esc | Back; on the tree, closes it (H reopens) |

## Your save

Open Character and choose **Load my save**, or drop the file anywhere on the page. With Steam Cloud on, it is `Steam\userdata\<your number>\1203620\remote\character0.ksd` (`character1`, `character2`… for more characters). Chests are kept in the world's save, which is not read, and so is the Flame level, which you can set under Settings.

## Links

Swap the domain of an enshrouded-skill-tree.com link for this site's and the same build opens, with or without a language in the path:

| Parameter | Meaning |
| --- | --- |
| `?shortCode=<24 hex digits>` | A build stored in their database. The ids are random database keys, so they can't be worked out from a build. `api/code.ts` looks one up by reading their public page for it, and caches the answer. |
| `?code=<base64 JSON>` | The whole build in their format. Read and written by both sites. |
| `?focus=<node id>` | Opens one skill. |
| `?b=<base64url>` | This site's own short link: the whole build in about 80 characters, with no database. The format is described in `src/share/compact.ts`. |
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
| `src/core` | Skill data and planner rules, from rossicler's project |
| `src/share`, `api` | Links in and out |
| `tools/build-assets.py` | Packs textures and sounds taken from an installed copy of the game |
| `tools/build-items.py` | Turns unpacked item and enhancement records into `public/items` |

After a game update, `src/core` needs the new data and the two tools a fresh set of extracted files. Issues and pull requests are welcome.

## Credits and licence

- Skill data, planner rules and many translations come from [rossicler/enshrouded-skill-tree](https://github.com/rossicler/enshrouded-skill-tree), which in turn credits [Glitchiz](https://www.youtube.com/@Glitchiz) for some of its assets. This code is licensed the same way, under the [GPL-3.0](LICENSE) or later.
- The save format was worked out with the help of the notes and tools published by [nicolasferreiraxn](https://github.com/nicolasferreiraxn/Enshrouded-Save-Editor), [PeteMichaud](https://github.com/PeteMichaud/enshrouded-save-editor) and [tremtyachiysr-boop](https://github.com/tremtyachiysr-boop/enshrouded-game-editor). The armour and damage formulas are from the first.
- The typefaces are [Alegreya](https://github.com/huertatipografica/Alegreya) and, for the numbers on the tree, [Philosopher](https://fonts.google.com/specimen/Philosopher) (both SIL Open Font License). The game uses Harmonique Display, a commercial font that can't be shipped here. If it is installed on your computer, the site uses it.
- The game's artwork, sounds and text belong to Keen Games and are **not** covered by the GPL. See [NOTICE](NOTICE.md).

This is a fan project, not affiliated with or endorsed by Keen Games.
