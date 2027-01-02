// The map on screen: where it is looking, how it is moved, and the markers
// over it. The ground is WebGL; markers and names are drawn on a flat canvas
// above it, only when something changed.
import type { LayerId, Layer, Region, Spot } from "./data";
import { WORLD, YIELD_GRID, isCrowd, picture } from "./data";
import { Ground, PER_ZOOM } from "./ground";
import { MARKER, Marks, stepOf, type Look, type Shape } from "./marks";
import { isLeft, type Fog, type Status, type Statuses } from "./progress";

const MIN_ZOOM_SLACK = 0.9;
const MAX_ZOOM = 24;
/** How far beyond the screen the sheet of dots reaches, in CSS pixels. */
const SPARE = 260;
const LONG_AGO = -1e9;

export type Scene = {
  spots: readonly Spot[];
  /** Layers that are shown, and whether finished places are left out. */
  shown: ReadonlySet<LayerId>;
  onlyMissing: boolean;
  /** Layers that are shown in full all the same. */
  forced: ReadonlySet<LayerId>;
  status: Statuses | null;
  selected: Spot | null;
  waypoint: { x: number; v: number } | null;
  regions: readonly Region[];
  fog: Fog | null;
  cover: number;
  flame: number;
  /** While something is looked for: the places that can have it, whatever else is hidden. */
  only: ReadonlySet<number> | null;
  /** Squares to light up, from 0 to 1. */
  yields: ReadonlyMap<number, number> | null;
  /** What the tabs and the panel cover, in CSS pixels. */
  inset: { top: number; right: number; bottom: number };
};
export type Pose = { x: number; v: number; zoom: number };
export type MapEvents = {
  onHover: (spot: Spot | null, at: { x: number; y: number } | null) => void;
  onPick: (spot: Spot | null) => void;
  onWaypoint: (at: { x: number; v: number }) => void;
  /** A right-click on the flat map, and where in the window it was. */
  onMenu: (at: { x: number; v: number }, client: { left: number; top: number }) => void;
  onPoint: (at: { x: number; v: number } | null) => void;
  onMove: () => void;
  onZoom: (direction: 1 | -1) => void;
};

/** Once only what is missing is shown, it is shown as it will look. */
export const lookOf = ({ onlyMissing }: Scene, status: Status | undefined): Look => (status === "missing" && !onlyMissing ? "muted" : "plain");
/** The places to draw, the selected one last. */
export function* visible(scene: Scene, selected = scene.selected): Iterable<Spot> {
  const { spots, shown, only, onlyMissing, forced, status } = scene;
  for (const spot of spots) {
    if (spot === selected) continue;
    if (only) {
      if (only.has(spot.id) && !(onlyMissing && status?.(spot) === "done")) yield spot;
      continue;
    }
    if (!shown.has(spot.layer.id) || (onlyMissing && status && !forced.has(spot.layer.id) && !isLeft(spot, status))) continue;
    yield spot;
  }
  if (selected) yield selected;
}

export class MapStage {
  private ground: Ground;
  private pen: CanvasRenderingContext2D;
  private scene: Scene;
  private at: Pose = { x: WORLD / 2, v: WORLD / 2, zoom: 0.5 };
  private goal: Pose | null = null;
  placed = false;
  private marks: Marks;
  /** Where something grows: square by square, and bolder for seeing from afar. */
  private heat: { near: OffscreenCanvas; far: OffscreenCanvas } | null = null;
  /** All the dots of chests, enemies and such in one picture, to slide along while the map moves. */
  private crowd: { image: OffscreenCanvas; at: Pose; middle: { x: number; y: number }; step: number } | null = null;
  /** That picture was stretched or shifted, so it needs doing again at rest. */
  private rough = false;
  private hovered: Spot | null = null;
  private dirty = true;
  private moved = true;
  private raf = 0;
  private last = 0;
  private lastGround = LONG_AGO;
  private stop = new AbortController();
  private pointers = new Map<number, { x: number; y: number }>();
  private dragged = 0;
  private fling = { x: 0, y: 0 };
  private draggedAt = LONG_AGO;
  private calm = matchMedia("(prefers-reduced-motion: reduce)");
  private width = 1;
  private height = 1;
  private dpr = 1;
  paused = false;

