"""Turns unpacked Enshrouded world data into the files the map page loads.

    python tools/build-map.py <dir> [data|images|resources ...]

<dir> holds (kfc-parser unpack) un/<Type>/<Type>/*.json for SceneResource,
SceneEntityChunkResource, TemplateResource, MapMarkerRegistryResource,
NpcCollection, DefaultInventoryResource, ItemInfo, SceneRandomLootResource,
LootableItemsResource, DefaultLootLabelCollectionResource,
FishSpawnTableResource, JournalRegistryResource, ActorSequenceResource and
TerraformingEfficiencyRegistryResource; loca/<lang> (the game's text files);
vox/L5_<i> (the tiles of VoxelWorldResource with voxels of a metre); map/<part>.raw with map/meta.json and biome.raw (the textures of
UiMapResource and the biome map); and art/*.png (decoded marker textures).
Writes public/map/*.

Facts this relies on, all checked against a save and real screenshots:
- The world is 10240 m square. Positions are 32.32 fixed point.
- Map pictures start at the north (z = 10240); texture tiles and the biome map
  are stored from the south up.
- Height = baseHeight / 16 + sign(d) * |d|^1.5 / 16 metres, d = detail - 127.5.
- FogZone: first channel is how deep inside a shroud zone, second its level
  (1-10 against the Flame level, 16 always deadly and outside the world).
- What a chest can hold: every item has a tree of labels with weights. A label
  counts when the chest's place or its kind has it, a branch is worth its best
  label times the sum of its children, and an item's chance is its weight over
  all weights. That gives the numbers other sites list for the same chests.
  Next to that a chest keeps what its DefaultInventory says, each thing with a
  chance of its own.
- An item that lies in one place only is known to a save under its own id.
- An enemy turns into what it leaves behind in its death sequence, which picks
  the inventory by the enemy's tags.
- A spawn point brings out between its least and its most, each drawn by weight.
  Some draw by groups, which have limits of their own; how those add up to the
  whole is not in the files, so the middle of each limit is taken.
- The ground is stored in columns of 8 x 8 voxels, x first and then z. Each ends
  with the materials in it, a few bytes at a time and never the same one twice
  in a row. Before those come heights that can look the same, so an ore counts
  only after materials that are common around there.
"""
import collections, functools, glob, hashlib, io, json, os, pickle, re, struct, sys, uuid
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import numpy as np
from PIL import Image

src = Path(sys.argv[1])
root = Path(__file__).resolve().parent.parent
out = root / "public/map"
MAIN = "509feadb-4c60-425f-9c7c-deeefd9b6920"
WORLD = 10240
LOCALES = {"de": "De_De", "en": "En_Us", "es": "Es_Es", "fr": "Fr_Fr", "it": "It_It", "ja": "Ja_Jp", "ko": "Ko_Kr", "pl": "Pl_Pl",
           "pt-BR": "Pt_Br", "ru": "Ru_Ru", "th": "Th_Th", "tr": "Tr_Tr", "uk": "Uk_Ua", "zh-CN": "Zh_Cn", "zh-TW": "Zh_Tw"}

def files(kind):
    return glob.glob(str(src / "un" / kind / "**/*.json"), recursive=True)

def read(path):
    with open(path, encoding="utf8") as f:
        return json.load(f)

def load_text(name):
    raw = (src / "loca" / name).read_bytes()
    start, count = struct.unpack_from("<II", raw, 0)
    text = {}
    for i in range(count):
        p = start + i * 24
        key, offset, length = struct.unpack_from("<III", raw, p)
        text[key] = raw[p + 4 + offset:][:length].decode("utf8", "replace")
    return text

def text_id(guid):
    h = 0x811C9DC5
    for c in uuid.UUID(guid).bytes_le:
        h = ((h ^ c) * 0x01000193) & 0xFFFFFFFF
    return h

# ---------------------------------------------------------------- entities

def chunk(path):
    """Every placed object of one scene chunk, with the parts set per object and its level."""
    d = read(path)
    spawn = d["spawnData"]
    index, parts = spawn["indices"], spawn["components"]
    found = []
    for i, e in enumerate(d["entities"]):
        own, level = [], None
        if i < len(spawn["entries"]):
            a = spawn["entries"][i]["spawnIndexStart"]
            n = index[a] if a < len(index) else 0
            if n:
                first = index[a + 1] | index[a + 2] << 8
                own = [c for c in parts[first:first + n] if c["$type"] != "keen::ecs::StoredSceneId"]
            # Then a byte each: its enemy settings if it has any, and its level.
            mask = spawn["entries"][i]["spawnMask"]
            if "Level" in mask and set(mask) <= {"EnemySettings", "Level", "EnemyMarkerTag"}:
                level = spawn["levels"][index[a + (3 if n else 1) + ("EnemySettings" in mask)]]["level"]
        t = e["transform"]
        found.append((d["$guid"], d["templates"][e["templateIndex"]], *(t[f"position{k}1"] + t[f"position{k}0"] / 65536 for k in "XYZ"), own, level))
    return found

def template(path):
    d = read(path)
    skip = {"CurrentTransform", "RenderTransform", "NetworkLevel"}
    parts = {c["$type"].split("::")[-1]: c["$value"] for c in d["components"]}
    return d["$guid"], {"name": d["name"], "family": d["family"], "c": {k: v for k, v in parts.items() if k not in skip}}

def entities():
    cache = src / "ents.pkl"
    if not cache.exists():
        with ProcessPoolExecutor(8) as pool:
            placed = [e for some in pool.map(chunk, files("SceneEntityChunkResource"), chunksize=8) for e in some]
            templates = dict(pool.map(template, files("TemplateResource"), chunksize=100))
        cache.write_bytes(pickle.dumps((placed, templates)))
    return pickle.loads(cache.read_bytes())

# ---------------------------------------------------------------- pictures

def dds(w, h, code, data):
    head = b"DDS " + struct.pack("<7I44x", 124, 0x81007, h, w, len(data), 0, 1)
    head += struct.pack("<2I4s5I", 32, 4, code, 0, 0, 0, 0, 0) + struct.pack("<5I", 0x1000, 0, 0, 0, 0)
    return Image.open(io.BytesIO(head + data))

def bc7(w, h, data):
    head = b"DDS " + struct.pack("<7I44x", 124, 0x81007, h, w, len(data), 0, 1)
    head += struct.pack("<2I4s5I", 32, 4, b"DX10", 0, 0, 0, 0, 0) + struct.pack("<5I", 0x1000, 0, 0, 0, 0) + struct.pack("<5I", 98, 3, 0, 1, 0)
    return Image.open(io.BytesIO(head + data))

def save_tile(job):
    path, pixels = job
    Image.fromarray(pixels).save(path, "WEBP", quality=90, method=5)

