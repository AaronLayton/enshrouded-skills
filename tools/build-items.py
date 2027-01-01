"""Turns unpacked Enshrouded item data into the files the gear screens load.

    python tools/build-items.py <dir>

<dir> holds ItemInfo/*.json and Perk/*.json (kfc-parser unpack), loca/<lang>
(the game's text files), bundle.json (the UI bundle, for its text ids),
icons.json (item id -> picture), perkicons.json (image guid -> texture),
icons/<picture>.png and art/*.png (decoded textures, premultiplied alpha as in
the game). Writes public/items/*.

Every item's finished icon is a UiTextureResource under the item's own guid.
"""
import json, re, struct, sys, uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
from PIL import Image

# The DOM expects straight alpha. Pictures keep their shape in a square.
def straight(path, size):
    a = np.array(Image.open(path).convert("RGBA")).astype(np.float32)
    alpha = a[..., 3:4]
    a[..., :3] = np.where(alpha > 0, np.minimum(255, a[..., :3] * 255 / np.maximum(alpha, 1)), 0)
    im = Image.fromarray(a.round().astype(np.uint8))
    im.thumbnail((size, size), Image.LANCZOS)
    return im

def convert(job):
    path, target, size, options = job
    straight(path, size).save(target, "WEBP", method=5, **options)

src = Path(sys.argv[1])
root = Path(__file__).resolve().parent.parent
out = root / "public/items"
out.mkdir(parents=True, exist_ok=True)

LOCALES = {"de": "De_De", "en": "En_Us", "es": "Es_Es", "fr": "Fr_Fr", "it": "It_It", "ja": "Ja_Jp", "ko": "Ko_Kr", "pl": "Pl_Pl",
           "pt-BR": "Pt_Br", "ru": "Ru_Ru", "th": "Th_Th", "tr": "Tr_Tr", "uk": "Uk_Ua", "zh-CN": "Zh_Cn", "zh-TW": "Zh_Tw"}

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
    """A text's id is the FNV-1a hash of its tag."""
    h = 0x811C9DC5
    for c in uuid.UUID(guid).bytes_le:
        h = ((h ^ c) * 0x01000193) & 0xFFFFFFFF
    return h

english = load_text(LOCALES["en"])
used = {}  # text id -> index
def text(key):
    if key is None:
        return -1
    key = text_id(key) if isinstance(key, str) else key
    if not english.get(key, "").strip():
        return -1
    return used.setdefault(key, len(used))

nodes = json.loads((root / "src/core/constants/gameSkillData.json").read_text("utf8"))["nodes"]
node_by_game_id = {int(n["gameNodeId"]): int(k) for k, n in nodes.items()}

FORMAT = {"Normal": "n", "Percentage": "p", "Duration": "t", "DurationMilliseconds": "t", "Float": "f"}
ITEM_LEVEL = 2298204525  # shown in an item's header, not among its values
def values(lines):
    rows = []
    for v in lines:
        t = text(v["locaId"]["value"])
        if t < 0 or v["locaId"]["value"] == ITEM_LEVEL:
            continue
        # A few gem values grow with level by a rule that is not known here.
        rows.append([t, None if v["isScaled"] else v["value"], FORMAT[v["valueFormat"]], 1 if v["isSigned"] else 0])
    return rows

DAMAGE = {"physicalCutDamage": "cut", "physicalPierceDamage": "pierce", "physicalBluntDamage": "blunt", "magicalFireDamage": "fire",
          "magicalIceDamage": "ice", "magicalFogDamage": "fog", "magicalLightningDamage": "lightning", "poisonDamage": "poison", "healing": "healing"}
def shares(distribution, names=None):
    got = {}
    for k, v in distribution.items():
        k = names.get(k) if names else k
        if k and v:
            got[k] = round(v, 4)
    return got

perk_icons = json.loads((src / "perkicons.json").read_text("utf8"))
perks, perk_index, perk_pictures = [], {}, {}
for f in sorted((src / "Perk").glob("*.json")):
    p = json.loads(f.read_text("utf8"))
    row = {"n": text(p["name"]), "i": perk_pictures.setdefault(perk_icons[p["icon"]["image"]], len(perk_pictures))}
    if text(p["description"]) >= 0: row["t"] = text(p["description"])
    if p["uiValues"]: row["v"] = values(p["uiValues"])
    if p["perkArmorSetup"]["isSet"]: row["a"] = shares(p["perkArmorSetup"]["distribution"])
    if p["damageModifier"]["isSet"]: row["d"] = shares(p["damageModifier"]["distribution"], DAMAGE)
    skill = p["debugSkillLevel"]["skillId"]["value"]
    # The level stored beside the skill is not always the one the game gives.
    if skill in node_by_game_id: row["s"] = [node_by_game_id[skill], p["uiValues"][0]["value"]]
    elif skill: print("perk boosts an unknown skill:", p["debugName"], skill)
    perk_index[p["$guid"]] = len(perks)
    perks.append(row)

