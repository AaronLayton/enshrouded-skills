// The torn-edged card behind tooltips and skill cards: the game's nine-slice
// textures, tinted and composed on a canvas at screen resolution.
import { useLayoutEffect, useRef } from "react";
import type { NodeClass } from "../render/config";

type Rgb = readonly [number, number, number];
type Palette = { body: Rgb; header: Rgb; light: Rgb; locked: Rgb; edge: Rgb };
export const PALETTES: Record<NodeClass, Palette> = {
  Ranger: { body: [10, 18, 4], header: [23, 59, 2], light: [62, 124, 25], locked: [46, 55, 38], edge: [190, 255, 150] },
  Mage: { body: [6, 11, 19], header: [1, 30, 59], light: [29, 76, 123], locked: [44, 53, 63], edge: [188, 234, 255] },
  Warrior: { body: [19, 6, 7], header: [60, 7, 9], light: [126, 30, 30], locked: [56, 40, 39], edge: [255, 140, 130] },
  Neutral: { body: [18, 14, 6], header: [58, 39, 4], light: [122, 88, 28], locked: [56, 51, 40], edge: [255, 214, 120] },
};

const textures = new Map<string, Promise<ImageBitmap | null>>();
const texture = (name: string) => {
  let t = textures.get(name);
  if (!t) {
    t = fetch(`/game/${name}.webp`)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(name))))
      .then((b) => createImageBitmap(b))
      .catch(() => {
        textures.delete(name);
        return null;
      });
    textures.set(name, t);
  }
  return t;
};
export const preloadCardArt = () => void Promise.all(["basic_widget_background", "basic_widget_highlight"].map(texture));

const css = ([r, g, b]: Rgb, a = 1) => `rgba(${r},${g},${b},${a})`;

const nineSlice = (ctx: CanvasRenderingContext2D, image: ImageBitmap, w: number, h: number, slice: number, corner: number) => {
  const sx = [0, slice, image.width - slice, image.width];
  const sy = [0, slice, image.height - slice, image.height];
  const dx = [0, corner, w - corner, w];
  const dy = [0, corner, h - corner, h];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      ctx.drawImage(image, sx[i], sy[j], sx[i + 1] - sx[i], sy[j + 1] - sy[j], dx[i], dy[j], dx[i + 1] - dx[i], dy[j + 1] - dy[j]);
    }
  }
};

type Props = { cls: NodeClass; unlocked: boolean; /** The bright outline of an opened card. */ outlined: boolean; headerRatio?: string };

export const CardArt = ({ cls, unlocked, outlined }: Props) => {
  const ref = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    const canvas = ref.current!;
    const card = canvas.parentElement!;
    let cancelled = false;
    const draw = async () => {
      const [shape, outline] = await Promise.all([texture("basic_widget_background"), texture("basic_widget_highlight")]);
      if (cancelled || !shape || !outline) return;
      const dpr = window.devicePixelRatio || 1;
      const w = Math.round(card.offsetWidth * dpr);
      const h = Math.round(card.offsetHeight * dpr);
      if (!w || !h) return;
      const header = (card.querySelector<HTMLElement>("[data-card-header]")?.offsetHeight ?? 0) * dpr;
      const unit = Number.parseFloat(getComputedStyle(card).getPropertyValue("--px")) * dpr || dpr;
      const corner = Math.min(51 * unit, w / 3, h / 3);
      const palette = PALETTES[cls];
      const ctx = canvas.getContext("2d")!;
      canvas.width = w;
      canvas.height = h;

      nineSlice(ctx, shape, w, h, 51, corner);
      ctx.globalCompositeOperation = "source-atop";
      ctx.fillStyle = css(palette.body);
      ctx.fillRect(0, 0, w, h);

      if (header) {
        // The header ends in the same torn edge as the card's own bottom.
        const band = new OffscreenCanvas(w, Math.ceil(header + 6 * unit));
        const b = band.getContext("2d")!;
        b.drawImage(shape, 51, 420, 410, 92, 0, band.height - 92 * unit, w, 92 * unit);
        b.fillRect(0, 0, w, band.height - 40 * unit);
        b.globalCompositeOperation = "source-atop";
        b.fillStyle = css(unlocked ? palette.header : palette.locked);
        b.fillRect(0, 0, w, band.height);
        if (unlocked) {
          // Lit from the upper left.
          const light = b.createLinearGradient(0, 0, w * 0.16, header * 1.05);
          light.addColorStop(0, css(palette.light, 1));
          light.addColorStop(0.35, css(palette.light, 0.78));
          light.addColorStop(1, css(palette.light, 0));
          b.fillStyle = light;
          b.fillRect(0, 0, w, band.height);
          const sky = b.createLinearGradient(0, 0, 0, header * 0.8);
          sky.addColorStop(0, css(palette.light, 0.5));
          sky.addColorStop(1, css(palette.light, 0));
          b.fillStyle = sky;
          b.fillRect(0, 0, w, band.height);
        }
        ctx.drawImage(band, 0, 0);
      }
      // A soft bevel just inside the edge, and the lit outline of an open card.
      const line = new OffscreenCanvas(w, h);
      const l = line.getContext("2d")! as unknown as CanvasRenderingContext2D;
      nineSlice(l, outline, w, h, 51, corner);
      l.globalCompositeOperation = "source-in";
      // The outline is dimmer until the skill is unlocked.
      const [er, eg, eb] = palette.edge.map((c) => Math.round(unlocked ? c : c * 0.83));
      l.fillStyle = css(outlined ? [er, eg, eb] : palette.light);
      l.fillRect(0, 0, w, h);
      if (outlined) {
        ctx.save();
        ctx.filter = `blur(${3 * unit}px)`;
        ctx.globalAlpha = 0.45;
        ctx.drawImage(line, 0, 0);
        ctx.restore();
      }
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = outlined ? 1 : 0.4;
      ctx.drawImage(line, 0, 0);
      if (outlined) ctx.drawImage(line, 0, 0);
      ctx.globalAlpha = 1;
    };
    void draw();
    const observer = new ResizeObserver(() => void draw());
    observer.observe(card);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [cls, unlocked, outlined]);

  return <canvas ref={ref} className="card-art" aria-hidden="true" />;
};
