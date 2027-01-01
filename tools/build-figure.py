"""Turns unpacked Enshrouded armour models into the figure on the Character page.

    python tools/build-figure.py <dir> --list   writes <dir>/content.txt
    python tools/build-figure.py <dir>          writes public/figure/*

<dir> holds ItemInfo/, RenderModel/, RenderMaterialResource/,
RenderTextureResource/, CharacterPresetCollection/ and ModelHierarchyResource/
(kfc-parser unpack) and content/<hash>.raw, the blobs
named in content.txt ("size hash0 hash1 hash2 file"). Run build-items.py first:
only armour the site offers gets a model.
"""
import gzip, io, json, struct, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
from PIL import Image

src = Path(sys.argv[1])
root = Path(__file__).resolve().parent.parent
out = root / "public/figure"
SKELETON = "87b29df6-6518-43ef-9298-e3f85a6204b9"
ARMOUR = ["head", "chest", "arms", "legs", "feet"]
# What a piece of armour can hide, by bit.
BODY = ["Head", "Hair", "EyeBrow", "Beard", "Neck", "Collar", "Chest", "Waist", "UpperArms", "LowerArms", "Hands", "Crotch", "UpperLegs", "LowerLegs", "Feet"]
WEARER = ["VC_Body_Head_Male_01_young_caucasian", "VC_Hair_04_01_pixie", *(f"VC_Body_{p}_01" for p in BODY[4:])]

# The same in the lists of faces a player can choose from.
CHOSEN = ["head", "hair", "eyeBrow", "beard", "neck", "collar", "chest", "waist", "upperArms", "lowerArms", "hands", "crotch", "upperLegs", "lowerLegs", "feet"]

read = lambda path: json.loads(path.read_text("utf8"))
find = lambda kind, guid: read(next((src / kind).glob(f"{guid}_*.json")))
blob = lambda h: f"{h['hash0']:08x}{h['hash1']:08x}{h['hash2']:08x}.raw"
known = read(root / "public/items/data.json")["items"]

wanted, body = {}, {}
for f in sorted((src / "ItemInfo").glob("*.json")):
    i = read(f)
    item = known.get(str(i["itemId"]["value"]), {})
    if i["debugName"].startswith("VC_"): body[i["debugName"]] = i
    elif item.get("s") in ARMOUR and item.get("p"): wanted[i["itemId"]["value"]] = i
def parts(model):
    lod = model["lods"][0]
    return [m for m in model["meshes"][lod["meshOffset"]:][:lod["meshCount"]] if m["indexCount"]]

by_guid = {i["$guid"]: i for i in body.values()}
chosen = read(next((src / "CharacterPresetCollection").glob("*.json")))
# A save names one of these for its face and body; hair and beard apart.
faces_of = {p["presetId"]["value"]: [by_guid.get(p["references"].get(part)) for part in CHOSEN] for p in chosen["presets"]}
faces_of = {k: v for k, v in faces_of.items() if v[0] and v[0]["iconModel"]}
hairs = {i["itemId"]["value"]: i for name, i in body.items() if name.startswith(("VC_Hair", "VC_Beard")) and i["iconModel"]}
body = [body[name] for name in WEARER]
looks_like = [i for face in faces_of.values() for n, i in enumerate(face) if i and n not in (1, 2, 3)]
models = {g: find("RenderModel", g) for g in dict.fromkeys(i["iconModel"] for i in [*body, *wanted.values(), *looks_like, *hairs.values()] if i["iconModel"])}
models = {g: m for g, m in models.items() if parts(m)}

materials = {g: find("RenderMaterialResource", g) for g in dict.fromkeys(m["materials"][p["materialIndex"]]["material"] for m in models.values() for p in parts(m))}

gradients = {c["colorGradient"]: find("RenderTextureResource", c["colorGradient"]) for c in chosen["colors"] if c["colorGradient"]}

if "--list" in sys.argv:
    hashes = [g["content"]["hash"] for g in gradients.values()] + [m["renderData"]["hash"] for m in models.values()] + [i["texture"]["content"]["hash"] for m in materials.values() for i in m["images"]]
    lines = dict.fromkeys(f"{h['size']} {h['hash0']} {h['hash1']} {h['hash2']} {blob(h)}" for h in hashes)
    (src / "content.txt").write_text("\n".join(lines))
    print(len(models), "models,", len(materials), "materials,", len(lines), "blobs")
    sys.exit()