WEAPONS = {
    "d52db28f-dcba-4319-b4dc-24630fe53cd0": 1596534068, "0eb3ab88-f305-41f9-bb15-a9c90b10672f": 838791535,
    "9dbc667c-83a9-4a1b-98e0-2f177e101b55": 562495513, "3d6f5e19-3778-4c11-9565-a85a006fe916": 4133377499,
    "b2ee33c7-f1ee-4e5c-b430-1ecc15000d26": 1089468207, "fcd49b88-c31f-4368-b771-d52293c7f1d7": 1323089370,
    "4806aefc-6261-49d9-92f1-a3387ed4712c": 1323089370, "8ed1ee4c-b762-4d3b-b4d4-adf12013dd6a": 543450782,
    "15ab545f-a83d-4a59-b3d5-a65b0fba0614": 1414874048, "13ebbbb7-9a61-4ed8-865d-d1954a52a19c": 723135905,
    "2a0af7d9-0baa-45fd-bfc1-6b39906b3ee8": 991515352, "9af5aad2-bff6-4b5a-885d-546fee56b343": 723357053,
    "d607e356-f17c-450a-aac1-dbc0bd726069": 2971994206,
}
SLOTS = {"Armour_Head": "head", "Armour_UpperBody": "chest", "Armour_Arms": "arms", "Armour_LowerBody": "legs", "Armour_Feet": "feet",
         "Armour_Ring": "ring", "Shield": "shield", "HookShot": "hook", "Glider": "glider", "Backpack": "backpack",
         "MeleeWeapon": "melee", "MidRangeWeapon": "mid", "RangeWeapon": "ranged", "Spell": "spell", "Arrow": "arrow", "Consumable": "consumable"}
RARITY = ["Common", "Uncommon", "Rare", "Epic", "Legendary"]

icons = json.loads((src / "icons.json").read_text("utf8"))
pictures = set()
items, unnamed = {}, 0
for f in sorted((src / "ItemInfo").glob("*.json")):
    i = json.loads(f.read_text("utf8"))
    slot = i["equipment"]["slot"]
    name = text(i["name"]) if not slot.startswith("BodyPart") else -1
    if name < 0:
        unnamed += 1
        continue
    row = {"n": name}
    if i["rarity"] in RARITY[1:]: row["r"] = RARITY.index(i["rarity"])
    if slot in SLOTS: row["s"] = SLOTS[slot]
    picture = icons.get(str(i["itemId"]["value"]))
    if picture:
        row["i"] = picture[:10]
        pictures.add(picture)
    if row.get("s") and i["category"] != "Consumables":
        if i["weaponCategoryReference"] in WEAPONS: row["w"] = text(WEAPONS[i["weaponCategoryReference"]])
        weapon = english.get(WEAPONS.get(i["weaponCategoryReference"]), "")
        if i["itemClassAlignment"] != "None": row["c"] = i["itemClassAlignment"]
        elif weapon and i["damageSetup"]["isSet"]: row["c"] = {"Staff": "Mage", "Wand": "Mage", "Bow": "Ranger", "Daggers": "Ranger"}.get(weapon, "Warrior")
        if i["armorSetup"]["isSet"]:
            a = i["armorSetup"]["distribution"]
            row["a"] = [round(a["physical"], 4), round(a["magical"], 4)]
        if i["damageSetup"]["isSet"]:
            d = i["damageSetup"]
            row["d"] = [round(d["dmgMod"] * d["speedMod"], 4), shares(d["distribution"], DAMAGE)]
        p = [perk_index.get(r, -1) for r in i["perkReferences"]]
        while p and p[-1] < 0: p.pop()
        if p:
            row["p"] = p
            row["l"] = [i["itemLevelRange"]["minLevel"], i["itemLevelRange"]["maxLevel"]]
    if row.get("s"):
        if text(i["description"]) >= 0: row["t"] = text(i["description"])
        if i["blockSetup"]["isSet"]: row["b"] = round(i["blockSetup"]["quality"], 4)
        v = values(i["uiValues"])
        if v: row["v"] = v
    items[i["itemId"]["value"]] = row

