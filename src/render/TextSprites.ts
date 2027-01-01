// Level counters and class names, drawn once to a canvas at screen resolution
// and then used as sprites, so they can sit between the tree's layers.
import type { Sprites, Rect, Texture } from "./gl";
import { CLASS_HINTS } from "./config";

export type TextSprite = { uv: Rect; w: number; h: number };
export const FONT_STACK = `"Harmonique Display", Harmonique, Embervale, "Noto Sans", sans-serif`;
const FIGURES = `"Embervale Figures", ${FONT_STACK}`;
/** Height of a figure on a 1440p screen. */
const FIGURE_HEIGHT = 15.6;
/** Width of the badge on skills that worn gear raises. */
export const BADGE = 28;
const SHIRT = new Path2D("M9.6 5.8 11.4 5.2Q14 7.4 16.6 5.2L18.4 5.8 23.4 8.2 22 12.9 19 12V22.6H9V12L6 12.9 4.6 8.2Z");

/**
 * "3/3+1" as the game sets it, its baseline at cy: a long thin slash, a small
 * nought and room around the plus, over a tight dark edge with a little haze.
 */
const drawCounter = (ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, unit: number, color: string) => {
  ctx.save();
  // Sized by what the figures measure, so a fallback font fits as well.
  ctx.font = `400 100px ${FIGURES}`;
  const px = (FIGURE_HEIGHT / ctx.measureText("3").actualBoundingBoxAscent) * 100;
  const glyphs = [...text].map((char) => {
    const size = char === "0" ? px * 0.9 : px;
    ctx.font = `400 ${size}px ${FIGURES}`;
    return { char, size, width: char === "/" ? 9.6 : char === "+" ? 18 : ctx.measureText(char).width + (char === "1" ? -0.6 : 0.3) };
  });
  ctx.translate(cx, cy);
  ctx.scale(unit, unit);
  ctx.lineJoin = ctx.lineCap = "round";
  const slash = new Path2D("M-4.9 1.7-3 1.7 4.9-18.6 2.9-18.6Z");
  const plus = new Path2D("M-5.6-8.9H-.9V-13.6H.9V-8.9H5.6V-7.2H.9V-2.4H-.9V-7.2H-5.6Z");
  const draw = (edge: boolean) => {
    let x = -glyphs.reduce((sum, g) => sum + g.width, 0) / 2;
    for (const { char, size, width } of glyphs) {
      const mid = x + width / 2;
      x += width;
      const shape = char === "/" ? slash : char === "+" ? plus : null;
      ctx.save();
      ctx.translate(mid, 0);
      if (shape) edge ? ctx.stroke(shape) : ctx.fill(shape);
      else {
        ctx.font = `400 ${size}px ${FIGURES}`;
        if (edge) ctx.strokeText(char, 0, 0);
        else ctx.fillText(char, 0, 0);
      }
      ctx.restore();
    }
  };
  ctx.shadowColor = "rgba(0,0,0,.85)";
  ctx.shadowBlur = 3 * unit;
  ctx.strokeStyle = "rgba(18,10,12,.6)";
  ctx.lineWidth = 2.2;
  draw(true);
  ctx.shadowColor = "transparent";
  ctx.fillStyle = color;
  draw(false);
  ctx.restore();
};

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
  build(batch: Sprites, unit: number, labels: Record<string, string>, maxLevels: number[], bonuses: number[]) {
    const key = JSON.stringify([unit, labels, bonuses]);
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

    for (const max of maxLevels) {
      for (let level = 0; level <= max; level++) {
        for (const bonus of [0, ...bonuses]) {
          const text = bonus ? `${level}/${max}+${bonus}` : `${level}/${max}`;
          for (const lit of [0, 1]) {
            place(`${text}:${lit}`, (text.length * 13 + 16) * unit, 48 * unit, (cx, cy) => drawCounter(ctx, text, cx, cy, unit, lit ? "#f1ede4" : "#9b9495"));
          }
        }
      }
    }
    place("gear", (BADGE + 6) * unit, (BADGE + 6) * unit, (cx, cy) => {
      ctx.save();
      ctx.translate(cx - (BADGE / 2) * unit, cy - (BADGE / 2) * unit);
      ctx.scale(unit, unit);
      ctx.beginPath();
      ctx.roundRect(0.9, 0.9, BADGE - 1.8, BADGE - 1.8, 4);
      ctx.shadowColor = "rgba(0,0,0,.7)";
      ctx.shadowBlur = 3 * unit;
      ctx.fillStyle = "#10241a";
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.strokeStyle = "#62bd70";
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.fillStyle = "#6fc878";
      ctx.fill(SHIRT);
      ctx.restore();
    });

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
