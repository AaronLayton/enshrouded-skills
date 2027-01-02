// The landscape on screen: circling over it, or walking on it, with the same
// markers the flat map has. It answers to the page just as the flat map does.
import { WORLD, isCrowd, picture, type Land, type Spot } from "./data";
import { PER_ZOOM } from "./ground";
import { MARKER, Marks } from "./marks";
import { Relief, axes, type Eye } from "./relief";
import { lookOf, visible, type MapEvents, type Pose, type Scene } from "./stage";

const LENS = Math.tan((55 / 2) * (Math.PI / 180));
const NEAREST = 14;
const STEEPEST = -1.5, FLATTEST = -0.1;
const EYES = 1.8;
const PACE = 7, RUN = 24, JUMP = 7.5, FALL = 20;
/** Chests and such further off than this would bury the hills. */
const CROWD_FROM = 1500;
const LONG_AGO = -1e9;
const KEYS: Record<string, [ahead: number, aside: number, turn: number]> = {
  KeyW: [1, 0, 0], ArrowUp: [1, 0, 0], KeyS: [-1, 0, 0], ArrowDown: [-1, 0, 0],
  KeyA: [0, -1, 0], ArrowLeft: [0, -1, 0], KeyD: [0, 1, 0], ArrowRight: [0, 1, 0], KeyQ: [0, 0, -1], KeyE: [0, 0, 1],
};
const clamp = (n: number, least: number, most: number) => Math.min(most, Math.max(least, n));
type Goal = { x: number; v: number; far: number; yaw: number; pitch: number };

export class ReliefStage {
  private relief: Relief;
  private marks: Marks;
  private pen: CanvasRenderingContext2D;
  private scene: Scene;
  private land: Land | null = null;
  /** What is looked at, from how far, and from which side. */
  private at: Goal = { x: WORLD / 2, v: WORLD / 2, far: 9000, yaw: 0, pitch: -0.95 };
  private goal: Goal | null = null;
  /** The height of what is looked at, which follows the ground gently. */
  private ground = 0;
  private foot: { y: number; speed: number } | null = null;
  /** Somebody chose where to look. */
  placed = false;
  private seen: { spot: Spot; x: number; y: number; zoom: number }[] = [];
  private tops = new WeakMap<Spot, number>();
  private hovered: Spot | null = null;
  private keys = new Set<string>();
  private marching = false;
  private fast = false;
  private pointers = new Map<number, { x: number; y: number }>();
  private turning = false;
  private dragged = 0;
  private stop = new AbortController();
  private raf = 0;
  private last = 0;
  private lastDraw = LONG_AGO;
  private moved = true;
  private width = 1;
  private height = 1;
  private dpr = 1;
  /** Fewer pixels where the machine cannot keep up. */
  private share = 1;
  private slow = 0;
  private small = matchMedia("(pointer: coarse)").matches;
  private calm = matchMedia("(prefers-reduced-motion: reduce)");
  paused = false;

  constructor(private back: HTMLCanvasElement, private front: HTMLCanvasElement, scene: Scene, private events: MapEvents & { onWalk: (walking: boolean) => void }) {
    this.scene = scene;
    this.relief = new Relief(back, this.small, () => (this.moved = true));
    this.pen = front.getContext("2d")!;
    this.marks = new Marks(front, this.pen);
    this.marks.only = scene.only;
    if (scene.fog) this.relief.setFog(scene.fog);
    if (scene.yields) this.relief.setHeat(scene.yields);
    this.listen();
    this.raf = requestAnimationFrame(this.tick);
  }

  load = async (land: Land) => {
    this.land = land;
    const [sheet] = await Promise.all([picture("icons.webp"), this.relief.load(land)]);
    this.marks.sheet = sheet;
    this.ground = this.relief.heightAt(this.at.x, this.at.v);
    this.moved = true;
  };
  setArt(art: readonly string[]) {
    this.marks.setArt(art);
    this.moved = true;
  }
  get drawn() {
    return this.relief.ready && !!this.marks.sheet;
  }

  // ---- size and place