# What the gear screens say, in the game's own words.
tags = json.loads((src / "bundle.json").read_text("utf8"))["locatags"]
slots, menu = tags["itemEquipmentSlots"], tags["inventory"]["equipmentMenu"]
UI = {
    "head": slots["armourHead"], "chest": slots["armourUpperBody"], "arms": slots["armourArms"], "legs": slots["armourLowerBody"],
    "feet": slots["armourFeet"], "ring": slots["armourRing"], "shield": slots["armourShield"], "hook": slots["hookshot"], "glider": slots["glider"],
    "melee": slots["meleeWeapon"], "mid": slots["midRangeWeapon"], "ranged": slots["rangedWeapon"], "spell": menu["spell"], "arrow": slots["arrow"],
    "backpack": menu["backpackExtender"], "consumable": 1601110851,
    "rarity0": tags["rpgTerms"]["rarityCommon"], "rarity1": tags["rpgTerms"]["rarityUncommon"], "rarity2": tags["rpgTerms"]["rarityRare"],
    "rarity3": tags["rpgTerms"]["rarityEpic"], "rarity4": tags["rpgTerms"]["rarityLegendary"],
    "equipped": menu["equipped"], "enhancements": tags["inventory"]["enhancementsHeader"], "actionBar": tags["inventory"]["actionBar"],
    "emptySlot": menu["slotContentNone"], "physicalArmor": 3023410308, "magicalArmor": 1244032328, "damage": 176006952, "level": 845292075,
    "perkNeedsSkill": next(k for k, v in english.items() if v.strip() == "You need to unlock the skill to profit from this perk."),
    "block": tags["rpgTerms"]["attributes"]["blockAttribute"]["displayInfo"]["label"], "power": tags["rpgTerms"]["bowDamageBase"],
    "backpackExtension": menu["attributeTileBackpackExtender"], "rangedPower": menu["attributeTileRangedEquipmentDamage"], "longRange": slots["longRangeWeapon"],
    "upgradeAt": tags["inventory"]["upgradeWorkshopHint"],
    "currentLevel": tags["menuStrings"]["skilltree"]["currentSkillLevel"], "ofBaseDamage": tags["inventory"]["damagePerkDescription"],
    "currentActionBar": tags["inventory"]["actionBarCurrent"], "warrior": tags["rpgTerms"]["classAlignmentWarrior"],
    "ranger": tags["rpgTerms"]["classAlignmentRanger"], "mage": tags["rpgTerms"]["classAlignmentMage"], "equippable": 4097264558,
    "cut": 689173187, "pierce": 707223511, "blunt": 2340694788, "fire": 2573850299, "ice": 932831472, "lightning": 2126050682,
    "fog": 3077512877, "poison": 4210637611, "healing": 1548161553,
}
UI = {k: text_id(v) if isinstance(v, str) else v for k, v in UI.items()}

# The same stat has several texts, and each language its own words, so the
# planner finds them by these names.
STATS = {
    "hp": ["Health"], "mana": ["Mana"], "stamina": ["Stamina"], "hpRegen": ["Health Regeneration"], "manaRegen": ["Mana Regeneration"], "staminaRegen": ["Stamina Regeneration"],
    "crit": ["Critical Strike Chance"], "critMelee": ["Melee Critical Strike Chance"], "critRanged": ["Ranged Critical Strike Chance"], "critMagic": ["Magical Critical Strike Chance"],
    "critDamage": ["Critical Strike Damage"], "melee": ["Melee Damage"], "ranged": ["Ranged Damage"], "magic": ["Magic Damage"],
    "oneHanded": ["One-Handed Melee Damage"], "twoHanded": ["Two-Handed Melee Damage"], "dagger": ["Dagger Damage"], "greatsword": ["Greatsword Damage"],
    "bow": ["Bow Damage"], "wand": ["Wand Damage"], "staff": ["Staff Damage"], "all": ["Damage Multiplier"],
    "fire": ["All Magic Fire Damage"], "ice": ["All Magic Ice Damage"], "lightning": ["All Magic Shock Damage"], "fog": ["All Magic Shroud Damage"],
    "cut": ["All Cut Damage"], "blunt": ["All Blunt Damage"], "pierce": ["All Pierce Damage"],
    "sometimes": ["Merciless Attack Damage", "Backstab Damage", "Sneak Attack Damage", "Skillshot Damage", "Damage against Melee enemies", "Damage against Ranged enemies", "Damage against Magical enemies",
                  "Damage against Hollow", "Damage against Fell", "Damage against Scavenger", "Damage against Vukah", "Damage against Wildlife and Wildbeasts", "Damage against Drak", "Damage against Flying enemies"],
    "leech": ["Health Leech"], "resist": ["Frost Resistance", "Ice Resistance", "Fire Resistance", "Shock Resistance", "Poison Resistance", "Shroud Resistance", "Cutting Resistance", "Blunt Resistance", "Piercing Resistance"],
    "speed": ["Attack Speed", "Draw Speed"],
}
WEAPON_KINDS = {"Bow": "bow", "Wand": "wand", "Staff": "staff", "Daggers": "dagger", "Greatsword": "greatsword", "Two-Handed Axe": "twoHanded", "Two-Handed Hammer": "twoHanded",
                "One-Handed Sword": "oneHanded", "One-Handed Axe": "oneHanded", "One-Handed Club": "oneHanded"}
