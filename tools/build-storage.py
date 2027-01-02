"""Writes public/items/storage.json: how high each item stacks, and the group a
tidied chest files it under.

    python tools/build-storage.py <dir>

<dir> holds ItemInfo/*.json (kfc-parser unpack -f tkeen::ItemInfo). Run
tools/build-items.py first: only items it knows are written.
"""
import collections, json, re, sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent
known = json.loads((root / "public/items/data.json").read_text("utf8"))["items"]

# In the order a tidied set of chests goes through them; src/storage/tidy.ts has the same list.
GROUPS = ["weapon", "armor", "jewel", "ammo", "potion", "food", "mineral", "plant", "creature", "block", "furniture", "tool", "keepsake"]

MINERAL = r"Ore|_Bar\b|_Bars?\b|Metal|Coal|Charcoal|Stone|Brick|Clay|Glass|Dust|Powder|Salt|Saltpeter|Sulfur|Lime|Mortar|Concrete|Amber|Amethyst|Aquamarine|Diamond|Lapis|Moonstone|Obsidian|Crystal|Gem|Vitriol|Mercury|Nail|Alloy|Wire|Plate|Sheet|Scrap|Shards|Core|Infusion|Flint|Basalt|Granite|Marble|Malachite|Padlock|Component|Tar\b|Fuel|Resin|Mauveine|Acid\b|Alchemical|Antiseptic|Ectoplasm|Essence|Rune|Fognest|GlowDirt|Nitrate|Pearl"
PLANT = r"Wood|Log|Plank|Twig|Stick|Flower|Plant|Flax|Linen|Fabric|Cloth|String|Yarn|Cotton|Silk|Wool|Paper|Seed|Mushroom|Mycelium|Spore|Shroom|Chamomile|Indigo|Flour|Grain|Herb|Night_|Leaf|Root|Fiber|Fibre|Petal|Vine|Moss|Coffee|Tea|Honey|Wax|Lily|Saffron|Torn|Wheat|Sugar|Yeast|Rope|Rice|Rooibos|Aloe|Wolfsbane|Leaves|Straw|Spice"

def group(item):
    kind, name, slot = item["category"], item["debugName"], item["equipment"]["slot"]
    if re.search(r"FishingBait", name): return "tool"
    if re.search(r"Trophy|OldBooks", name): return "keepsake"
    if re.search(r"_dish_|SlurpBroth|Pastry", name): return "food"
    if re.search(r"Grenade|Consumable_Scroll", name) or kind == "Ammunition": return "ammo"
    if re.search(r"Seedling|Sapling", name): return "plant"
    if kind == "Weapons" or slot == "Shield": return "weapon"
    if kind == "WeaponGem" or slot == "Armour_Ring": return "jewel"
    if kind == "Equipment": return "armor"
    if kind in ("Tools", "FishingRod", "Instrument") or name.startswith("Tool_"): return "tool"
    if kind == "Consumables": return "food" if "Food_" in name else "potion"
    if kind == "AnimalFood": return "food"
    if name.startswith(("Block_", "Build_TerrainMaterial")) or kind == "Blueprints": return "block"
    if kind == "BuildTools": return "furniture"
    if kind == "Materials":
        if re.search(PLANT, name): return "plant"
        if re.search(MINERAL, name): return "mineral"
        return "creature"
    return "keepsake"

rows, count, names = {}, collections.Counter(), collections.defaultdict(list)
for f in sorted((Path(sys.argv[1]) / "ItemInfo").glob("*.json")):
    item = json.loads(f.read_text("utf8"))
    key = str(item["itemId"]["value"])
    if key not in known: continue
    g = group(item)
    rows[key] = [item["maxStackSize"], GROUPS.index(g)]
    count[g] += 1
    names[g].append(item["debugName"])
missing = len(known) - len(rows)
if missing: print(missing, "known items have no record")
(root / "public/items/storage.json").write_text(json.dumps({"groups": GROUPS, "items": rows}, separators=(",", ":")) + "\n", "utf8")
print(count)
if "--names" in sys.argv:
    for g in GROUPS: print(g, [n for n in names[g] if n.startswith(("Material", "_Material", "ZZ"))][:400])