  private get perZoom() {
    return PER_ZOOM * (innerHeight / 1440);
  }
  /** The flat map's zoom at which things are as large as from this far off, and back. */
  private zoomOf = (far: number) => this.height / 2 / (LENS * Math.max(1, far)) / this.perZoom;
  private farOf = (zoom: number) => this.height / 2 / (LENS * zoom * this.perZoom);
  private get middle() {
    const { top, right, bottom } = this.scene.inset;
    return { x: (this.width - right) / 2, y: (this.height - bottom + (bottom ? top : 0)) / 2 };
  }
  private get farthest() {
    const { right, bottom, top } = this.scene.inset;
    return (WORLD * 0.56 * this.height) / (LENS * Math.min(this.width - right, (this.height - bottom - top) * 1.15));
  }
  private get whole(): Goal {
    return { x: WORLD / 2, v: WORLD / 2 + 300, far: this.farthest * 0.94, yaw: 0, pitch: -0.95 };
  }
  private within = ({ x, v, far, yaw, pitch }: Goal): Goal => ({
    x: clamp(x, 1, WORLD - 1), v: clamp(v, 1, WORLD - 1), far: clamp(far, NEAREST, this.farthest), yaw, pitch: clamp(pitch, STEEPEST, FLATTEST),
  });
  resize() {
    const box = this.front.getBoundingClientRect();
    this.width = Math.max(1, box.width);
    this.height = Math.max(1, box.height);
    this.dpr = this.marks.dpr = Math.min(2, devicePixelRatio || 1);
    this.front.width = Math.round(this.width * this.dpr);
    this.front.height = Math.round(this.height * this.dpr);
    this.sizeBack();
    this.marks.clear();
    if (!this.placed) this.at = this.whole;
    this.moved = true;
  }
  private sizeBack() {
    const dpr = Math.min(1.5, this.dpr) * this.share;
    this.back.width = Math.round(this.width * dpr);
    this.back.height = Math.round(this.height * dpr);
    this.moved = true;
  }

  /** The time of day, from 0 to 24. */
  setHour = (hour: number) => this.relief.setHour(hour);

  get walking() {
    return !!this.foot;
  }
  get pose(): Pose {
    const { x, v, far } = this.goal ?? this.at;
    return { x, v, zoom: this.zoomOf(far) };
  }
  private get eye(): Eye {
    const { at, foot, middle } = this;
    const shift = { x: (middle.x / this.width) * 2 - 1, y: 1 - (middle.y / this.height) * 2 };
    const rest = { lens: LENS, shift, flame: this.scene.flame, cover: this.scene.fog ? this.scene.cover : 0, time: this.calm.matches ? 0 : performance.now() % 3.6e6 };
    if (foot) return { x: at.x, y: foot.y + EYES, v: at.v, yaw: at.yaw, pitch: at.pitch, reach: 60, ...rest };
    const { ahead } = axes(at);
    const x = at.x - ahead[0] * at.far, v = at.v - ahead[2] * at.far;
    return { x, y: Math.max(this.ground - ahead[1] * at.far, this.relief.heightAt(x, v) + 4), v, yaw: at.yaw, pitch: at.pitch, reach: at.far, ...rest };
  }