DXGI = {"BC1": (71, 8), "BC4": (80, 8), "BC5": (83, 16), "BC7": (98, 16)}
def texture(image, size):
    """The mip level that fits the size, decoded."""
    t = image["texture"]
    kind, block = DXGI[t["format"][:3]]
    levels = t["mipChainContentRanges"] or [{"start": 0}]  # small ones are kept whole
    level = 0
    while max(t["width"], t["height"]) >> level > size and level + 1 < len(levels): level += 1
    w, h = max(1, t["width"] >> level), max(1, t["height"] >> level)
    data = (src / "content" / blob(t["content"]["hash"])).read_bytes()[levels[level]["start"]:][:(w + 3) // 4 * ((h + 3) // 4) * block]
    head = struct.pack("<4sIIIIIII44x", b"DDS ", 124, 0x81007, h, w, len(data), 0, 1) + struct.pack("<II4sIIIII", 32, 4, b"DX10", 0, 0, 0, 0, 0)
    head += struct.pack("<IIIII", 0x1000, 0, 0, 0, 0) + struct.pack("<IIIII", kind, 3, 0, 1, 0)
    im = Image.open(io.BytesIO(head + data))
    im.load()
    return im

(out / "m").mkdir(parents=True, exist_ok=True)
(out / "t").mkdir(exist_ok=True)
for folder in "mt":
    for old in (out / folder).glob("*"): old.unlink()

def save_material(job):
    number, m = job
    images = {i["dataOffset"]: i for i in m["images"]}
    albedo = texture(images[20], 512).convert("RGBA")
    cut = bool({"AlphaTested", "HashedAlpha"} & set(m["flags"]))
    (albedo if cut else albedo.convert("RGB")).save(out / f"t/{number}a.webp", "WEBP", quality=72, method=5)
    # The other maps as grey tiles, side by side: normal x and y and the three
    # material channels, then the masks of the three tints, whose edges show.
    def sheet(name, size, channels):
        Image.fromarray(np.hstack([np.asarray(c.resize((size, size), Image.BOX)) for c in channels])).save(out / f"t/{number}{name}.webp", "WEBP", quality=70, method=5)
    sheet("b", 256, [*texture(images[28], 256).convert("RGB").split()[:2], *texture(images[44], 256).convert("RGB").split()])
    masks = [texture(images[o], 512).convert("L") if o in images else Image.new("L", (1, 1)) for o in (112, 116, 120)]
    tinted = any(m.getextrema()[1] > 20 for m in masks)
    if tinted: sheet("c", 512, masks)
    scale = struct.unpack_from("<2f", bytes(m["data"]), 60)
    return [round(scale[0], 3), round(scale[1], 3), int(tinted), int(cut), int("DoubleSided" in str(m["flags"]))]

def save_model(job):
    number, model = job
    data = (src / "content" / blob(model["renderData"]["hash"])).read_bytes()
    chunks, rows = [], []
    low, span = (np.array([model[k][a] for a in "xyz"]) for k in ("positionOffset", "positionScale"))
    bones = np.array((model["skinningMap"] or [0]) + [0] * 256, np.uint8)
    for p in parts(model):
        n = p["vertexCount"]
        # Positions (21 bits each), normals, tangents, colours and uvs, one list after another.
        v = np.frombuffer(data, np.uint32, n * 6, model["vertexData"]["start"] + p["vertexDataByteOffset"])
        a, b = v[: n * 2].reshape(n, 2).T
        turned, uv = v[n * 2 : n * 3].astype(np.int64), v[n * 5 :]
        x, y, z = a >> 11, ((a & 0x7FF) << 10) | (b >> 21), b & 0x1FFFFF
        position = (np.stack([x, y, z], 1) >> 5).astype(np.uint16)
        signed = lambda shift: ((turned >> shift & 1023) ^ 512) - 512
        normal = np.clip(np.round(np.stack([signed(0), signed(10), signed(20)], 1) / 511 * 127), -127, 127).astype(np.int8)
        skin = np.frombuffer(data, np.uint8, n * 8, model["skinningData"]["start"] + p["skinVertexOffset"] * 8).reshape(n, 8) if model["skinningData"]["count"] else np.tile(np.uint8([0, 0, 0, 0, 255, 0, 0, 0]), (n, 1))
        index = np.frombuffer(data, np.uint16, p["indexCount"], model["indexData"]["start"] + p["indexOffset"] * 2)
        # One attribute after another packs better than vertex by vertex.
        chunks += [position.T.tobytes(), uv.tobytes(), index.tobytes(), normal.T.tobytes(), np.where(skin[:, 4:] > 0, bones[skin[:, :4]], 0).astype(np.uint8).T.tobytes(), skin[:, 4:].T.tobytes()]
        rows.append([n, p["indexCount"], material_number[model["materials"][p["materialIndex"]]["material"]]])
    (out / f"m/{number}.bin").write_bytes(gzip.compress(b"".join(chunks), 9, mtime=0))
    scale = model["globalScale"]
    return {"p": rows, "o": [round(float(c) * scale, 5) for c in low], "s": [round(float(c) * scale * 65536 / 65535, 5) for c in span]}

# Many materials differ only in settings that do not matter here.
def face(m): return json.dumps([m["data"][60:68], sorted({"DoubleSided", "AlphaTested", "HashedAlpha"} & set(m["flags"])), [(i["dataOffset"], i["texture"]["content"]["hash"]) for i in m["images"] if i["dataOffset"] in (20, 28, 44, 112, 116, 120)]])
faces = {}
for m in materials.values(): faces.setdefault(face(m), m)
order = list(faces)
material_number = {g: order.index(face(m)) for g, m in materials.items()}
with ThreadPoolExecutor(8) as pool:
    looks = list(pool.map(save_material, enumerate(faces.values())))
    shapes = list(pool.map(save_model, enumerate(models.values())))

number = {g: n for n, g in enumerate(models)}
def tint(i):
    c = i["itemColorCombinationSetup"]
    return [c[f"color{n}"] & 0xFFFFFF for n in range(3)] if c["isSet"] else []  # 0xBBGGRR
def hides(i): return sum(1 << BODY.index(part[9:]) for part in i["equipment"]["hideMask"] if part[9:] in BODY)

def color(c):
    """One tint as 0xBBGGRR (linear), or for hair its shades from root to tip."""
    if c["colorGradient"]:
        row = (src / "content" / blob(gradients[c["colorGradient"]]["content"]["hash"])).read_bytes()[:1024]
        return [int.from_bytes(row[i * 4:i * 4 + 3], "little") for i in (4, 36, 72, 108, 144, 180, 216, 251)]
    return sum(min(255, round(c["color"][k] * 255)) << shift for k, shift in (("red", 0), ("green", 8), ("blue", 16)))
def part(i): return [number[i["iconModel"]], *tint(i)]
sets = {}
def set_of(face):
    key = json.dumps([[n, *part(i)] for n, i in enumerate(face) if n > 3 and i and i["iconModel"] in number])
    return sets.setdefault(key, len(sets))

bones = find("ModelHierarchyResource", SKELETON)
flat = lambda *groups: [round(v, 6) for g in groups for v in g.values()]
skeleton = [[-1 if parent == 65535 else parent, *flat(j["orientation"], j["position"], j["scale"])] for parent, j in zip(bones["jointParentIndices"], bones["defaultPoseJoints"])]
(out / "data.json").write_text(json.dumps({
    "items": {k: [number[i["iconModel"]], hides(i), *tint(i)] for k, i in wanted.items()},
    "body": [[number[i["iconModel"]], BODY.index(i["equipment"]["slot"][9:]), *tint(i)] for i in body],
    "faces": {k: [number[v[0]["iconModel"]], set_of(v)] for k, v in faces_of.items()},
    "bodies": [[[n, *rest] for n, *rest in json.loads(key)] for key in sets],
    "hairs": {k: number[i["iconModel"]] for k, i in hairs.items() if i["iconModel"] in number},
    "colors": {c["colorPresetId"]["value"]: color(c) for c in chosen["colors"]},
    "models": shapes, "materials": looks, "bones": skeleton,
}, separators=(",", ":")) + "\n", "utf8")
size = lambda folder: sum(f.stat().st_size for f in (out / folder).glob("*")) / 1e6
print(len(wanted), "items,", len(shapes), f"models {size('m'):.1f} MB,", len(looks), f"materials {size('t'):.1f} MB")
