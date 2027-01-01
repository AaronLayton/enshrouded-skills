"""Turns unpacked Enshrouded world data into the files the map page loads.

    python tools/build-map.py <dir> [data|images|resources ...]

<dir> holds (kfc-parser unpack) un/<Type>/<Type>/*.json for SceneResource,
SceneEntityChunkResource, TemplateResource, MapMarkerRegistryResource,
NpcCollection, DefaultInventoryResource, ItemInfo, SceneRandomLootResource,
LootableItemsResource, DefaultLootLabelCollectionResource,
FishSpawnTableResource and JournalRegistryResource; loca/<lang> (the game's
text files); map/<part>.raw with map/meta.json and biome.raw (the textures of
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
"""
import collections, glob, hashlib, io, json, os, pickle, re, struct, sys, uuid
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
          "npc": "Craftspeople", "lore": "Lore", "collect": "Collectibles", "chestsilver": "Silver Chest", "fish": "Fishing"}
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
        self.tables, self.ids, self.cache = [], {}, {}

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
            groups = [box["rootGroup"]] if box else []
            while groups:
                g = groups.pop(0)
                assert not g["isSelector"], "a chest that picks between its own things"
                if not self.weight({"labels": g["lootLabels"]["labels"], "childGroups": []}, tags):
                    continue
                groups += g["groups"]
                for s in g["stacks"]:
                    chance = round(100 * s["spawnProbability"], 1)
                    if s["lootLabelsId"]["value"] in self.labels and place:
                        pool = self.draw(self.labels[s["lootLabelsId"]["value"]], tags, [1, 1], place)
                        pools.append(pool and pool | {"chance": chance})
                    elif str(s["item"]["value"]) in self.have and chance:
                        kept.append([self.index(s["item"]["value"]), chance, s["countMin"], s["countMax"]])
            table = {k: v for k, v in (("own", kept), ("pools", [p for p in pools if p])) if v}
            if table and table not in self.tables:
                self.tables.append(table)
            self.cache[key] = self.tables.index(table) if table else None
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

    def boss_name(guid):
        # The dragon comes when called, so its spot only names it.
        called = re.search(r"Trigger_Boss_(\w+)", world.templates[guid]["name"])
        if called:
            guid = next((g for g, t in world.templates.items() if called[1] in t["name"].replace("_", "") and "BossHealthBar" in t["c"]), None)
            return bar_name(guid) if guid else -1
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
            body = next((g for s in (t["c"].get("RandomSpawner") or {}).get("spawnEntries", []) for g in s["entityTemplates"] if g in world.templates), None)
            add("boss", at, boss_name(e[1]), (), ids, certain, amounts=amounts, level=e[6] or None, table=loot.table(e, body))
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
    (out / "res").mkdir(parents=True, exist_ok=True)
    for f in (out / "res").glob("*.bin"):
        f.unlink()
    index, size = {}, 0
    for item, where in cells.items():
        total = sum(where.values())
        if str(item) not in have or total < 3:
            continue
        b, last = bytearray(), 0
        for cell in sorted(where):
            b += varint(cell - last) + varint(where[cell])
            last = cell
        (out / "res" / f"{item}.bin").write_bytes(b)
        size += len(b)
        index[item] = total
    (out / "res.json").write_text(json.dumps(index, separators=(",", ":")), newline="\n")
    print(len(index), "items to gather,", size, "bytes")

if __name__ == "__main__":
    steps = sys.argv[2:] or ["data", "images", "resources"]
    out.mkdir(parents=True, exist_ok=True)
    if "images" in steps:
        images()
    if "sheet" in steps:
        sheet()
    if {"data", "resources"} & set(steps):
        w = World()
        if "data" in steps:
            data(w)
        if "resources" in steps:
            resources(w)