  /** Where a spot is drawn: on the ground if it is under it. */
  private topOf(spot: Spot): number {
    let top = this.tops.get(spot);
    if (top === undefined) this.tops.set(spot, (top = Math.max(spot.y, this.land?.smoothAt(spot.x, spot.v) ?? 0) + 2));
    return top;
  }
  private project(eye: Eye, { right, up, ahead }: ReturnType<typeof axes>, x: number, y: number, v: number) {
    const dx = x - eye.x, dy = y - eye.y, dv = v - eye.v;
    const z = dx * ahead[0] + dy * ahead[1] + dv * ahead[2];
    if (z < 0.5) return null;
    const { middle } = this, k = this.height / 2 / (LENS * z);
    return { x: middle.x + (dx * right[0] + dy * right[1] + dv * right[2]) * k, y: middle.y - (dx * up[0] + dy * up[1] + dv * up[2]) * k, z };
  }
  toScreen = (x: number, v: number, spot?: Spot) => {
    const { eye } = this;
    return this.project(eye, axes(eye), x, spot ? this.topOf(spot) : this.relief.heightAt(x, v), v) ?? { x: -9999, y: -9999 };
  };
  /** The ground under a point of the screen. */
  private toWorld(x: number, y: number): { x: number; v: number; far: number } | null {
    const { eye, middle } = this, { right, up, ahead } = axes(eye), k = (LENS * 2) / this.height;
    const ray = ahead.map((n, i) => n + right[i] * (x - middle.x) * k - up[i] * (y - middle.y) * k);
    const size = Math.hypot(...ray), [rx, ry, rv] = ray.map((n) => n / size);
    let from = 0, to = 0;
    const over = (t: number) => eye.y + ry * t - this.relief.heightAt(eye.x + rx * t, eye.v + rv * t);
    for (let i = 0; i < 400 && to < 40000; i++) {
      const gap = over(to);
      if (gap <= 0) {
        for (let k = 0; k < 14; k++) {
          const half = (from + to) / 2;
          if (over(half) > 0) from = half;
          else to = half;
        }
        const at = { x: eye.x + rx * to, v: eye.v + rv * to, far: to };
        return at.x >= 0 && at.v >= 0 && at.x < WORLD && at.v < WORLD ? at : null;
      }
      from = to;
      to += Math.max(1, gap * 0.45, to * 0.004);
    }
    return null;
  }

  set(scene: Scene) {
    const before = this.scene;
    this.scene = scene;
    this.marks.only = scene.only;
    if (before.fog !== scene.fog) this.relief.setFog(scene.fog);
    if (before.yields !== scene.yields) this.relief.setHeat(scene.yields);
    if (before.inset !== scene.inset && !this.placed) this.at = this.whole;
    this.moved = true;
  }
  private head(goal: Goal, now = false) {
    this.placed = true;
    goal = this.within(goal);
    // The short way round.
    const turn = goal.yaw - this.at.yaw;
    goal.yaw = this.at.yaw + Math.atan2(Math.sin(turn), Math.cos(turn));
    if (now || this.calm.matches) [this.at, this.goal, this.ground] = [goal, null, this.relief.heightAt(goal.x, goal.v)];
    else this.goal = goal;
    this.moved = true;
  }
  go({ x, v, zoom }: Partial<Pose>, now = false) {
    this.walk(false);
    const from = this.goal ?? this.at;
    this.head({ ...from, x: x ?? from.x, v: v ?? from.v, far: zoom ? this.farOf(zoom) : from.far }, now);
  }
  overview = () => {
    this.walk(false);
    this.head(this.whole);
  };
  zoom(factor: number, about?: { x: number; y: number }) {
    if (this.foot) return;
    const from = this.goal ?? this.at;
    const { far } = this.within({ ...from, far: from.far / factor });
    const held = about && this.toWorld(about.x, about.y), k = 1 - far / from.far;
    this.head({ ...from, far, x: held ? from.x + (held.x - from.x) * k : from.x, v: held ? from.v + (held.v - from.v) * k : from.v });
  }

  /** Down to the ground at what is looked at, or back up from it. */
  walk(on: boolean) {
    if (on === this.walking || (on && !this.relief.ready)) return;
    this.placed = true;
    const { at } = this;
    if (on) {
      const { x, v } = this.goal ?? at;
      this.at = { ...at, x, v, pitch: -0.05 };
      this.goal = null;
      this.foot = { y: this.relief.heightAt(x, v), speed: 0 };
    } else {
      this.foot = null;
      this.marching = false;
      this.ground = this.relief.heightAt(at.x, at.v);
      this.at = { ...at, far: 90, pitch: -0.45 };
    }
    this.keys.clear();
    this.events.onWalk(on);
    this.moved = true;
  }
  /** For a thumb on a button. */
  march(on: boolean) {
    this.marching = on;
  }

  // ---- input

