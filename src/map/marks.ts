// How a marker looks: the picture or the dot, how large, and ticked or not.
// The flat map and the 3D one draw the same ones.
import type { Layer } from "./data";
import { isCrowd } from "./data";

/** The game's five zoom steps, and the scales halfway between them. */
export const ZOOMS = [16, 8, 4, 2, 0.7] as const;
const BETWEEN = [11.3, 5.66, 2.83, 1.18];
export const stepOf = (zoom: number) => BETWEEN.filter((edge) => zoom < edge).length;
export const MARKER = 93;
const CELL = 96;
const COLUMNS = 10;
const FEW = 120;

// The colours the game offers for a marker of your own: its disc, its icon,
// and (ours) what is left of it when it is only a dot.
const DISCS: Record<string, [base: string, ink: string, dot: string]> = {
  White: ["#e7e7e7", "#444444", "#e7e7e7"], Green: ["#8eaf7f", "#2f4b24", "#7fd06a"], Red: ["#f2c4c4", "#532828", "#f0705f"], Blue: ["#c6caf5", "#222543", "#8ea2ff"],
  Yellow: ["#9a732b", "#f7e1c8", "#f2b632"], Purple: ["#6e4b86", "#dcc7e2", "#c98ae0"], Turquoise: ["#4b8683", "#bdf2ef", "#5fe0d4"], Black: ["#57575b", "#c3c3ca", "#8b7f70"],
};
const MUTED: (typeof DISCS)[string] = ["#57554f", "#b5b1a6", "#aaa79d"];

export type Look = "plain" | "muted";
export type Shape = { image: OffscreenCanvas; size: number };

export class Marks {
  sheet: ImageBitmap | null = null;
  /** The places looked for, if something is. */
  only: ReadonlySet<number> | null = null;
  dpr = 1;
  private shapes = new Map<string, Shape>();
  constructor(private front: HTMLCanvasElement, private pen: CanvasRenderingContext2D) {}
  clear = () => this.shapes.clear();
  /** How many screen pixels one of the game's 1440p pixels is. */
  get unit() {
    return innerWidth <= 760 || innerHeight <= 480 ? 0.42 : innerHeight / 1440;
  }
  isDot(layer: Layer, zoom: number) {
    const step = stepOf(zoom);
    // A handful of places is worth showing in full from any height.
    if (this.only && this.only.size <= FEW) return false;
    return layer.disc ? step > (isCrowd(layer) ? 1 : 3) : step > Math.min(layer.small ?? 10, layer.hide ?? 10);
  }
  /** CSS pixels across. */
  sizeOf(layer: Layer, zoom: number): number {
    if (!layer.icon && layer.icon !== 0) return 0;
    const near = Math.min(1, Math.max(0, Math.log2(zoom / 0.7) / Math.log2(8 / 0.7)));
    if (this.isDot(layer, zoom)) return (isCrowd(layer) && !this.only ? 9 : 17) * this.unit * (1 + near * 0.6);
    if (layer.fixed) return MARKER * this.unit;
    // Half as large from afar, and growing with the land itself.
    const close = Math.min(1, Math.max(0, (zoom - 0.7) / 7.3));
    return MARKER * this.unit * (layer.disc ? 0.62 : (layer.size ?? 1)) * (0.5 + 0.5 * close);
  }

  shape(layer: Layer, look: Look, zoom: number): Shape {
    const size = Math.round(this.sizeOf(layer, zoom) * this.dpr);
    const dot = this.isDot(layer, zoom);
    const key = `${layer.id} ${look} ${dot} ${size}`;
    const old = this.shapes.get(key);
    if (old) return old;
    if (this.shapes.size > 2000) this.shapes.clear();
    const room = Math.max(4, size + 4);
    const image = new OffscreenCanvas(room, room);
    const pen = image.getContext("2d")!;
    pen.imageSmoothingQuality = "high";
    const middle = room / 2;
    const [base, ink, spotColor] = look === "muted" ? MUTED : DISCS[layer.disc ?? "White"];
    if (dot) {
      pen.fillStyle = look === "muted" || layer.disc ? spotColor : (layer.dot ?? "#fff");
      pen.strokeStyle = "rgb(20 18 16 / 0.75)";
      pen.lineWidth = Math.max(1, size * 0.14);
      pen.beginPath();
      if (layer.disc) pen.arc(middle, middle, size * 0.42, 0, 7);
      else {
        const r = size * 0.5;
        pen.moveTo(middle, middle - r); pen.lineTo(middle + r, middle); pen.lineTo(middle, middle + r); pen.lineTo(middle - r, middle);
        pen.closePath();
      }
      pen.fill();
      if (layer.disc) pen.stroke();
    } else if (layer.disc) {
      const paint = (cell: number, color: string, scale: number, mode: GlobalCompositeOperation) => {
        const part = new OffscreenCanvas(room, room);
        const p = part.getContext("2d")!;
        p.imageSmoothingQuality = "high";
        this.stamp(p, cell, middle, middle, size * scale);
        p.globalCompositeOperation = mode;
        p.fillStyle = color;
        p.fillRect(0, 0, room, room);
        p.globalCompositeOperation = "destination-in";
        this.stamp(p, cell, middle, middle, size * scale);
        pen.drawImage(part, 0, 0);
      };
      paint(this.cell("custommarkerbase"), base, 1.18, "multiply");
      paint(layer.icon!, ink, 0.68, "source-in");
    } else {
      if (look === "muted" && layer.muted === undefined) pen.filter = "grayscale(1) brightness(0.8)";
      this.stamp(pen, look === "muted" ? (layer.muted ?? layer.icon!) : layer.icon!, middle, middle, size);
    }
    const shape = { image, size: room / this.dpr };
    this.shapes.set(key, shape);
    return shape;
  }
  private cells: Record<string, number> = {};
  setArt(art: readonly string[]) {
    this.cells = Object.fromEntries(art.map((name, i) => [name, i]));
  }
  cell = (name: string) => this.cells[name] ?? 0;
  stamp(pen: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D, cell: number, x: number, y: number, size: number) {
    if (this.sheet) pen.drawImage(this.sheet, (cell % COLUMNS) * CELL, Math.floor(cell / COLUMNS) * CELL, CELL, CELL, x - size / 2, y - size / 2, size, size);
  }

  label(text: string, x: number, y: number, size: number, alpha: number) {
    const { pen } = this;
    pen.font = `400 ${size}px ${getComputedStyle(this.front).fontFamily}`;
    pen.letterSpacing = `${size * 0.13}px`;
    pen.textAlign = "center";
    pen.textBaseline = "middle";
    pen.globalAlpha = alpha;
    pen.shadowColor = "rgb(0 0 0 / 0.75)";
    pen.shadowBlur = size * 0.35 * this.dpr;
    pen.fillStyle = "#f1ede2";
    pen.fillText(text.toLocaleUpperCase(document.documentElement.lang || "en"), x + size * 0.065, y);
    pen.shadowBlur = 0;
    pen.globalAlpha = 1;
  }
}