  constructor(private back: HTMLCanvasElement, private front: HTMLCanvasElement, scene: Scene, private events: MapEvents) {
    this.scene = scene;
    this.ground = new Ground(back, () => (this.moved = true));
    this.pen = front.getContext("2d")!;
    this.marks = new Marks(front, this.pen);
    this.marks.only = scene.only;
    this.listen();
    this.raf = requestAnimationFrame(this.tick);
  }

  load = async () => {
    const [sheet] = await Promise.all([picture("icons.webp"), this.ground.load()]);
    this.marks.sheet = sheet;
    this.crowd = null;
    this.dirty = true;
  };

  // ---- size and place

  /** CSS pixels per metre at a zoom of 1. */
  private get perZoom() {
    return PER_ZOOM * (innerHeight / 1440);
  }
  private get scale() {
    return this.at.zoom * this.perZoom;
  }
  private get unit() {
    return this.marks.unit;
  }
  /** The middle of the screen, as in the game, or of what the panel leaves free. */
  private get middle() {
    const { top, right, bottom } = this.scene.inset;
    return { x: (this.width - right) / 2, y: (this.height - bottom + (bottom ? top : 0)) / 2 };
  }
  private get minZoom() {
    return (Math.min((this.width - this.scene.inset.right) / WORLD, (this.height - this.scene.inset.bottom - this.scene.inset.top) / WORLD) / this.perZoom) * MIN_ZOOM_SLACK;
  }
  /** All of the world, clear of the tabs. */
  private get whole(): Pose {
    const { top, bottom } = this.scene.inset;
    const zoom = this.minZoom / MIN_ZOOM_SLACK;
    return { x: WORLD / 2, v: WORLD / 2 - (bottom ? 0 : top / 2 / (zoom * this.perZoom)), zoom };
  }
  resize() {
    const box = this.front.getBoundingClientRect();
    this.width = Math.max(1, box.width);
    this.height = Math.max(1, box.height);
    this.dpr = this.marks.dpr = Math.min(2, devicePixelRatio || 1);
    for (const canvas of [this.back, this.front]) {
      canvas.width = Math.round(this.width * this.dpr);
      canvas.height = Math.round(this.height * this.dpr);
    }
    this.marks.clear();
    this.crowd = null;
    if (!this.placed) this.at = this.whole;
    this.at = this.within(this.at);
    this.changed();
  }
  private changed() {
    this.dirty = this.moved = true;
  }
  private within = ({ x, v, zoom }: Pose): Pose => ({
    x: Math.min(WORLD, Math.max(0, x)),
    v: Math.min(WORLD, Math.max(0, v)),
    zoom: Math.min(MAX_ZOOM, Math.max(this.minZoom, zoom)),
  });
  toScreen = (x: number, v: number) => ({ x: this.middle.x + (x - this.at.x) * this.scale, y: this.middle.y + (v - this.at.v) * this.scale });
  private toWorld = (x: number, y: number) => ({ x: this.at.x + (x - this.middle.x) / this.scale, v: this.at.v + (y - this.middle.y) / this.scale });
  get pose(): Pose {
    return this.goal ?? this.at;
  }

  set(scene: Scene) {
    const before = this.scene;
    this.scene = scene;
    this.marks.only = scene.only;
    if (before.fog !== scene.fog) this.ground.setFog(scene.fog);
    if (before.yields !== scene.yields) this.heat = scene.yields ? this.drawHeat(scene.yields) : null;
    if ((["spots", "shown", "only", "onlyMissing", "forced", "status"] as const).some((part) => before[part] !== scene[part])) this.crowd = null;
    if (before.inset !== scene.inset && !this.placed) this.at = this.whole;
    this.changed();
  }