  private listen() {
    const { signal } = this.stop;
    const on = <K extends keyof HTMLElementEventMap>(name: K, act: (e: HTMLElementEventMap[K]) => void) => this.front.addEventListener(name, act, { signal, passive: false });
    const spot = (e: MouseEvent) => {
      const box = this.front.getBoundingClientRect();
      return { x: e.clientX - box.left, y: e.clientY - box.top };
    };
    on("pointerdown", (e) => {
      if (e.button > 2) return;
      if (e.button === 1) e.preventDefault();
      this.front.setPointerCapture(e.pointerId);
      if (!this.pointers.size) {
        this.dragged = 0;
        this.turning = e.button > 0 || e.shiftKey;
      }
      this.pointers.set(e.pointerId, spot(e));
      this.goal = null;
    });
    on("pointermove", (e) => {
      const at = spot(e), before = this.pointers.get(e.pointerId);
      if (!before) {
        if (e.pointerType === "mouse") this.hover(at);
        return;
      }
      const others = [...this.pointers].filter(([id]) => id !== e.pointerId).map(([, p]) => p);
      this.pointers.set(e.pointerId, at);
      const dx = at.x - before.x, dy = at.y - before.y;
      this.dragged += Math.hypot(dx, dy);
      if (this.dragged < 5) return;
      if (this.hovered) this.setHover(null, null);
      const next = { ...this.at };
      if (this.foot) {
        next.yaw -= dx * 0.0032;
        next.pitch = clamp(next.pitch + dy * 0.0032, -1.45, 1.45);
        this.at = next;
      } else {
        const pan = (x: number, y: number) => {
          const metres = (2 * LENS * next.far) / this.height, deep = (y * metres) / Math.max(0.35, -Math.sin(next.pitch));
          next.x += -x * metres * Math.cos(next.yaw) + deep * Math.sin(next.yaw);
          next.v += -x * metres * Math.sin(next.yaw) - deep * Math.cos(next.yaw);
        };
        if (others.length) {
          // Two fingers: apart is closer, round turns, and together up and down tilts.
          const [other] = others;
          const was = Math.atan2(before.y - other.y, before.x - other.x), is = Math.atan2(at.y - other.y, at.x - other.x);
          next.far *= Math.max(1, Math.hypot(before.x - other.x, before.y - other.y)) / Math.max(1, Math.hypot(at.x - other.x, at.y - other.y));
          next.yaw -= Math.atan2(Math.sin(is - was), Math.cos(is - was));
          next.pitch -= dy * 0.0022;
        } else if (this.turning) {
          next.yaw += dx * 0.005;
          next.pitch -= dy * 0.004;
        } else pan(dx, dy);
        this.at = this.within(next);
      }
      this.placed = true;
      this.moved = true;
    });
    const up = (e: PointerEvent) => {
      if (!this.pointers.delete(e.pointerId) || this.dragged >= 5 || e.type !== "pointerup") return;
      const p = spot(e);
      if (e.button === 2) {
        const at = this.toWorld(p.x, p.y);
        if (at) this.events.onWaypoint({ x: Math.round(at.x), v: Math.round(at.v) });
      } else if (!e.button) this.events.onPick(this.find(p, e.pointerType === "mouse" ? 0 : 14));
    };
    on("pointerup", up);
    on("pointercancel", up);
    on("pointerleave", () => {
      if (!this.pointers.size) this.setHover(null, null);
      this.events.onPoint(null);
    });
    on("wheel", (e) => {
      e.preventDefault();
      if (this.foot) return;
      const lines = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY, notch = Math.abs(lines) >= 50;
      this.zoom(notch ? (lines < 0 ? 1.4 : 1 / 1.4) : Math.exp(-lines * 0.01), spot(e));
      if (notch) this.events.onZoom(lines < 0 ? 1 : -1);
    });
    on("contextmenu", (e) => e.preventDefault());
    on("keydown", (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      this.fast = e.shiftKey;
      const jump = e.code === "Space" && !!this.foot;
      if (!KEYS[e.code] && !jump) return;
      e.preventDefault();
      e.stopPropagation();
      if (jump) {
        if (!this.foot!.speed && !e.repeat) this.foot!.speed = JUMP;
      } else this.keys.add(e.code);
    });
    const let_go = (e: KeyboardEvent) => {
      this.fast = e.shiftKey;
      this.keys.delete(e.code);
    };
    addEventListener("keyup", let_go, { signal });
    on("blur", () => this.keys.clear());
  }
  private hover(at: { x: number; y: number }) {
    this.events.onPoint(this.toWorld(at.x, at.y));
    this.setHover(this.find(at, 0), at);
  }
  private setHover(spot: Spot | null, at: { x: number; y: number } | null) {
    if (spot === this.hovered) return;
    this.hovered = spot;
    this.moved = true;
    this.events.onHover(spot, spot && at);
  }
  private find(at: { x: number; y: number }, slack: number): Spot | null {
    let best: Spot | null = null, near = Infinity;
    for (const { spot, x, y, zoom } of this.seen) {
      const far = Math.hypot(x - at.x, y - at.y);
      if (far < Math.max(6, this.marks.sizeOf(spot.layer, zoom) * 0.42) + slack && far <= near) [best, near] = [spot, far];
    }
    return best;
  }

