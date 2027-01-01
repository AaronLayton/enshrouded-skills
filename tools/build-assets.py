"""Packs decoded Enshrouded UI textures and sounds into what the site ships.

    python tools/build-assets.py <dir>

<dir> holds art/*.png (decoded textures, premultiplied alpha as in the game),
snd/*.wav and art_map.json (app node id -> texture names). Writes
public/game/*, public/sounds/* and src/render/atlas.json.
"""
import json, subprocess, sys
from pathlib import Path
import numpy as np
from PIL import Image

src = Path(sys.argv[1])
root = Path(__file__).resolve().parent.parent
game = root / "public/game"
snd = root / "public/sounds"
PAD = 8

def tex(name):
    return Image.open(src / f"art/{name}.png").convert("RGBA")

art = json.loads((src / "art_map.json").read_text("utf8"))
names = []
for kind in ("activeskill", "passiveskill", "attribute"):
    names += [f"skillnode_{kind}_{s}" for s in ("activated", "inreach", "outofreach")]
names += ["skillnode_activeskill_glow", "skillnode_glow", "skillnode_starting",
          "skillnode_connection", "skillnode_connection_glow", "skillnode_connection_inactive"]
names += sorted({v[k] for v in art.values() for k in ("icon", "iconOff") if v.get(k)})

# Shelf packing, tallest first; every sprite is padded by repeating its edge so
# mipmaps never bleed between neighbours.
images = {n: tex(n) for n in dict.fromkeys(names)}
W = 1536
x = y = shelf = 0
rects = {}
for n, im in sorted(images.items(), key=lambda kv: -kv[1].height):
    w, h = im.width + 2 * PAD, im.height + 2 * PAD
    if x + w > W:
        x, y, shelf = 0, y + shelf, 0
    rects[n] = [x + PAD, y + PAD, im.width, im.height]
    x, shelf = x + w, max(shelf, h)
H = (y + shelf + 15) // 16 * 16
atlas = np.zeros((H, W, 4), np.uint8)
for n, im in images.items():
    rx, ry, w, h = rects[n]
    atlas[ry - PAD:ry + h + PAD, rx - PAD:rx + w + PAD] = np.pad(np.array(im), ((PAD, PAD), (PAD, PAD), (0, 0)), "edge")

def save(a, name, **kw):
    im = a if isinstance(a, Image.Image) else Image.fromarray(a)
    im.save(game / name, "WEBP", method=6, **({"lossless": True, "exact": True} | kw))

save(atlas, "atlas.webp")
(root / "src/render/atlas.json").write_text(json.dumps({"width": W, "height": H, "rects": rects}, separators=(",", ":")) + "\n", "utf8")
save(tex("skilltree_bg_layer_01"), "bg.webp")
save(tex("skilltree_starter_ring"), "ring.webp")
(root / "src/render/nodeArt.json").write_text(json.dumps(
    {k: {"kind": v["kind"], "cls": v["cls"], **({"icon": v["icon"], "iconOff": v["iconOff"]} if v.get("icon") else {})}
     for k, v in sorted(art.items(), key=lambda kv: int(kv[0]))}, separators=(",", ":")) + "\n", "utf8")

# The DOM expects straight alpha.
def straight(name):
    a = np.array(tex(name)).astype(np.float32)
    al = a[..., 3:4]
    a[..., :3] = np.where(al > 0, np.minimum(255, a[..., :3] * 255 / np.maximum(al, 1)), 0)
    return a.round().astype(np.uint8)

for n in ("menu_toptab_background", "tab_highlight", "basic_widget_background", "basic_widget_header",
          "basic_widget_highlight", "separator_line_horizontal", "fancy_button_simple_standalone",
          "fancy_button_simple_ornament_standalone", "fancy_button_simple_backglow_standalone",
          "Token_SkillPoint_icon", "checkmark", "locked", "diamond",
          "mouse_hint_wheel_up", "mouse_hint_wheel_down", "mouse_hint_rmb"):
    save(straight(n), n.lower() + ".webp")

for wav in sorted((src / "snd").glob("*.wav")):
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(wav), "-ac", "2", "-c:a", "libmp3lame", "-q:a", "4", str(snd / (wav.stem + ".mp3"))], check=True)
bad = [n for n, im in images.items() if (np.array(im)[..., :3].max(-1).astype(int) - np.array(im)[..., 3]).max() > 3]
print("atlas", W, H, "| not premultiplied:", bad[:8], len(bad))
