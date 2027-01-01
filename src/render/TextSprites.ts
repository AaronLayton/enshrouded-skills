// Level counters and class names, drawn once to a canvas at screen resolution
// and then used as sprites, so they can sit between the tree's layers.
import type { Sprites, Rect, Texture } from "./gl";
import { CLASS_HINTS } from "./config";

export type TextSprite = { uv: Rect; w: number; h: number };
export const FONT_STACK = `"Harmonique Display", Harmonique, Embervale, "Noto Sans", sans-serif`;

export class TextSprites {
  texture: Texture | null = null;
  private sprites = new Map<string, TextSprite>();
  private key = "";

  get(name: string) {
    return this.sprites.get(name);
  }

  /** Draws everything again on the next frame, for a font that came late. */
  refresh() {
    this.key = "";
  }

  /** `unit` is how many device pixels one 1440p pixel takes. */
  build(batch: Sprites, unit: number, labels: Record<string, string>, maxLevels: number[]) {
    const key = JSON.stringify([unit, labels]);
    if (key === this.key) return;
    this.key = key;
    this.sprites.clear();
    const size = 2048;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d")!;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    let x = 0;
    let y = 0;
    let shelf = 0;
    const place = (name: string, w: number, h: number, draw: (cx: number, cy: number) => void) => {
      w = Math.ceil(w);
      h = Math.ceil(h);
      if (x + w > size) {
        x = 0;
        y += shelf;
        shelf = 0;
      }
      draw(x + w / 2, y + h / 2);
      this.sprites.set(name, { uv: { u0: x / size, v0: y / size, u1: (x + w) / size, v1: (y + h) / size }, w, h });
      x += w + 2;
      shelf = Math.max(shelf, h + 2);
    };

    const levelPx = 27 * unit;
    ctx.font = `400 ${levelPx}px ${FONT_STACK}`;
    for (const max of maxLevels) {
      for (let level = 0; level <= max; level++) {
        const text = `${level}/${max}`;
        for (const lit of [0, 1]) {
          place(`${text}:${lit}`, ctx.measureText(text).width + 20 * unit, 40 * unit, (cx, cy) => {
            ctx.shadowColor = "rgba(0,0,0,.95)";
            ctx.shadowBlur = 5 * unit;
            ctx.fillStyle = lit ? "rgba(238,234,228,.92)" : "#a8a3a3";
            ctx.fillText(text, cx, cy + levelPx * 0.3 - 1.5 * unit);
            ctx.shadowColor = "transparent";
          });
        }
      }
    }

    const labelPx = 29 * unit;
    ctx.font = `700 ${labelPx}px ${FONT_STACK}`;
    ctx.letterSpacing = `${0.9 * unit}px`;
    for (const { nameKey, pill } of CLASS_HINTS) {
      const text = (labels[nameKey] ?? nameKey).toLocaleUpperCase();
      const width = ctx.measureText(text).width;
      place(`pill:${nameKey}`, width + 90 * unit, 84 * unit, (cx, cy) => {
        ctx.save();
        ctx.filter = `blur(${5 * unit}px)`;
        ctx.fillStyle = `rgba(${pill},.74)`;
        ctx.beginPath();
        ctx.roundRect(cx - width / 2 - 19 * unit, cy - 23 * unit, width + 38 * unit, 46 * unit, 20 * unit);
        ctx.fill();
        ctx.restore();
      });
      // White: the colour goes on when it is drawn, as light over the pill.
      place(nameKey, width + 20 * unit, 50 * unit, (cx, cy) => {
        ctx.fillStyle = "#fff";
        ctx.fillText(text, cx, cy + labelPx * 0.32);
      });
    }
    if (this.texture) batch.deleteTexture(this.texture);
    this.texture = batch.createTexture(canvas, { premultiply: true, mipmaps: false });
  }
}