  // ---- drawing

  private behindHill(eye: Eye, x: number, y: number, v: number) {
    const { land } = this;
    for (let i = 1; i < 30; i++) {
      // Closer together towards the place, where its own hill is.
      const t = 1 - (1 - i / 30) ** 1.6;
      if (land!.heightAt(eye.x + (x - eye.x) * t, eye.v + (v - eye.v) * t) > eye.y + (y - eye.y) * t + 5) return true;
    }
    return false;
  }
  private drawMarkers(eye: Eye) {
    const { pen, scene, marks } = this;
    pen.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    pen.clearRect(0, 0, this.width, this.height);
    this.seen = [];
    if (!marks.sheet || !this.land) return;
    const view = axes(eye);
    const found: { spot: Spot; x: number; y: number; z: number; zoom: number }[] = [];
    for (const spot of visible(scene)) {
      const mine = spot === scene.selected || spot === this.hovered;
      if (!mine && !scene.only && isCrowd(spot.layer) && Math.hypot(spot.x - eye.x, spot.v - eye.v) > CROWD_FROM) continue;
      const top = this.topOf(spot), p = this.project(eye, view, spot.x, top, spot.v);
      if (!p || p.x < -60 || p.y < -60 || p.x > this.width + 60 || p.y > this.height + 60) continue;
      if (!mine && this.behindHill(eye, spot.x, top, spot.v)) continue;
      // In steps, so that a few pictures of each kind are enough.
      found.push({ spot, ...p, zoom: 2 ** (Math.round(Math.log2(clamp(this.zoomOf(p.z), 0.3, 24)) * 3) / 3) });
    }
    found.sort((a, b) => b.z - a.z);
    const areas: typeof found = [];
    for (const one of found) {
      const { spot, x, y, zoom } = one;
      if (spot.layer.icon === undefined) {
        areas.push(one);
        continue;
      }
      const status = scene.status?.(spot), mine = spot === scene.selected || spot === this.hovered;
      const shape = marks.shape(spot.layer, lookOf(scene, status), zoom), size = shape.size * (mine ? 1.15 : 1);
      pen.drawImage(shape.image, x - size / 2, y - size / 2, size, size);
      const dot = marks.isDot(spot.layer, zoom);
      if (status === "done" && spot.done.length && !(spot.layer.disc && dot)) {
        const [tick, off] = (dot ? [0.95, 0.12] : [0.4, 0.24]).map((share) => share * marks.sizeOf(spot.layer, zoom));
        marks.stamp(pen, marks.cell("mapmarker_completed"), x + off, y + off, tick);
      }
      if (spot === scene.selected) marks.stamp(pen, marks.cell(spot.layer.disc ? "custommarker_selector" : "mapmarker_selector"), x, y, marks.sizeOf(spot.layer, zoom) * 1.55 + 6);
      this.seen.push({ spot, x, y, zoom });
    }
    const zoom = this.foot ? 24 : this.zoomOf(this.at.far);
    const far = 1 - clamp((zoom - 1) / 0.5, 0, 1);
    if (far > 0) for (const region of scene.regions) {
      const p = this.project(eye, view, region.x, this.land.smoothAt(region.x, region.v), region.v);
      if (p) marks.label(region.name, p.x, p.y, (region.id ? 40 : 28) * marks.unit, 0.92 * far);
    }
    for (const { spot, x, y, zoom } of areas) {
      const near = clamp((zoom - 1.3) / 0.5, 0, 1);
      if (spot === scene.selected || near > 0) marks.label(spot.name, x, y, 30 * marks.unit, spot === scene.selected ? 1 : 0.9 * near);
    }
    if (scene.waypoint) {
      const { x, v } = scene.waypoint, p = this.project(eye, view, x, this.relief.heightAt(x, v) + 2, v);
      if (p) marks.stamp(pen, marks.cell("mapmarker_waypoint"), p.x, p.y, MARKER * marks.unit);
    }
  }