def images():
    meta = {v["debugName"].split("parameters_")[-1]: int(k) for k, v in read(src / "map/meta.json").items()}
    raw = lambda name: (src / "map" / f"{meta[name]}.raw").read_bytes()
    detail = np.zeros((WORLD, WORLD), np.uint8)
    zone = np.zeros((WORLD, WORLD, 2), np.uint8)
    for x in range(10):
        for y in range(10):
            at = np.s_[(9 - y) * 1024:(10 - y) * 1024, x * 1024:(x + 1) * 1024]
            detail[at] = np.asarray(dds(1024, 1024, b"BC4U", raw(f"DetailHeight({x},{y})")).convert("L"))
            zone[at] = np.asarray(dds(1024, 1024, b"BC5U", raw(f"FogZone({x},{y})")).convert("RGB"))[..., :2]
    base = np.frombuffer(raw("baseHeight"), "<u2").reshape(1280, 1280)
    biome = np.load(src / "biome.npy").astype(np.uint8)[::-1]

    # Beyond the edge of the world nothing needs its bumps.
    void = (zone[..., 1] == 16) & (zone[..., 0] == 255)
    detail[void] = 127

    (out / "d").mkdir(parents=True, exist_ok=True)
    # One pixel of the neighbours around each tile, so their edges meet.
    wide = np.pad(detail, 1, mode="edge")
    jobs = [(out / f"d/{x}{y}.webp", wide[y * 1024:y * 1024 + 1026, x * 1024:x * 1024 + 1026]) for x in range(10) for y in range(10)]
    with ProcessPoolExecutor(8) as pool:
        list(pool.map(save_tile, jobs))
    small = detail.reshape(2048, 5, 2048, 5).mean((1, 3)).round().astype(np.uint8)
    Image.fromarray(small).save(out / "detail.webp", "WEBP", quality=90, method=5)

    # Height in two bytes; which land, and whether it is inside the world.
    land = (zone[..., 1].reshape(1280, 8, 1280, 8) < 16).any((1, 3))
    Image.fromarray(np.dstack([base >> 8, base & 255, biome * 16 + land]).astype(np.uint8)).save(out / "base.webp", "WEBP", lossless=True, method=6)
    depth = zone[..., 0].reshape(2560, 4, 2560, 4).mean((1, 3)).round().astype(np.uint8)
    Image.fromarray(np.dstack([depth, zone[2::4, 2::4, 1] * 15, depth * 0])).save(out / "zone.webp", "WEBP", lossless=True, method=6)

    strip = lambda name: np.frombuffer(raw(name), np.uint8).reshape(1, -1, 4)[..., :3]
    ramps = np.zeros((3, 151, 3), np.uint8)
    for row, name in enumerate(["baseGradient", "isolineGradient", "fogZoneBorderGradient"]):
        s = strip(name)
        ramps[row, :s.shape[1]] = s[0]
    Image.fromarray(ramps).save(out / "ramps.webp", "WEBP", lossless=True)
    for name, target in (("fogZoneNormal", "shroud"), ("fogZoneDangerous", "deadly")):
        bc7(256, 256, raw(name)[:65536]).convert("RGB").save(out / f"{target}.webp", "WEBP", quality=92, method=6)
    dds(512, 512, b"BC4U", raw("fogNoise")[:512 * 256]).convert("L").save(out / "noise.webp", "WEBP", quality=85, method=6)

    sheet()