  go(pose: Partial<Pose>, now = false) {
    this.placed = true;
    this.fling = { x: 0, y: 0 };
    const goal = this.within({ ...this.pose, ...pose });
    if (now || this.calm.matches) [this.at, this.goal] = [goal, null];
    else this.goal = goal;
    this.changed();
  }
  overview = () => this.go(this.whole);
  /** One notch in or out, keeping what is under the pointer where it is. */
  zoom(factor: number, about: { x: number; y: number } = this.middle) {
    const from = this.pose;
    const zoom = this.within({ ...from, zoom: from.zoom * factor }).zoom;
    const scale = (z: number) => z * this.perZoom;
    const dx = about.x - this.middle.x, dy = about.y - this.middle.y;
    const shift = 1 / scale(from.zoom) - 1 / scale(zoom);
    this.go({ x: from.x + dx * shift, v: from.v + dy * shift, zoom });
  }

  // ---- input

  private listen() {
    const on = <K extends keyof HTMLElementEventMap>(name: K, act: (e: HTMLElementEventMap[K]) => void) => this.front.addEventListener(name, act, { signal: this.stop.signal, passive: false });
    const spot = (e: MouseEvent) => {
      const box = this.front.getBoundingClientRect();
      return { x: e.clientX - box.left, y: e.clientY - box.top };
    };
    on("pointerdown", (e) => {
      if (e.button) return;
      this.front.setPointerCapture(e.pointerId);
      if (!this.pointers.size) this.dragged = 0;
      this.pointers.set(e.pointerId, spot(e));
      this.fling = { x: 0, y: 0 };
      if (this.goal) [this.at, this.goal] = [this.at, null];
    });
    on("pointermove", (e) => {
      const at = spot(e), before = this.pointers.get(e.pointerId);
      if (!before) {
        if (e.pointerType === "mouse") this.hover(at);
        return;
      }
      const others = [...this.pointers].filter(([id]) => id !== e.pointerId).map(([, p]) => p);
      this.pointers.set(e.pointerId, at);
      const step = Math.hypot(at.x - before.x, at.y - before.y);
      this.dragged += step;
      if (this.dragged < 5) return;
      if (this.hovered) this.setHover(null, null);
      let next: Pose = { ...this.at };
      if (others.length) {
        const [other] = others;
        const factor = Math.hypot(at.x - other.x, at.y - other.y) / Math.max(1, Math.hypot(before.x - other.x, before.y - other.y));
        const centre = { x: (at.x + other.x) / 2, y: (at.y + other.y) / 2 };
        const held = this.toWorld((before.x + other.x) / 2, (before.y + other.y) / 2);
        const zoom = this.within({ ...this.at, zoom: this.at.zoom * factor }).zoom;
        const scale = zoom * this.perZoom;
        next = { x: held.x - (centre.x - this.middle.x) / scale, v: held.v - (centre.y - this.middle.y) / scale, zoom };
      } else {
        next.x -= (at.x - before.x) / this.scale;
        next.v -= (at.y - before.y) / this.scale;
        this.fling = { x: at.x - before.x, y: at.y - before.y };
        this.draggedAt = e.timeStamp;
      }
      this.placed = true;
      this.at = this.within(next);
      this.changed();
    });
    const up = (e: PointerEvent) => {
      if (!this.pointers.delete(e.pointerId)) return;
      if (this.dragged < 5 && e.type === "pointerup") {
        this.fling = { x: 0, y: 0 };
        this.events.onPick(this.find(spot(e), e.pointerType === "mouse" ? 0 : 14));
      }
      // Held still before letting go, it stays where it is.
      if (this.calm.matches || e.timeStamp - this.draggedAt > 80) this.fling = { x: 0, y: 0 };
    };
    on("pointerup", up);
    on("pointercancel", up);
    on("pointerleave", () => {
      if (!this.pointers.size) this.setHover(null, null);
      this.events.onPoint(null);
    });
    on("wheel", (e) => {
      e.preventDefault();
      const lines = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      // A mouse's notch is a fixed step; a trackpad sends many small ones.
      const notch = Math.abs(lines) >= 50;
      this.zoom(notch ? (lines < 0 ? 1.5 : 1 / 1.5) : Math.exp(-lines * 0.01), spot(e));
      if (notch) this.events.onZoom(lines < 0 ? 1 : -1);
    });
    on("contextmenu", (e) => {
      e.preventDefault();
      // The land stays under the menu.
      this.fling = { x: 0, y: 0 };
      this.goal = null;
      const { x, v } = this.toWorld(spot(e).x, spot(e).y);
      if (x >= 0 && v >= 0 && x < WORLD && v < WORLD) this.events.onMenu({ x: Math.round(x), v: Math.round(v) }, { left: e.clientX, top: e.clientY });
    });
    on("keydown", (e) => {
      const step = (e.shiftKey ? 260 : 90) / this.scale;
      const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!by) return;
      e.preventDefault();
      this.go({ x: this.pose.x + by[0] * step, v: this.pose.v + by[1] * step });
    });
  }
  private hover(at: { x: number; y: number }) {
    this.events.onPoint(this.toWorld(at.x, at.y));
    this.setHover(this.find(at, 0), at);
  }
  private setHover(spot: Spot | null, at: { x: number; y: number } | null) {
    if (spot === this.hovered) return;
    this.hovered = spot;
    this.dirty = true;
    this.events.onHover(spot, spot && at ? this.toScreen(spot.x, spot.v) : null);
  }
  private find(at: { x: number; y: number }, slack: number): Spot | null {
    let best: Spot | null = null, near = Infinity;
    for (const spot of visible(this.scene)) {
      const p = this.toScreen(spot.x, spot.v);
      const far = Math.hypot(p.x - at.x, p.y - at.y);
      const reach = Math.max(6, this.marks.sizeOf(spot.layer, this.at.zoom) * 0.42) + slack;
      if (far < reach && far <= near) [best, near] = [spot, far];
    }
    return best;
  }

  // ---- drawing

  private drawHeat(cells: ReadonlyMap<number, number>) {
    const near = new OffscreenCanvas(YIELD_GRID, YIELD_GRID), far = new OffscreenCanvas(YIELD_GRID * 2, YIELD_GRID * 2);
    const pen = near.getContext("2d")!;
    const image = pen.createImageData(YIELD_GRID, YIELD_GRID);
    for (const [cell, n] of cells) {
      const strength = 0.45 + 0.55 * n;
      image.data.set([255, 196 + 50 * strength, 70 + 90 * strength, 255 * strength], cell * 4);
    }
    pen.putImageData(image, 0, 0);
    // Single squares would vanish from afar: a dark rim, then a dot of light.
    const bold = far.getContext("2d")!;
    for (const [size, color] of [[9, "rgb(20 12 4 / 0.8)"], [6, "#ffd75e"]] as const) {
      bold.fillStyle = color;
      for (const cell of cells.keys()) bold.fillRect((cell % YIELD_GRID) * 2 + 1 - size / 2, Math.floor(cell / YIELD_GRID) * 2 + 1 - size / 2, size, size);
    }
    return { near, far };
  }

  private get moving() {
    return !!this.goal || (this.pointers.size > 0 && this.dragged >= 5) || Math.hypot(this.fling.x, this.fling.y) > 0.3;
  }
  private drawCrowd() {
    const { at, scale, middle, scene } = this;
    const step = stepOf(at.zoom);
    const place = () => {
      const { at: then, middle: centre } = this.crowd!;
      const grow = at.zoom / then.zoom;
      return { left: middle.x + (then.x - at.x) * scale - (centre.x + SPARE) * grow, top: middle.y + (then.v - at.v) * scale - (centre.y + SPARE) * grow, width: (this.width + 2 * SPARE) * grow, height: (this.height + 2 * SPARE) * grow, grow };
    };
    const fits = () => {
      if (this.crowd?.step !== step) return false;
      const { left, top, width, height, grow } = place();
      if (!this.moving) return grow === 1 && left === -SPARE && top === -SPARE;
      return grow > 0.6 && grow < 1.7 && left <= 0 && top <= 0 && left + width >= this.width && top + height >= this.height;
    };
    if (!fits()) {
      const image = new OffscreenCanvas(Math.round((this.width + 2 * SPARE) * this.dpr), Math.round((this.height + 2 * SPARE) * this.dpr));
      const pen = image.getContext("2d")!;
      pen.scale(this.dpr, this.dpr);
      const ready: Record<Look, Map<Layer, Shape>> = { plain: new Map(), muted: new Map() };
      for (const spot of visible(scene, null)) {
        if (!isCrowd(spot.layer) || !this.marks.isDot(spot.layer, this.at.zoom)) continue;
        const x = SPARE + middle.x + (spot.x - at.x) * scale, y = SPARE + middle.y + (spot.v - at.v) * scale;
        if (x < -20 || y < -20 || x > this.width + 2 * SPARE + 20 || y > this.height + 2 * SPARE + 20) continue;
        const look = lookOf(scene, scene.status?.(spot));
        let shape = ready[look].get(spot.layer);
        if (!shape) ready[look].set(spot.layer, (shape = this.marks.shape(spot.layer, look, this.at.zoom)));
        pen.drawImage(shape.image, x - shape.size / 2, y - shape.size / 2, shape.size, shape.size);
      }
      this.crowd = { image, at: { ...at }, middle, step };
    }
    const { left, top, width, height } = place();
    this.pen.drawImage(this.crowd!.image, left, top, width, height);
    this.rough = width !== this.width + 2 * SPARE || left !== -SPARE || top !== -SPARE;
  }

  private drawMarkers() {
    const { pen, scene } = this;
    pen.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    pen.clearRect(0, 0, this.width, this.height);
    if (!this.marks.sheet) return;
    const { zoom } = this.at;
    const on = (x: number, y: number, room: number) => x > -room && y > -room && x < this.width + room && y < this.height + room;

    if (this.heat) {
      const corner = this.toScreen(0, 0);
      const near = Math.min(1, Math.max(0, zoom - 1.5));
      for (const [image, alpha] of [[this.heat.far, 1 - near], [this.heat.near, 0.85 * near]] as const) {
        if (!alpha) continue;
        pen.globalAlpha = alpha;
        pen.drawImage(image, corner.x, corner.y, WORLD * this.scale, WORLD * this.scale);
      }
      pen.globalAlpha = 1;
    }

    this.drawCrowd();
    const areas: Spot[] = [];
    const { middle, scale, at } = this;
    const ready: Record<Look, Map<Layer, Shape>> = { plain: new Map(), muted: new Map() };
    for (const spot of visible(this.scene)) {
      if (isCrowd(spot.layer) && spot !== this.hovered && spot !== scene.selected && this.marks.isDot(spot.layer, this.at.zoom)) continue;
      const p = { x: middle.x + (spot.x - at.x) * scale, y: middle.y + (spot.v - at.v) * scale };
      if (!on(p.x, p.y, 200)) continue;
      if (spot.layer.icon === undefined) {
        areas.push(spot);
        continue;
      }
      const status: Status | undefined = scene.status?.(spot);
      const look = lookOf(scene, status);
      let shape = ready[look].get(spot.layer);
      if (!shape) ready[look].set(spot.layer, (shape = this.marks.shape(spot.layer, look, this.at.zoom)));
      const size = shape.size * (spot === this.hovered || spot === scene.selected ? 1.15 : 1);
      pen.drawImage(shape.image, p.x - size / 2, p.y - size / 2, size, size);
      // The game ticks only what has an end; reaching a shrine is enough to light it.
      if (status === "done" && spot.done.length && !(spot.layer.disc && this.marks.isDot(spot.layer, this.at.zoom))) {
        const [tick, off] = (this.marks.isDot(spot.layer, this.at.zoom) ? [0.95, 0.12] : [0.4, 0.24]).map((share) => share * this.marks.sizeOf(spot.layer, this.at.zoom));
        this.marks.stamp(pen, this.marks.cell("mapmarker_completed"), p.x + off, p.y + off, tick);
      }
      if (spot === scene.selected) this.marks.stamp(pen, this.marks.cell(spot.layer.disc ? "custommarker_selector" : "mapmarker_selector"), p.x, p.y, this.marks.sizeOf(spot.layer, this.at.zoom) * 1.55 + 6);
    }
    pen.globalAlpha = 1;

    const far = 1 - Math.min(1, Math.max(0, (zoom - 1) / 0.5));
    if (far > 0) for (const region of scene.regions) {
      const p = this.toScreen(region.x, region.v);
      this.marks.label(region.name, p.x, p.y, (region.id ? 40 : 28) * this.unit * Math.min(1, (WORLD * this.scale) / 800), 0.92 * far);
    }

    const near = Math.min(1, Math.max(0, (zoom - 1.3) / 0.5));
    for (const spot of areas) {
      const p = this.toScreen(spot.x, spot.v);
      if (spot === scene.selected || near > 0) this.marks.label(spot.name, p.x, p.y, 30 * this.unit, spot === scene.selected ? 1 : 0.9 * near);
    }
    if (scene.waypoint) {
      const p = this.toScreen(scene.waypoint.x, scene.waypoint.v);
      this.marks.stamp(pen, this.marks.cell("mapmarker_waypoint"), p.x, p.y, MARKER * this.unit);
    }
  }

  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick);
    const gap = Math.min(64, now - this.last);
    this.last = now;
    if (this.paused) return;
    if (this.goal) {
      const k = 1 - Math.exp(-gap / 85);
      const { at, goal } = this;
      const zoom = at.zoom * (goal.zoom / at.zoom) ** k;
      // Zooming about a point keeps it still only if the middle moves with the scale.
      const share = Math.abs(goal.zoom - at.zoom) > 1e-4 * at.zoom ? (1 / at.zoom - 1 / zoom) / (1 / at.zoom - 1 / goal.zoom) : k;
      this.at = { x: at.x + (goal.x - at.x) * share, v: at.v + (goal.v - at.v) * share, zoom };
      const left = Math.hypot(goal.x - this.at.x, goal.v - this.at.v) * this.scale;
      if (left < 0.3 && Math.abs(goal.zoom / zoom - 1) < 0.002) [this.at, this.goal] = [goal, null];
      this.changed();
    } else if (!this.pointers.size && Math.hypot(this.fling.x, this.fling.y) > 0.3) {
      this.at = this.within({ ...this.at, x: this.at.x - this.fling.x / this.scale, v: this.at.v - this.fling.y / this.scale });
      const slow = Math.exp(-gap / 130);
      this.fling = { x: this.fling.x * slow, y: this.fling.y * slow };
      this.changed();
    }
    // The shroud breathes slowly; thirty frames a second are plenty for that.
    if (this.moved || (!this.calm.matches && now - this.lastGround > 33)) {
      this.lastGround = now;
      const { middle } = this;
      this.ground.draw({
        x: this.at.x + (this.width / 2 - middle.x) / this.scale,
        v: this.at.v + (this.height / 2 - middle.y) / this.scale,
        scale: this.scale * this.dpr,
        zoom: this.at.zoom,
        unit: (innerHeight / 1440) * this.dpr,
        flame: this.scene.flame,
        cover: this.scene.fog ? this.scene.cover : 0,
        time: this.calm.matches ? 0 : now,
      });
    }
    if (this.dirty || (this.rough && !this.moving)) this.drawMarkers();
    if (this.moved) this.events.onMove();
    this.dirty = this.moved = false;
  };
  setArt(art: readonly string[]) {
    this.crowd = null;
    this.marks.setArt(art);
  }
  get drawn() {
    return this.ground.ready && !!this.marks.sheet;
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.stop.abort();
    this.ground.dispose();
  }
}