  private step(gap: number) {
    const seconds = gap / 1000, { at, foot } = this;
    let ahead = this.marching ? 1 : 0, aside = 0, turn = 0;
    for (const key of this.keys) {
      const [a, b, c] = KEYS[key];
      ahead += a;
      aside += b;
      turn += c;
    }
    if (ahead || aside || turn) {
      if (!foot) this.goal = null;
      const speed = (foot ? (this.fast || this.marching ? RUN : PACE) : at.far * (this.fast ? 1.8 : 0.7)) * seconds / Math.max(1, Math.hypot(ahead, aside));
      const s = Math.sin(at.yaw), c = Math.cos(at.yaw);
      const next = { ...at, x: at.x + (s * ahead + c * aside) * speed, v: at.v + (s * aside - c * ahead) * speed, yaw: at.yaw + turn * seconds * 1.4 };
      this.at = foot ? { ...next, x: clamp(next.x, 1, WORLD - 1), v: clamp(next.v, 1, WORLD - 1) } : this.within(next);
      this.placed = this.moved = true;
    } else if (this.goal) {
      const k = 1 - Math.exp(-gap / 160), { goal } = this;
      const mix = (a: number, b: number) => a + (b - a) * k;
      const far = at.far * (goal.far / at.far) ** k;
      this.at = { x: mix(at.x, goal.x), v: mix(at.v, goal.v), far, yaw: mix(at.yaw, goal.yaw), pitch: mix(at.pitch, goal.pitch) };
      if (Math.hypot(goal.x - this.at.x, goal.v - this.at.v) < goal.far * 0.0005 && Math.abs(goal.far / far - 1) < 0.002 && Math.abs(goal.yaw - this.at.yaw) + Math.abs(goal.pitch - this.at.pitch) < 0.002) [this.at, this.goal] = [goal, null];
      this.moved = true;
    }
    const floor = this.relief.heightAt(this.at.x, this.at.v);
    if (foot) {
      const before = foot.y;
      foot.speed -= FALL * seconds;
      foot.y += foot.speed * seconds;
      // Small steps down are walked, not fallen.
      if (foot.y <= floor || (foot.speed <= 0 && foot.y - floor < 0.6)) {
        foot.speed = 0;
        foot.y = Math.abs(floor - before) < 0.02 ? floor : before + (floor - before) * Math.min(1, seconds * 18);
        if (floor - foot.y > 1.5) foot.y = floor - 1.5;
      }
      if (Math.abs(foot.y - before) > 1e-4) this.moved = true;
    } else if (Math.abs(floor - this.ground) > 0.05) {
      this.ground += (floor - this.ground) * (1 - Math.exp(-gap / 140));
      this.moved = true;
    }
  }

  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick);
    const raw = now - this.last, gap = Math.min(64, raw);
    this.last = now;
    if (this.paused || !this.relief.ready) return;
    this.step(gap);
    if (!this.moved && (this.calm.matches || now - this.lastDraw < 33)) return;
    // Long gaps are a tab that was away, not a slow machine.
    if (this.moved && raw < 250) this.slow = raw > 30 ? this.slow + 1 : Math.max(0, this.slow - 0.5);
    if (this.slow > 24 && this.share > 0.5) {
      this.share *= 0.8;
      this.slow = 0;
      this.sizeBack();
    }
    this.lastDraw = now;
    const { eye } = this;
    this.relief.draw(eye);
    if (this.moved) {
      this.drawMarkers(eye);
      this.events.onMove();
    }
    this.moved = false;
  };

  dispose() {
    cancelAnimationFrame(this.raf);
    this.stop.abort();
    this.relief.dispose();
  }
}