CELL = 96
def sheet():
    """Every marker picture on one sheet, in the order of ART."""
    sheet = Image.new("RGBA", (CELL * 10, CELL * -(-len(ART) // 10)))
    for i, icon in enumerate(ART):
        a = np.array(Image.open(src / "art" / f"{icon}.png").convert("RGBA")).astype(np.float32)
        al = a[..., 3:4]
        # Ours are stored multiplied by their alpha; the browser expects them not to be.
        a[..., :3] = np.where(al > 0, np.minimum(255, a[..., :3] * 255 / np.maximum(al, 1)), 0)
        im = Image.fromarray(a.round().astype(np.uint8)).resize((CELL, CELL), Image.LANCZOS)
        sheet.paste(im, (i % 10 * CELL, i // 10 * CELL))
    sheet.save(out / "icons.webp", "WEBP", quality=92, method=6)

# ---------------------------------------------------------------- markers

# Layers in the order they are listed. Each: group, icon, colour of the disc
# (only for layers the game's own map does not draw).
LAYERS = {
    "altar": ("flame", "mapmarker_flame_altar"), "spire": ("flame", "mapmarker_tower"), "shrine": ("flame", "mapmarker_flame_essence"), "sanctum": ("flame", "mapmarker_flame_essence"), "night": ("flame", "mapmarker_nighttemple"),
    "obelisk": ("flame", "mapmarker_obelisk"), "forge": ("flame", "mapmarker_shroudforge"), "balefire": ("flame", "mapmarker_balefire"), "travel": ("flame", "mapmarker_fastTravel"),
    "root": ("dungeon", "mapmarker_well_plant"), "halls": ("dungeon", "mapmarker_bigDungeon"), "vault": ("dungeon", "mapmarker_challenge_chamber"), "dungeon": ("dungeon", "mapmarker_dungeon"),
    "lair": ("dungeon", "mapmarker_fognest"), "tomb": ("dungeon", "mapmarker_tomb"),
    "village": ("place", "mapmarker_village"), "camp": ("place", "mapmarker_survivorcamp"), "enemy": ("place", "mapmarker_special_enemy_camp"), "farm": ("place", "mapmarker_farm"),
    "mine": ("place", "mapmarker_mine"), "cave": ("place", "mapmarker_cave"), "area": ("place", None), "quest": ("place", "mapmarker_investigation"),
    "boss": ("find", "icon_combat", "Red"), "npc": ("find", "journal_bases_npcs", "Green"), "folk": ("find", "journal_bases_npcs", "White"), "lore": ("find", "journal_icons_misc", "White"), "gear": ("find", "journal_icons_blacksmith", "Yellow"),
    "gold": ("find", "icon_chest", "Purple"), "collect": ("find", "icon_loot", "Turquoise"), "palette": ("find", "journal_icons_barber", "Blue"), "pet": ("find", "journal_bases_animals", "Green"),
    "fell": ("foes", "icon_combat", "Turquoise"), "scavenger": ("foes", "icon_combat", "Yellow"), "vukah": ("foes", "icon_combat", "Green"), "drak": ("foes", "icon_combat", "Blue"), "hollow": ("foes", "icon_combat", "White"), "ancient": ("foes", "icon_combat", "Black"), "wildlife": ("foes", "icon_wildlife", "Green"),
    "respawn": ("way", "journal_bases_beds", "White"), "updraft": ("way", "icon_glider", "Blue"), "jump": ("way", "icon_plants", "Green"), "grapple": ("way", "icon_goal", "Yellow"), "well": ("way", "icon_water", "Blue"), "fire": ("way", "journal_icons_flame", "Red"), "puzzle": ("way", "journal_icons_ancientResearcher", "Purple"),
    "chestgold": ("loot", "icon_chest", "Yellow"), "chestsilver": ("loot", "icon_chest", "White"), "chestwood": ("loot", "icon_chest", "Black"), "fish": ("loot", "journal_icons_fisher", "Blue"),
}
MUTED = {"nighttemple": "nightTemple", "special_enemy_camp": "enemycamp"}
def muted(icon):
    name = icon.replace("mapmarker_", "")
    return f"mapmarker_{MUTED.get(name, name)}_muted"
ART = list(dict.fromkeys([icon for _, icon, *_ in LAYERS.values() if icon] + [muted(icon) for _, icon, *disc in LAYERS.values() if icon and not disc and icon not in ("mapmarker_flame_altar", "mapmarker_tower", "mapmarker_fastTravel", "mapmarker_challenge_chamber", "mapmarker_investigation")]
    + ["mapmarker_tower_locked", "mapmarker_completed", "mapmarker_selector", "custommarkerbase", "custommarker_selector", "mapmarker_waypoint", "icon_ore", "mapmarker_spawn_flame_altar", "mapmarker_hint"]))
BY_ICON = {"tower": "spire", "nighttemple": "night", "obelisk": "obelisk", "shroudforge": "forge", "balefire": "balefire", "fastTravel": "travel", "well_plant": "root",
           "bigDungeon": "halls", "challenge_chamber": "vault", "dungeon": "dungeon", "fognest": "lair", "tomb": "tomb", "village": "village", "survivorcamp": "camp",
           "special_enemy_camp": "enemy", "farm": "farm", "mine": "mine", "cave": "cave", "investigation": "quest"}

# What the game calls a layer, where it has a word for it.
CALLED = {"altar": "Flame Altar", "folk": "Villagers", "spire": "Ancient Spire", "shrine": "Flame Shrine", "sanctum": "Flame Sanctum", "night": "Night Sanctum", "obelisk": "Ancient Obelisk", "forge": "Gem Forge",
          "root": "Shroud Root", "halls": "Hollow Halls", "vault": "Ancient Vault", "dungeon": "Dungeon", "lair": "Shroud Lair", "farm": "Farm", "mine": "Mine", "cave": "Cave",
          "npc": "Craftspeople", "lore": "Lore", "collect": "Collectibles", "chestsilver": "Silver Chest", "fish": "Fishing",
          "fell": "Fell", "scavenger": "Scavengers", "vukah": "Vukah", "drak": "Drak", "hollow": "Hollow", "ancient": "Ancients", "wildlife": "Wildlife",
          "respawn": "Respawn", "updraft": "Updraft", "well": "Water Well", "fire": "Campfire", "puzzle": "Puzzle"}
# Whose side an enemy is on, by what the game's files call it.
SIDES = [("scavenger", "Scavenger"), ("vukah", "Vukah"), ("drak", "Lizard|Drak"), ("hollow", "Skeleton"), ("ancient", "Ancient"), ("fell", "Fog|Spitter|Mushroom|Jelly"), ("wildlife", "Wild|Animal|Bug_|Critter|Vulture|Cyclops_Natural")]
WAYS = [("respawn", "Prop_OpenWorld_SavePoint|Teleport.*SavePoint"), ("updraft", "Upstream_Zone_0"), ("jump", "Zone_ThrowIntoAir_JumpPad"), ("grapple", "Hookshot_Target"),
        ("well", "Prop_NPC_Water_Well|Desertprops_Well|WaterDispenser"), ("fire", "Campfire02_Range|Camp_Bonfire"), ("puzzle", "Puzzle_Solved_Notifier")]
WORDS = {"people": "People & Places", "filter": "Filter Mapmarker", "recenter": "Recenter", "completed": "Completed", "resources": "Resources", "flame": "Flame", "level": "Level", "search": "Search", "shroud": "Shroud", "altars": "Active Altars"}

def clean(text):
    return re.sub(r"\s+", " ", re.sub(r"<[^>]*>", "", text)).strip()

class World:
    def __init__(self):
        self.placed, self.templates = entities()
        self.placed = [e for e in self.placed if e[0] == MAIN and e[1] in self.templates]
        self.items, self.item_names = {}, {}
        for f in files("ItemInfo"):
            item = read(f)
            self.items[os.path.basename(f).split("_")[0]] = item["itemId"]["value"]
            self.item_names[item["itemId"]["value"]] = text_id(item["name"]) if item["name"] else 0
        self.stock = {os.path.basename(f).split("_")[0]: read(f) for f in files("DefaultInventoryResource")}
        self.drops_of = {}
        # What happens when something dies, as far as it leaves anything.
        self.deaths = {}
        for f in files("ActorSequenceResource"):
            d = read(f)
            events = [v["$value"] for part in d["subSequences"] for v in part["events"] if v["$type"].split("::")[-1] in ("TransformToLootEvent", "SpawnEntityEvent")]
            if events:
                self.deaths[d["$guid"]] = events

    def drops(self, guid, depth=0):
        """The items picking, felling or hunting one of these gives."""
        if guid in self.drops_of:
            return self.drops_of[guid]
        self.drops_of[guid] = set()
        t = self.templates.get(guid)
        if not t or depth > 4:
            return set()
        c, got = t["c"], set()
        if "RuntimePickupItem" in c:
            got.add(c["RuntimePickupItem"]["data"]["itemId"]["value"])
        for d in (c.get("ResourceNodePickupDrops") or {}).get("drops", []):
            if d["item"] in self.items:
                got.add(self.items[d["item"]])
        box = self.stock.get((c.get("DefaultInventory") or {}).get("defaultInventory"))
        if box and "Actor" not in c:
            groups = [box["rootGroup"]]
            while groups:
                g = groups.pop()
                got |= {s["item"]["value"] for s in g["stacks"] if s["spawnProbability"] > 0}
                groups += g["groups"]
        for s in (c.get("RandomSpawner") or {}).get("spawnEntries", []):
            for g in s["entityTemplates"]:
                got |= self.drops(g, depth + 1)
        got.discard(0)
        self.drops_of[guid] = got
        return got

def knowledge(operations):
    ids = [o["unlockOperation"]["knowledgeId"]["id"]["value"] for o in operations]
    return sorted({i for i in ids if i})

def part(world, e, name):
    for c in e[5]:
        if c["$type"].endswith("::" + name):
            return c["$value"]
    return world.templates[e[1]]["c"].get(name)

class Loot:
    """What lies in chests, and what enemies carry."""
    def __init__(self, world, have):
        scene = read(next(f for f in files("SceneRandomLootResource") if os.path.basename(f).startswith(MAIN)))
        self.world, self.have = world, have
        self.settings = scene["lootSettings"]
        self.setting_of = {c["nodeId"]["value"]: c["lootSettingsIndex"] for c in scene["lootContainer"]}
        self.labels = {s["id"]["value"]: s for s in read(files("DefaultLootLabelCollectionResource")[0])["lootSettings"]}
        self.random = [i for i in read(files("LootableItemsResource")[0])["items"] if i["labelGroups"]["labels"] or i["labelGroups"]["childGroups"]]
        special = scene["specialItems"]
        anywhere = {i["itemId"]["value"] for i in self.random}
        times = collections.Counter(s["itemId"]["value"] for s in special)
        self.fixed = collections.defaultdict(dict)
        self.only = collections.defaultdict(list)
        for s in special:
            item, places = s["itemId"]["value"], s["lootContainerCandidates"]
            if len(places) == 1 and str(item) in have:
                self.fixed[places[0]["value"]][item] = s["amount"]
                if times[item] == 1 and item not in anywhere:
                    self.only[places[0]["value"]].append(item)
        self.tables, self.place, self.ids, self.cache = [], {}, {}, {}

    def node(self, e):
        return next((c["$value"]["id"]["value"] for c in e[5] if c["$type"].endswith("::SceneLootNodeId")), None)

    def weight(self, group, tags):
        fits = [x["weight"] for x in group["labels"] if x["tagId"]["value"] in tags] if group["labels"] else [1]
        if not fits:
            return 0
        inner = [self.weight(g, tags) for g in group["childGroups"]]
        return max(fits) * (sum(inner) if inner else 1)

    def index(self, item):
        return self.ids.setdefault(item, len(self.ids))

    def draw(self, kind, tags, slots, place):
        """One pool, and how many things are drawn from it."""
        tags = tags | {t["tagId"]["value"] for t in kind["tags"]}
        drawn = [(self.weight(i["labelGroups"], tags), i) for i in self.random if str(i["itemId"]["value"]) in self.have]
        drawn = sorted(((w, i) for w, i in drawn if w > 0), key=lambda d: (-d[0], d[1]["itemId"]["value"]))
        total = sum(w for w, _ in drawn)
        pool = {"n": slots}
        # How often a sword comes up against a pair of boots is not known, so gear is only weighed against its own sort.
        best = {}
        for w, i in drawn:
            best.setdefault(i["shufflebagType"], w)
        gear = [(w < best[i["shufflebagType"]], i["itemId"]["value"]) for w, i in drawn if i["shufflebagType"] != "None"]
        goods = [[self.index(i["itemId"]["value"]), round(100 * w / total, 2), i["stackSizeMin"], i["stackSizeMax"]] for w, i in drawn if i["shufflebagType"] == "None"]
        assert not (gear and goods), "a pool with both gear and goods"
        if gear:
            pool["gear"] = [self.index(i) for rarer, i in gear if not rarer]
            if any(rarer for rarer, _ in gear):
                pool["rarer"] = [self.index(i) for rarer, i in gear if rarer]
            # A few places change these chances, in a way nobody has worked out.
            chances = [r["value"] for r in kind["modifier"]["rarities"]]
            if sum(chances) and all(r["mode"] == "None" for r in place["modifier"]["rarities"]):
                pool["r"] = [round(c, 1) for c in chances]
        if goods:
            pool["goods"] = goods
        return pool if gear or goods else None

    def table(self, e, guid):
        """What this container holds: the place in the list of tables, or none."""
        c = self.world.templates.get(guid, {}).get("c", {})
        label, slots, own = (c.get("RandomLoot") or {}).get("defaultLabels"), c.get("RandomLootSlotCount"), c.get("DefaultInventory") or {}
        setting = self.setting_of.get(self.node(e))
        key = (label, setting, json.dumps(slots), own.get("defaultInventory"))
        if key not in self.cache:
            place = self.settings[setting] if setting is not None else None
            tags = {t["tagId"]["value"] for t in place["tags"]} if place else set()
            pools, kept = [], []
            if label and place:
                pools.append(self.draw(self.labels[text_id(label)], tags, [slots["slotsMin"], slots["slotsMax"]] if slots else [1, 1], place))
            # Most chests have things of their own next to what is drawn, such as coins.
            box = self.world.stock.get(own.get("defaultInventory")) if own.get("keepOnRandomLoot") or not pools else None
            if box:
                kept, more = self.kept(box, tags, place)
                pools += more
            table = {k: v for k, v in (("own", kept), ("pools", [p for p in pools if p])) if v}
            self.cache[key] = self.keep(table)
        return self.cache[key]

    def keep(self, table):
        if not table:
            return None
        key = json.dumps(table)
        if key not in self.place:
            self.place[key] = len(self.tables)
            self.tables.append(table)
        return self.place[key]

    def kept(self, box, tags, place):
        """What an inventory holds: single things, and pools to draw from."""
        kept, pools, groups = [], [], [box["rootGroup"]]
        while groups:
            g = groups.pop(0)
            if not self.weight({"labels": g["lootLabels"]["labels"], "childGroups": []}, tags):
                continue
            groups += g["groups"]
            # One that selects gives a single one of its things.
            share = 1 / sum(s["weight"] for s in g["stacks"]) if g["isSelector"] and g["stacks"] else 0
            one_of = {}
            for s in g["stacks"]:
                chance = round(100 * s["spawnProbability"] * (s["weight"] * share if share else 1), 1)
                if s["lootLabelsId"]["value"] in self.labels and place:
                    pool = self.draw(self.labels[s["lootLabelsId"]["value"]], tags, [1, 1], place)
                    pools.append(pool and pool | {"chance": chance})
                elif str(s["item"]["value"]) in self.have and chance:
                    stack = [self.index(s["item"]["value"]), chance, s["countMin"], s["countMax"]]
                    old = share and one_of.get(stack[0])
                    if old:
                        old[1:] = round(old[1] + chance, 1), min(old[2], stack[2]), max(old[3], stack[3])
                    else:
                        one_of[stack[0]] = stack
                        kept.append(stack)
        return kept, [p for p in pools if p]

    def remains(self, body):
        """The inventories and templates an enemy leaves behind."""
        c = self.world.templates[body]["c"]
        tags = {t["tag"] for t in (c.get("EntityTagContainer") or {}).get("tags", [])}
        boxes, left = [], [d["entity"] for d in (c.get("ResourceNodePickupDrops") or {}).get("drops", []) if d["entity"]]
        for v in self.world.deaths.get((c.get("Actor") or {}).get("deathSequence"), []):
            if (v["requiredEntityTag"] or None) in tags | {None} and not tags & {t["tag"] for t in v["forbiddenTags"] if t["tag"]}:
                if v.get("defaultInventory"):
                    boxes.append(v["defaultInventory"])
                elif v.get("templateReference"):
                    left.append(v["templateReference"])
        items = []
        for g in left:
            c = self.world.templates.get(g, {}).get("c", {})
            if "RuntimePickupItem" in c:
                items.append(c["RuntimePickupItem"]["data"]["itemId"]["value"])
            elif "DefaultInventory" in c and "Actor" not in c:
                boxes.append(c["DefaultInventory"]["defaultInventory"])
        return [self.world.stock[b] for b in boxes if b in self.world.stock], [i for i in items if str(i) in self.have]

    def foe(self, e, body):
        """What killing this one gives: like a chest's table, with every item once."""
        setting = self.setting_of.get(self.node(e))
        key = (body, setting)
        if key not in self.cache:
            place = self.settings[setting] if setting is not None else None
            c = self.world.templates[body]["c"]
            label = self.labels.get(text_id((c.get("RandomLoot") or {}).get("defaultLabels") or MAIN))
            tags = {t["tagId"]["value"] for t in [*(place["tags"] if place else []), *(label["tags"] if label else [])]}
            slots = c.get("RandomLootSlotCount")
            drawn = self.draw(label, tags, [slots["slotsMin"], slots["slotsMax"]] if slots else [1, 1], place) if label and place else None
            pools, found = [drawn] if drawn else [], {}
            boxes, items = self.remains(body)
            stacks = [[self.index(i), 100, 1, 1] for i in items]
            for box in boxes:
                kept, more = self.kept(box, tags, place)
                stacks += kept
                pools += more
            for i, chance, least, most in stacks:
                if i not in found:
                    found[i] = [i, chance, least, most]
                    continue
                # The same thing twice: at least one of the two.
                _, before, low, high = found[i]
                both = 100 - (100 - before) * (100 - chance) / 100
                found[i] = [i, round(both, 1), low + least if min(before, chance) == 100 else least if chance == 100 else low if before == 100 else min(low, least), high + most]
            own = sorted(found.values(), key=lambda k: -k[1])
            self.cache[key] = self.keep({k: v for k, v in (("own", own), ("pools", pools)) if v})
        return self.cache[key]

    def lock(self, e):
        lock = part(self.world, e, "InteractionLock")
        item = lock and (self.world.items.get(lock["requiredItemRef"]) or lock["requiredItem"]["value"])
        return [item, max(1, lock["requiredItemAmount"])] if item and str(item) in self.have else None

def data(world):
    english = load_text(LOCALES["en"])
    queries = {q["queryId"]["id"]["value"]: q for q in read(files("GameKnowledgeQueryResourceDb")[0])["queries"]}
    registry = {r["markerId"]["value"]: r for r in read(files("MapMarkerRegistryResource")[0])["mapMarkers"]["values"]}
    pictures = {os.path.basename(f).split("_")[0]: read(f).get("debugName") or "" for f in glob.glob(str(src / "un/UiTextureResource/**/*.json"), recursive=True)}
    people = {n["unlockRequirement"]["knowledgeOrQueryId"]["value"]: n for n in read(files("NpcCollection")[0])["npcs"]}
    scene = read(next(f for f in files("SceneResource") if MAIN in f))
    names, strings = {}, []
    have = read(root / "public/items/data.json")["items"]
    loot = Loot(world, have)
    journal = read(files("JournalRegistryResource")[0])
    told, lines = {}, []

    def tell(key, paragraph=None):
        """A longer text, or one paragraph of it, to its place in the texts."""
        if isinstance(key, str):
            key = text_id(key)
        if not key or not clean(english.get(key, "")):
            return -1
        if (key, paragraph) not in told:
            told[(key, paragraph)] = len(lines)
            lines.append((key, paragraph))
        return told[(key, paragraph)]

    # Journal pages by what unlocks them and by the marker they speak of.
    pages, by_marker = collections.defaultdict(list), collections.defaultdict(list)
    for book in journal["collections"] + journal["quests"]:
        for entry in book["entries"]:
            page = [book["name"]["value"], entry["name"]["value"], entry["text"]["value"]]
            if not clean(english.get(page[2], "")):
                continue
            pages[entry["knowledgeRequirement"]["knowledgeOrQueryId"]["value"]].append(page)
            by_marker[entry["mapMarkerReference"]["value"]].append(page)
    pages.pop(0, None)
    by_marker.pop(0, None)

    def name(key):
        """A text id to its place in the string tables."""
        if isinstance(key, str):
            key = text_id(key)
        if not key or not clean(english.get(key, "")):
            return -1
        if key not in names:
            names[key] = len(strings)
            strings.append(key)
        return names[key]

    def required(query):
        """The flags that must all be set for this query to hold."""
        i = query["knowledgeOrQueryId"]["value"]
        if not i:
            return []
        if query["type"] != "Extern":
            return [i]
        q = queries.get(i)
        return sorted({k for a in q["actions"] for k in required(a["query"])}) if q and q["type"] == "AND" else []

    def word(text):
        return next(i for i, s in english.items() if s.strip() == text)

    points, skipped = [], collections.Counter()
    def add(layer, at, label=-1, found=(), done=(), items=(), **more):
        points.append([layer, round(at[0]), round(at[2]), round(at[1]), label, list(found), list(done), sorted(items), {k: v for k, v in more.items() if v not in (None, [], {})}])

    def read_about(ids, marker=None):
        """The journal pages a place opens."""
        all_pages = [p for k in ids for p in pages.get(k, [])] + by_marker.get(marker, [])
        return [[tell(k) for k in p] for i, p in enumerate(all_pages) if p not in all_pages[:i]]

    swims = {os.path.basename(f).split("_")[0]: read(f) for f in files("FishSpawnTableResource")}
    def waters(guid):
        """What bites here, the most common first."""
        fish = sorted(swims[guid]["fishEntries"], key=lambda f: (-f["weight"], f["item"]["value"])) if guid in swims else []
        return [loot.index(f["item"]["value"]) for f in fish if str(f["item"]["value"]) in have]

    used_nodes = set()
    def holds(e):
        """What is certain to be in here, and how many."""
        node = loot.node(e)
        used_nodes.add(node)
        fixed = loot.fixed.get(node, {})
        return set(fixed), {str(i): n for i, n in fixed.items() if n > 1}, loot.only.get(node, [])

    for e in world.placed:
        t = world.templates[e[1]]
        m = t["c"].get("MapMarker")
        if not m:
            continue
        kind = registry.get(text_id(m["markerType"])) if m["markerType"] else None
        if not kind or "Placeholder" in t["name"] or "SavePoint" in t["name"]:
            skipped[t["name"] if not kind else "hidden"] += 1
            continue
        art = pictures.get((kind["icon"] or {}).get("image"), "").replace("mapmarker_", "")
        label = clean(english.get(text_id(m["markerId"]), "")) if m["markerId"] else ""
        trigger = part(world, e, "SceneKnowledgeTrigger")
        found = knowledge(trigger["knowledgeUnlockOperations"]) if trigger else []
        rules = part(world, e, "RuntimeMapMarkerUnlockRequirements")
        done = required(rules["completedStateQuery"]) if rules else []
        if not found and rules:
            found = required(rules["visibleStateQuery"])
        if art == "flame_essence":
            layer = "sanctum" if "FlameTemple" in t["name"] or label == "Flame Sanctum" else "shrine"
        elif art:
            layer = BY_ICON.get(art)
        else:
            # The one that names no place only hints at where to settle.
            layer = "area" if kind["showLabel"] and label and "_HINT" not in t["name"] else None
        if layer == "quest" and (not label or label.endswith("noUI")):
            layer = None
        if not layer:
            skipped[art or t["name"]] += 1
            continue
        add(layer, e[2:5], name(m["markerId"]) if m["markerId"] else -1, found, done, read=read_about(found + done, text_id(m["markerId"]) if m["markerId"] else None))

    # Things the game counts, one by one.
    spots = {}
    for q in scene["questEntities"]:
        p = q["transform"]["position"]
        spots.setdefault(q["templateGuid"], []).append(([p[k] / 2 ** 32 for k in "xyz"], knowledge(q["unlockOperations"])))
    known = {k for p in points if p[0] == "root" for k in p[6]}
    hoard = [([i["transform"]["position"][k] / 2 ** 32 for k in "xyz"], i["itemId"]["value"]) for i in scene["questItems"]]
    def inside(at):
        return {item for p, item in hoard if sum((a - b) ** 2 for a, b in zip(p, at)) < 4}

    bosses = {}
    def bar_name(guid):
        bar = world.templates.get(guid, {}).get("c", {}).get("BossHealthBar")
        for g in re.findall(r"[0-9a-f]{8}-[0-9a-f-]{27}", json.dumps(bar)) if bar else []:
            if clean(english.get(text_id(g), "")):
                return name(g)
        return -1

    def called(guid):
        name = re.search(r"Trigger_Boss_(\w+)", world.templates[guid]["name"])
        return name and next((g for g, t in world.templates.items() if name[1] in t["name"].replace("_", "") and "BossHealthBar" in t["c"]), None)

    @functools.cache
    def boss_name(guid):
        # The dragon comes when called, so its spot only names it.
        guid = called(guid) or guid
        if bar_name(guid) >= 0:
            return bar_name(guid)
        for s in (world.templates[guid]["c"].get("RandomSpawner") or {}).get("spawnEntries", []):
            for g in s["entityTemplates"]:
                if bar_name(g) >= 0:
                    return bar_name(g)
        return -1

    where = {(e[1], *(round(a) for a in e[2:5])): e for e in world.placed if loot.node(e) is not None}
    tracked = set()
    for guid, all_spots in spots.items():
        t = world.templates.get(guid)
        if not t or "MapMarker" in t["c"]:
            continue
        n, c = t["name"], t["c"]
        item = world.drops(guid)
        for at, ids in all_spots:
            ids = [k for k in ids if k not in known] or ids
            tracked.add((guid, *(round(a) for a in at)))
            e = where.get((guid, *(round(a) for a in at)))
            certain, amounts, _ = holds(e) if e else (set(), {}, [])
            if "SkillPointPlant" in n:
                if not set(ids) & known:
                    add("root", at, name(word("Shroud Root")), (), ids)
            elif "obelisk" in n:
                continue
            elif "LoreReading" in c:
                found_pages = read_about(ids)
                if not found_pages:
                    found_pages = [[-1, tell(c["LoreReading"]["entryName"]), tell(c["LoreReading"]["description"])]]
                add("lore", at, name(c["LoreReading"]["entryName"]), (), ids, certain, amounts=amounts, read=found_pages)
            elif re.search("(?i)unlock_soul", n):
                who = next((people[k] for k in ids if k in people), None)
                # The game counts those who run a workshop; the rest help them or just move in.
                add("folk" if who and who["isCraftingAssistant"] else "npc", at, name(who["name"]["value"]) if who else -1, (), [who["unlockRequirement"]["knowledgeOrQueryId"]["value"]] if who else ids, [who["itemId"]["value"]] if who else [])
            elif re.search(r"Wildlife_(Dog|Cat)", n):
                add("pet", at, -1, (), ids)
            elif n.startswith("LootChest"):
                add("gold", at, -1, (), ids, inside(at) | certain, amounts=amounts, table=loot.table(e, guid) if e else None, lock=loot.lock(e) if e else None)
            elif "colorPalette" in n:
                add("palette", at, -1, (), ids, item)
            elif re.search("Equipment|_NPC_", n) and item:
                add("gear", at, -1, (), ids, item | certain, amounts=amounts)
            elif n.startswith("LootPickup") and item:
                add("collect", at, -1, (), ids, item | certain, amounts=amounts)
            elif boss_name(guid) >= 0:
                bosses[(round(at[0]), round(at[2]))] = ids
            else:
                skipped["tracked " + n] += 1
                used_nodes.discard(e and loot.node(e))

    for e in world.placed:
        t = world.templates[e[1]]
        n, at = t["name"], e[2:5]
        here = (round(at[0]), round(at[2]))
        if "HolyFlame" in n and "AwakeningChamber" in n:
            add("altar", at)
        elif "Spawnpoint" in n and boss_name(e[1]) >= 0:
            trigger = part(world, e, "SceneKnowledgeTrigger")
            ids = bosses.get(here) or (knowledge(trigger["knowledgeUnlockOperations"]) if trigger else [])
            certain, amounts, _ = holds(e)
            body = next((g for s in (t["c"].get("RandomSpawner") or {}).get("spawnEntries", []) for g in s["entityTemplates"] if g in world.templates), None) or called(e[1])
            add("boss", at, boss_name(e[1]), (), ids, certain, amounts=amounts, level=e[6] or None, table=loot.foe(e, body) if body else None)
        elif n.startswith("LootChest_") and (e[1], *(round(a) for a in at)) not in tracked:
            low = n.lower()
            layer = "chestgold" if "gold" in low else "chestsilver" if "silver" in low else "chestwood"
            certain, amounts, only = holds(e)
            # A save knows the items that lie nowhere else, and so it knows their chest.
            add("gold" if only else layer, at, -1, (), only, inside(at) | certain, amounts=amounts, table=loot.table(e, e[1]), lock=loot.lock(e))
        elif re.match(r"_?FishingLocation", n):
            add("fish", at, fish=waters(t["c"]["FishingSpot"]["spawnTable"]))
    # Skeletons, pickups and enemies that have something nobody else has.
    for e in world.placed:
        node = loot.node(e)
        if node in used_nodes or not loot.only.get(node):
            continue
        certain, amounts, only = holds(e)
        if not any(re.match("Drak (Teeth|Scales)", clean(english.get(world.item_names.get(i), ""))) for i in only):
            carried = world.templates[e[1]]["name"].startswith("Spawnpoint")
            add("gear", e[2:5], -1, (), only, certain, amounts=amounts, level=carried and e[6] or None, carried=int(carried) or None)

    # Everything that fights or can be hunted, a group at a time: the spots where
    # they appear lie a few steps apart. Each group says what its members leave.
    groups, near = [], collections.defaultdict(list)
    for e in world.placed:
        c, n = world.templates[e[1]]["c"], world.templates[e[1]]["name"]
        out_here, night = crew(c["RandomSpawner"]) if c.get("RandomSpawner") and c["RandomSpawner"]["spawnEntries"] else ({}, False)
        bodies = {g: k for g, k in out_here.items() if "Actor" in world.templates.get(g, {}).get("c", {})}
        if not bodies or boss_name(e[1]) >= 0 or not (0 <= e[2] < WORLD and 0 <= e[4] < WORLD):
            continue
        name_of = world.templates[max(bodies, key=bodies.get)]["name"]
        side = next((k for k, v in SIDES if re.search(v, name_of)), None)
        tables = collections.Counter()
        for g, k in bodies.items():
            tables[loot.foe(e, g)] += k
        if not side or "Fish" in name_of or (side == "wildlife" and set(tables) == {None}):
            skipped["foe " + name_of] += 1
            continue
        x, y, z = e[2:5]
        cell = (int(x // 40), int(z // 40))
        close = [g for i in (-1, 0, 1) for j in (-1, 0, 1) for g in near[side, cell[0] + i, cell[1] + j]]
        group = next((g for g in close if (g["at"][0] - x) ** 2 + (g["at"][2] - z) ** 2 < 1600 and abs(g["at"][1] - y) < 15), None)
        if not group:
            group = {"side": side, "at": (x, y, z), "n": 0, "levels": set(), "tables": collections.Counter(), "night": True}
            groups.append(group)
            near[side, *cell].append(group)
        group["n"] += sum(bodies.values())
        group["night"] &= night
        if e[6]:
            group["levels"].add(e[6])
        for t, k in tables.items():
            group["tables"][-1 if t is None else t] += k
    for g in groups:
        foes = [[t, int(k) if k == int(k) else round(k, 2)] for t, k in g["tables"].most_common()]
        add(g["side"], g["at"], levels=[min(g["levels"]), max(g["levels"])] if g["levels"] else None, here=max(1, round(g["n"])), foes=foes if set(g["tables"]) != {-1} else None, night=int(g["night"]) or None)
    placed_ways = set()
    for e in world.placed:
        way = next((k for k, v in WAYS if re.search(v, world.templates[e[1]]["name"])), None)
        spot = (way, *(round(a / 6) for a in e[2:5]))
        if way and spot not in placed_ways:
            placed_ways.add(spot)
            add(way, e[2:5])

    used = list(dict.fromkeys(LAYERS))
    count = collections.Counter(p[0] for p in points)
    layers = []
    for key in used:
        group, icon, *disc = LAYERS[key]
        kind = next((r for r in registry.values() if pictures.get((r["icon"] or {}).get("image")) == icon), None) if icon and not disc else None
        layer = {"id": key, "group": group, "count": count[key]}
        if key in CALLED:
            layer["name"] = name(word(CALLED[key]))
        if icon:
            layer["icon"] = ART.index(icon)
            if muted(icon) in ART:
                layer["muted"] = ART.index(muted(icon))
        if disc:
            layer["disc"] = disc[0]
        if kind:
            c = kind["minimizedColor"]
            if not kind["scaleWithZoom"]:
                layer["fixed"] = True
            if kind["iconDisplaySize"] != 70:
                layer["size"] = round(kind["iconDisplaySize"] / 70, 3)
            layer |= {"small": kind["minimizeAboveZoomStep"], "hide": kind["hideAboveZoomStep"], "dot": f"#{c & 255:02x}{c >> 8 & 255:02x}{c >> 16 & 255:02x}"}
        layers.append(layer)
    order = {l["id"]: i for i, l in enumerate(layers)}
    points.sort(key=lambda p: (order[p[0]], p[1], p[2]))

    halls = []
    for a in scene["resetPlayersOutOfBounds"]["playableAreas"]:
        if "BigDungeon" in a["flags"]:
            halls.append([round(a[k][v] / 2 ** 32) for k in ("areaMin", "areaMax") for v in "xz"] + [name(a["mapMarkerId"]["value"])])
    areas = {"1": "Springlands", "2": "Kindlewastes", "3": "Veilwater Basin", "4": "Nomad Highlands", "5": "Revelwood", "6": "Albaneve Summits", "7": "Blackmire", "8": "Cinder's Cradle"}
    regions = {}
    for k, v in areas.items():
        regions[k] = name(word(v))
    rules = read(files("BalancingTable")[0])
    found = {
        "altars": rules["altarsPerFlameLevel"],
        "art": ART, "layers": layers, "regions": regions, "halls": halls, "words": {k: name(word(v)) for k, v in WORDS.items()},
        "points": [[order[p[0]], *p[1:]] for p in points],
    }
    # What a place's card says beyond its name is loaded when the first one is looked at.
    paragraphs = {"obelisk": [(4151641540, 0)], "shrine": [(4151641540, 1)], "root": [(3078000318, None), (4151641540, 2)], "vault": [(709692711, 1)], "npc": [(709692711, 0)], "spire": [(31762014, None)]}
    info = {"about": {k: [tell(*p) for p in v] for k, v in paragraphs.items()}, "spots": {i: p.pop() for i, p in enumerate(found["points"])}}
    info["spots"] = {i: p for i, p in info["spots"].items() if p}
    info |= {"items": list(loot.ids), "tables": loot.tables}
    sums = hashlib.sha1(json.dumps(info).encode())
    (out / "lore").mkdir(exist_ok=True)
    (out / "lore/data.json").write_text(json.dumps(info, separators=(",", ":")), encoding="utf8", newline="\n")
    # Trailing empties are left out.
    for p in found["points"]:
        while p and p[-1] == []:
            p.pop()

    def told_in(text, key, paragraph):
        told = re.sub(r"<[^>]*>", "", text.get(key) or english[key]).replace("\r", "")
        if paragraph is not None:
            told = re.split(r"\n\s*\n", told.strip())[paragraph]
        return re.sub(r"\n{3,}", "\n\n", re.sub(r" *\n *", "\n", re.sub(r"[^\S\n]+", " ", told))).strip()

    for code, file in LOCALES.items():
        text = load_text(file) if code != "en" else english
        table = [clean(text.get(k) or english[k]) for k in strings]
        (out / f"{code}.json").write_text(json.dumps(table, ensure_ascii=False, separators=(",", ":")), encoding="utf8", newline="\n")
        long = json.dumps([told_in(text, *line) for line in lines], ensure_ascii=False, separators=(",", ":"))
        sums.update(long.encode())
        (out / f"lore/{code}.json").write_text(long, encoding="utf8", newline="\n")
    # Addresses carry the version of data.json, so it has to change with the rest.
    for name in ("res.json", "drops.json", "drops.bin"):
        sums.update((out / name).read_bytes())
    found["version"] = sums.hexdigest()[:10]
    (out / "data.json").write_text(json.dumps(found, separators=(",", ":")), encoding="utf8", newline="\n")
    print({l["id"]: l["count"] for l in layers})
    print("skipped", skipped.most_common(40))
    return found

# ---------------------------------------------------------------- resources

def varint(n):
    b = bytearray()
    while n > 127:
        b.append(n & 127 | 128)
        n >>= 7
    b.append(n)
    return b

def crew(spawner):
    """Who comes out of a spawn point, and how many of each to expect."""
    middle = lambda o: (o["minSpawnAmount"] + o["maxSpawnAmount"]) / 2
    groups = {g["spawnGroupId"]: max(0, g["weight"]) * middle(g) for g in spawner["spawnGroups"]}
    parts = []
    for not_now in ("IsNight", "IsDay"):
        now = [s for s in spawner["spawnEntries"] if not_now not in s["spawnConditions"] and s["weight"] > 0 and (not groups or groups.get(s["spawnGroupId"]))]
        weights = collections.Counter()
        for s in now:
            weights[s["spawnGroupId"] if groups else None] += s["weight"]
        whole = sum(groups[g] for g in weights) if groups else 1
        part = collections.Counter()
        for s in now:
            g = s["spawnGroupId"] if groups else None
            for body in s["entityTemplates"]:
                part[body] += max(1, middle(spawner)) * (groups[g] / whole if groups else 1) * s["weight"] / weights[g]
        if part:
            parts.append(part)
    both = collections.Counter()
    for part in parts:
        for body, n in part.items():
            both[body] += n / len(parts)
    return both, all("IsNight" in s["spawnConditions"] for s in spawner["spawnEntries"])

def resources(world):
    """Where each item can be gathered: how many per 16 m square."""
    have = read(root / "public/items/data.json")["items"]
    cells = collections.defaultdict(collections.Counter)
    for e in world.placed:
        if "Projectile" in world.templates[e[1]]["name"]:
            continue
        if not (0 <= e[2] < WORLD and 0 <= e[4] < WORLD):
            continue
        for item in world.drops(e[1]):
            cells[item][int((WORLD - e[4]) // 16) * 640 + int(e[2] // 16)] += 1
    ground = veins(world)
    found = {"gather": spread(out / "res", {i: c for i, c in cells.items() if str(i) in have and sum(c.values()) >= 3}), "veins": spread(out / "vein", ground) | {i: len(c) for i, c in ground.items()}}
    (out / "res.json").write_text(json.dumps(found, separators=(",", ":")), newline="\n")

def spread(folder, cells):
    """One file per item with its squares, and how much there is of each."""
    folder.mkdir(parents=True, exist_ok=True)
    for f in folder.glob("*.bin"):
        f.unlink()
    for item, where in cells.items():
        (folder / f"{item}.bin").write_bytes(packed(where))
    print(folder.name, len(cells), "items,", sum(f.stat().st_size for f in folder.glob("*.bin")), "bytes")
    return {item: sum(where.values()) for item, where in cells.items()}

def packed(where):
    b, last = bytearray(), 0
    for cell in sorted(where):
        b += varint(cell - last) + varint(where[cell])
        last = cell
    return b

# Ores and minerals by their voxel material, those that lie in veins.
ORES = frozenset([6, 17, 18, 19, 24, 25, 26, 27, 29, 30, 31, 38, 51, 60, 63, 89, 96, 97, 113])
def ores_in(path):
    """(column, ore, how often) for one tile of the ground."""
    b = path.read_bytes()
    n = b[0] * b[1]
    head = 2 + 3 * n
    at = [int.from_bytes(b[2 + 3 * i:5 + 3 * i], "little") for i in range(n)] + [len(b) - head]
    columns = [b[head + at[i]:head + at[i + 1]] for i in range(n)]
    common = collections.Counter(m for c in columns for m in set(c[-3:]))
    common = {m for m, k in common.items() if 0 < m < 117 and k >= n * 0.01}
    before, known, found = common | {0}, common | ORES | {0}, []
    for k, c in enumerate(columns):
        times = collections.Counter()
        for j in range(len(c) - 1, 2, -1):
            if c[j] not in known or (j < len(c) - 1 and c[j + 1] == c[j]):
                break
            if c[j] in ORES and all(m in before for m in c[j - 3:j]) and any(c[j - 3:j]):
                times[c[j]] += 1
        found += [(k, m, t) for m, t in times.items()]
    return found

def veins(world):
    """Where the ground holds ore: how many of the four 8 m columns of a 16 m square."""
    item = {c["terrainMaterial"]["value"]: world.items.get(c["terrainItem"]) for c in read(files("TerraformingEfficiencyRegistryResource")[0])["terrainConfigs"]}
    land = np.asarray(Image.open(out / "base.webp").convert("RGB"))[..., 2] & 1
    sure, maybe = collections.defaultdict(set), collections.defaultdict(set)
    with ProcessPoolExecutor(8) as pool:
        for t, found in enumerate(pool.map(ores_in, [src / f"vox/L5_{t}" for t in range(1600)], chunksize=16)):
            for k, m, times in found:
                x, v = t % 40 * 32 + k % 32, 1279 - (t // 40 * 32 + k // 32)
                if land[v, x]:
                    (sure if times > 1 else maybe)[m].add((x, v))
    cells = {}
    for m, spots in sure.items():
        # Seen once may be chance, unless the vein goes on next to it.
        edge = {(x, v) for x, v in maybe[m] if any((x + i, v + j) in spots for i in range(-2, 3) for j in range(-2, 3))}
        cells[item[m]] = collections.Counter(v // 2 * 640 + x // 2 for x, v in spots | edge)
    return cells

def crates(world):
    """What barrels, crates, urns and the like can give, and where each sort stands."""
    loot = Loot(world, read(root / "public/items/data.json")["items"])
    tables, where = [], []
    for e in world.placed:
        t = world.templates[e[1]]
        c = t["c"]
        if "RandomLoot" not in c or "RandomSpawner" in c or t["name"].startswith("LootChest") or not (0 <= e[2] < WORLD and 0 <= e[4] < WORLD):
            continue
        i = loot.table(e, e[1])
        if i is None:
            continue
        luck = (c.get("RandomLootProbability") or {"spawnProbability": 1})["spawnProbability"]
        table = collections.Counter()
        for item, chance, *_ in loot.tables[i].get("own", []):
            table[item] += chance
        for pool in loot.tables[i].get("pools", []):
            for item, chance, *_ in pool.get("goods", []):
                table[item] += chance * sum(pool["n"]) / 2 * pool.get("chance", 100) / 100 * luck
        table = [[item, round(min(100, chance), 2)] for item, chance in table.most_common()]
        if table not in tables:
            tables.append(table)
            where.append(collections.Counter())
        where[tables.index(table)][int((WORLD - e[4]) // 16) * 640 + int(e[2] // 16)] += 1
    (out / "drops.json").write_text(json.dumps({"items": list(loot.ids), "tables": [[n for pair in t for n in pair] for t in tables]}, separators=(",", ":")), newline="\n")
    (out / "drops.bin").write_bytes(b"".join(varint(len(w)) + packed(w) for w in where))
    print("containers", sum(sum(w.values()) for w in where), "in", len(tables), "sorts")

if __name__ == "__main__":
    steps = sys.argv[2:] or ["data", "images", "resources"]
    out.mkdir(parents=True, exist_ok=True)
    if "images" in steps:
        images()
    if "sheet" in steps:
        sheet()
    if {"data", "resources"} & set(steps):
        w = World()
        if "resources" in steps:
            resources(w)
            crates(w)
        if "data" in steps:
            data(w)