strings = [re.sub(r"<[^>]*>", "", english.get(key, "")).strip() for key in used]
stat_names = {name: [i for i, s in enumerate(strings) if s in names] for name, names in STATS.items()}
weapon_names = {i: WEAPON_KINDS[s] for i, s in enumerate(strings) if s in WEAPON_KINDS}

compact = dict(ensure_ascii=False, separators=(",", ":"))
(out / "data.json").write_text(json.dumps({"items": items, "perks": perks, "stats": stat_names, "weapons": weapon_names}, **compact) + "\n", "utf8")

jobs = []
def job(path, name, size, **options):
    jobs.append((src / path, out / name, size, options))
for folder in ("icon", "perk"):
    (out / folder).mkdir(exist_ok=True)
    for old in (out / folder).glob("*.webp"): old.unlink()
for name in pictures: job(f"icons/{name}.png", f"icon/{name[:10]}.webp", 160, quality=80)
assert len({name[:10] for name in pictures}) == len(pictures)
for texture, number in perk_pictures.items(): job(f"art/{texture}.png", f"perk/{number}.webp", 64, lossless=True)
# The tiles, frames and lines the screens are drawn with.
for texture, name, size in [
    ("itemslot_backpack", "tile", 192), ("itemslot_backpack_outline", "tile-edge", 192), ("itemslot_backpack_subtle", "tile-empty", 128),
    ("basic_widget_background", "card", 512), ("fancy_box_background_pattern", "pattern", 512),
    ("fancy_box_frame", "frame", 512), ("separator_line_horizontal", "line", 960),
    ("fancy_button_standalone_base", "button", 272), ("fancy_button_standalone_ornament", "button-lines", 272),
]: job(f"art/{texture}.png", f"ui-{name}.webp", size, lossless=True)
GLYPHS = {"head": "equipmentslot_head", "chest": "equipmentslot_upperbody", "arms": "equipmentslot_arms", "legs": "equipmentslot_legs",
          "feet": "equipmentslot_feet", "ring": "equipmentslot_ring", "shield": "equipmentslot_shield", "hook": "equipmentslot_hookshot",
          "glider": "equipmentslot_glider", "backpack": "equipmentslot_backpack", "melee": "recipe_category_weapon", "ranged": "equipmentslot_ranged",
          "mid": "recipe_category_magical", "spell": "recipe_category_magical", "arrow": "recipe_category_ammo", "consumable": "recipe_category_supplies",
          "other": "recipe_category_resources"}
for name, texture in GLYPHS.items():
    job(f"art/{texture}.png", f"glyph-{name}.webp", 96, lossless=True)
with ThreadPoolExecutor(8) as pool: list(pool.map(convert, jobs))

strip = lambda s: re.sub(r"\s+", " ", re.sub(r"<[^>]*>", "", s)).strip()
for locale, name in LOCALES.items():
    t = load_text(name)
    get = lambda key: strip(t.get(key) or english.get(key) or "")
    missing = [k for k, v in UI.items() if not get(v)]
    (out / f"{locale}.json").write_text(json.dumps({"ui": {k: get(v) for k, v in UI.items()}, "text": [get(k) for k in used]}, **compact) + "\n", "utf8")
    if missing: print(locale, "missing", missing)
print(len(items), "items,", len(perks), "perks,", len(used), "texts;", unnamed, "without a name skipped")
