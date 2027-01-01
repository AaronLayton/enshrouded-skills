// Draws the skill tree. One global pulse drives every link and glow in step,
// as in the game; everything else here is easing between node states.
import atlas from "./atlas.json";
import { Camera } from "./Camera";
import {
  APP_TO_UI,
  BACKGROUND,
  CENTER_RING_RADIUS,
  CLASS_HINTS,
  GLOW,
  LINKS,
  NODES,
  PULSE_PERIOD,
  REFERENCE_HEIGHT,
  SKILL_ICON_REFERENCE_HEIGHT,
  SKILL_ICON_SCALE,
  type LinkState,
  type NodeState,
} from "./config";
import { Sprites, type Rect, type Texture } from "./gl";
import { BADGE, TextSprites } from "./TextSprites";
import { links, nodes, roots, type SceneNode } from "./scene";

type Sprite = Rect & { w: number; h: number };
const sprites = Object.fromEntries(
  Object.entries(atlas.rects as unknown as Record<string, [number, number, number, number]>).map(([name, [x, y, w, h]]) => [
    name,
    { u0: x / atlas.width, v0: y / atlas.height, u1: (x + w) / atlas.width, v1: (y + h) / atlas.height, w, h },
  ]),
) as Record<string, Sprite>;
// Strands stretch end to end, so they sample half a texel inside the texture.
const strandUv = (name: string): Rect => {
  const s = sprites[name];
  const e = 0.5 / atlas.width;
  return { u0: s.u0 + e, v0: s.v0, u1: s.u1 - e, v1: s.v1 };
};

type NodeAnim = { reach: number; on: number; focus: number; flash: number };
type LinkAnim = { active: number; candidate: number };

const approach = (value: number, target: number, dt: number, seconds: number) => {
  const step = dt / seconds;
  return value < target ? Math.min(target, value + step) : Math.max(target, value - step);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

const HINT_DELAY = 0.95;
const HINT_STAGGER = 0.1;
const HINT_SECONDS = 0.28;
const MAX_LEVELS = [...new Set(nodes.map((n) => n.maxLevel))].filter((n) => n > 1);

export type TreeView = {
  levels: Readonly<Record<string, number>>;
  /** Levels that worn gear adds to a skill. */
  bonus: Readonly<Record<string, number>>;
  selectable: ReadonlySet<string>;
  hovered: string | null;
  /** Search hits; everything else dims while this is set. */
  matches: ReadonlySet<string> | null;
  labels: Record<string, string>;
};

export class TreeRenderer {
  readonly camera = new Camera();
  view: TreeView = { levels: {}, bonus: {}, selectable: new Set(), hovered: null, matches: null, labels: {} };
  /** Lowest CSS pixel the small-screen readouts reach. */
  hintTop = 190;
  /** 1440p pixels to device pixels for text and labels. */
  textUnit = 1;
  onFrame?: () => void;
  /** Overrides the clock, for still captures. */
  fixedTime: number | null = null;
  reducedMotion = false;

  private canvas: HTMLCanvasElement;
  private batch: Sprites | null = null;
  private art: { atlas: Texture; bg: Texture; ring: Texture } | null = null;
  private images: [ImageBitmap, ImageBitmap, ImageBitmap] | null = null;
  private text = new TextSprites();
  private nodeAnim = new Map<string, NodeAnim>(nodes.map((n) => [n.id, { reach: 0, on: 0, focus: 0, flash: 0 }]));
  private linkAnim: LinkAnim[] = links.map(() => ({ active: 0, candidate: 0 }));
  private raf = 0;
  private last = 0;
  private time = 0;
  private opened = 0;
  private snap = true;
  private dpr = 1;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    canvas.addEventListener("webglcontextlost", this.onLost);
    canvas.addEventListener("webglcontextrestored", this.onRestored);
  }

  async load() {
    const load = async (name: string, retries = 3): Promise<ImageBitmap> => {
      try {
        const response = await fetch(`/game/${name}`);
        if (!response.ok) throw new Error(`Could not load ${name}: ${response.status}`);
        return await createImageBitmap(await response.blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
      } catch (error) {
        if (!retries) throw error;
        await new Promise((resolve) => setTimeout(resolve, 300 * (4 - retries)));
        return load(name, retries - 1);
      }
    };
    // Canvas text needs its font before the first draw.
    const fonts = Promise.all([document.fonts.load("700 29px Embervale"), document.fonts.load("400 20px 'Embervale Figures'", "0123/+")]).catch(() => {});
    this.images = await Promise.all([load("atlas.webp"), load("bg.webp"), load("ring.webp")]);
    // A slow font must not hold up the tree: its text is redrawn on arrival.
    await Promise.race([fonts, new Promise((resolve) => setTimeout(resolve, 1500))]);
    void fonts.then(() => this.text.refresh());
    if (!this.disposed) this.setup();
  }

  private setup() {
    const gl = this.canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("WebGL 2 is not available");
    if (!this.images) return;
    this.batch = new Sprites(gl);
    const [a, b, r] = this.images;
    this.art = { atlas: this.batch.createTexture(a), bg: this.batch.createTexture(b), ring: this.batch.createTexture(r) };
    this.text = new TextSprites();
  }

  private onLost = (event: Event) => {
    event.preventDefault();
    this.batch = null;
  };
  private onRestored = () => this.setup();

  start() {
    this.last = performance.now();
    this.reopen();
    const loop = (now: number) => {
      if (this.disposed) return;
      this.raf = requestAnimationFrame(loop);
      this.frame(Math.min(0.1, (now - this.last) / 1000));
      this.last = now;
    };
    this.raf = requestAnimationFrame(loop);
  }

  /** Plays the opening again: the view settles and the class names fade in. */
  reopen() {
    this.camera.open();
    this.opened = this.time;
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.canvas.removeEventListener("webglcontextlost", this.onLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onRestored);
  }

  resize(width: number, height: number, dpr: number) {
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
    this.camera.resize(width, height);
  }

  /** The bright burst of a newly bought level. */
  burst(id: string) {
    const anim = this.nodeAnim.get(id);
    if (anim) anim.flash = 1;
  }

  /** Skips the fades, for a build that arrives all at once. */
  snapStates() {
    this.snap = true;
  }

  /** The node under a screen point, with a little slack around small ones. */
  pick(sx: number, sy: number, slack = 5): SceneNode | null {
    const { x, y } = this.camera.toWorld(sx, sy);
    let best: SceneNode | null = null;
    let bestDistance = Infinity;
    for (const node of nodes) {
      const d = Math.hypot(node.x - x, node.y - y) - node.radius - slack / this.camera.scale;
      if (d <= 0 && d < bestDistance) {
        best = node;
        bestDistance = d;
      }
    }
    return best;
  }

  private linkState(link: (typeof links)[number]): LinkState {
    const a = (this.view.levels[link.a] ?? 0) > 0;
    // The centre ring always counts as unlocked.
    const b = link.b === null || (this.view.levels[link.b] ?? 0) > 0;
    return a && b ? "active" : a || b ? "toCandidate" : "inactive";
  }

  private advance(dt: number) {
    const { levels, selectable, hovered } = this.view;
    const snap = this.snap;
    for (const node of nodes) {
      const anim = this.nodeAnim.get(node.id)!;
      const on = (levels[node.id] ?? 0) > 0 ? 1 : 0;
      const reach = on || selectable.has(node.id) ? 1 : 0;
      anim.on = snap ? on : approach(anim.on, on, dt, 0.18);
      anim.reach = snap ? reach : approach(anim.reach, reach, dt, 0.3);
      anim.focus = approach(anim.focus, hovered === node.id ? 1 : 0, dt, 0.09);
      anim.flash = approach(anim.flash, 0, dt, 0.75);
    }
    links.forEach((link, i) => {
      const state = this.linkState(link);
      const anim = this.linkAnim[i];
      const active = state === "active" ? 1 : 0;
      const candidate = state === "toCandidate" ? 1 : 0;
      anim.active = snap ? active : approach(anim.active, active, dt, 0.35);
      anim.candidate = snap ? candidate : approach(anim.candidate, candidate, dt, 0.35);
    });
    this.snap = false;
  }

  private frame(dt: number) {
    this.time += dt;
    this.camera.update(this.reducedMotion ? 1 : dt);
    this.advance(dt);
    this.onFrame?.();
    if (this.batch && this.art) this.draw();
  }

  private draw() {
    const { camera, dpr } = this;
    const batch = this.batch!;
    const art = this.art!;
    const time = this.fixedTime ?? this.time;
    const pulse = this.reducedMotion ? 0.6 : 0.5 + 0.5 * Math.cos((2 * Math.PI * time) / PULSE_PERIOD);
    const k = camera.scale * dpr; // device px per app unit
    const ui = k / APP_TO_UI; // device px per game unit
    const origin = camera.toScreen(0, 0);
    const ox = origin.x * dpr;
    const oy = origin.y * dpr;
    const width = this.canvas.width;
    const height = this.canvas.height;
    const unit = (this.textUnit * dpr);
    this.text.build(batch, Math.round(unit * 100) / 100, this.view.labels, MAX_LEVELS, [...new Set(Object.values(this.view.bonus))].sort());

    batch.begin(width, height);

    const px = width / 2 + camera.pivotX * dpr;
    const py = height / 2 + camera.pivotY * dpr;
    batch.use(art.bg);
    // The clouds stop shrinking once the whole tree is in view, or they would
    // no longer fill the screen.
    const far = Math.max(1, (0.42 * unit) / ui);
    for (const layer of BACKGROUND) {
      const size = layer.size * ui * far;
      const [r, g, b, a] = layer.tint;
      batch.quad(width / 2 + ((ox - px) * (1 - layer.parallax)) / far, height / 2 + ((oy - py) * (1 - layer.parallax)) / far, size, size, r, g, b, a);
    }

    batch.use(art.ring);
    const ring = CENTER_RING_RADIUS * 2 * ui;
    batch.quad(ox, oy, ring, ring, 1, 1, 1, 1);

    batch.use(art.atlas);
    this.drawLinks(ox, oy, k, ui, pulse);
    const root = NODES.Root;
    for (const { x, y } of roots) batch.quad(ox + x * k, oy + y * k, root.width * ui, root.width * ui, 1, 1, 1, 1, sprites[root.texture]);

    const margin = 120 * ui;
    const visible: [SceneNode, number, number][] = [];
    for (const node of nodes) {
      const x = ox + node.x * k;
      const y = oy + node.y * k;
      if (x > -margin && y > -margin && x < width + margin && y < height + margin) visible.push([node, x, y]);
    }
    for (const [node, x, y] of visible) this.drawNode(node, x, y, ui, pulse, time);

    batch.use(this.text.texture!);
    // Seen from far off, the counters would hide the nodes.
    const near = clamp01((NODES.PassiveSkill.width * ui) / (10 * unit) - 2.6);
    for (const [node, x, y] of near > 0 ? visible : []) {
      const bonus = this.view.bonus[node.id] ?? 0;
      if (node.maxLevel < 2 && !bonus) continue;
      const level = this.view.levels[node.id] ?? 0;
      const sprite = this.text.get(`${level}/${node.maxLevel}${bonus ? `+${bonus}` : ""}:${level > 0 ? 1 : 0}`);
      if (!sprite) continue;
      const anim = this.nodeAnim.get(node.id)!;
      const alpha = level > 0 ? 1 : mix(0.72, 0.85, anim.reach);
      const half = (NODES[node.kind].width / 2) * ui * mix(1, NODES[node.kind].focusScale, smooth(anim.focus));
      const badge = bonus ? this.text.get("gear") : null;
      if (badge) {
        const shade = (level > 0 ? 1 : 0.68) * this.dim(node.id);
        batch.quad(x + half - (BADGE / 2) * unit, y - half + (BADGE / 2 + 2) * unit, badge.w, badge.h, shade, shade, shade, near, badge.uv);
      }
      batch.quad(Math.round(x + sprite.w / 2) - sprite.w / 2, Math.round(y + half - 0.7 * unit), sprite.w, sprite.h, 1, 1, 1, alpha * near * this.dim(node.id), sprite.uv);
    }
    this.drawHints(ox, oy, px, py, ui, width, height, unit);
    batch.flush();
  }

  private dim(id: string) {
    const { matches } = this.view;
    return !matches || matches.has(id) ? 1 : 0.22;
  }

  private drawLinks(ox: number, oy: number, k: number, ui: number, pulse: number) {
    const batch = this.batch!;
    const dimLinks = this.view.matches ? 0.35 : 1;
    const kinds = new Map(nodes.map((n) => [n.id, n]));
    const passes: ("glow" | "core")[] = ["glow", "core"];
    for (const pass of passes) {
      links.forEach((link, i) => {
        const anim = this.linkAnim[i];
        const trimA = NODES[kinds.get(link.a)!.kind];
        const trimB = link.b ? NODES[kinds.get(link.b)!.kind] : NODES.Root;
        const dx = link.bx - link.ax;
        const dy = link.by - link.ay;
        const length = Math.hypot(dx, dy);
        const cos = dx / length;
        const sin = dy / length;
        const t0 = (trimA.width * trimA.linkTrim) / APP_TO_UI;
        const t1 = length - (trimB.width * trimB.linkTrim) / APP_TO_UI;
        const mid = (t0 + t1) / 2;
        const cx = ox + (link.ax + cos * mid) * k;
        const cy = oy + (link.ay + sin * mid) * k;
        const strand = (state: LinkState, amount: number) => {
          const style = LINKS[state][pass];
          if (!style || amount <= 0) return;
          const [r, g, b, a] = style.tint;
          batch.quad(
            cx, cy, (t1 - t0) * k, mix(style.thickness[0], style.thickness[1], pulse) * ui,
            r, g, b, a * mix(style.alpha[0], style.alpha[1], pulse) * amount * dimLinks,
            strandUv(style.texture), 1, cos, sin,
          );
        };
        strand("inactive", 1 - Math.max(anim.active, anim.candidate));
        strand("toCandidate", anim.candidate);
        strand("active", smooth(anim.active));
      });
    }
  }

  private drawNode(node: SceneNode, x: number, y: number, ui: number, pulse: number, time: number) {
    const batch = this.batch!;
    const style = NODES[node.kind];
    const anim = this.nodeAnim.get(node.id)!;
    const dim = this.dim(node.id);
    const pop = anim.flash * anim.flash;
    const size = style.width * ui * mix(1, style.focusScale, smooth(anim.focus)) * (1 + 0.12 * pop);
    const glowSize = size * style.glowScale;
    const { idle, activated } = GLOW[node.cls];
    const glow = sprites.skillnode_activeskill_glow;
    const match = this.view.matches?.has(node.id);

    if (match) {
      const s = size * (2.5 + 0.25 * Math.sin(time * 5));
      batch.quad(x, y, s, s, 1, 0.85, 0.5, 0.75, sprites.skillnode_glow, 1);
    }
    if (anim.flash > 0) {
      // The game's own highlight star, thrown outward as it fades.
      const s = size * mix(4.4, 2, pop);
      const turn = (1 - anim.flash) * 0.5;
      batch.quad(x, y, s, s, activated[0] * 1.4 + 0.25, activated[1] * 1.4 + 0.25, activated[2] * 1.4 + 0.25, Math.min(1, anim.flash * 1.5), sprites.skillnode_glow, 1, Math.cos(turn), Math.sin(turn));
    }
    batch.quad(x, y, glowSize, glowSize, idle[0], idle[1], idle[2], idle[3] * anim.reach * (1 - anim.on) * dim, glow, 1);
    const bright = mix(0.8, 1.15, pulse ** 3) + pop;
    batch.quad(x, y, glowSize, glowSize, activated[0] * bright, activated[1] * bright, activated[2] * bright, anim.on * dim, glow, 1);

    const disc = (state: NodeState, alpha: number) => batch.quad(x, y, size, size, dim, dim, dim, alpha, sprites[`${style.texture}_${state}`]);
    if (anim.reach < 1) disc("outofreach", 1);
    if (anim.on < 1) disc("inreach", anim.reach);
    disc("activated", anim.on);

    if (node.icon && node.iconOff) {
      const draw = (name: string, shade: number, alpha: number) => {
        const s = sprites[name];
        const h = (size * SKILL_ICON_SCALE) / SKILL_ICON_REFERENCE_HEIGHT;
        batch.quad(x, y, s.w * h, s.h * h, shade * dim, shade * dim, shade * dim, alpha, s);
      };
      draw(node.iconOff, 0.72, 1 - anim.reach);
      draw(node.icon, mix(0.62, 1, anim.on), anim.reach);
    }
    if (pop > 0) batch.quad(x, y, size, size, 1 * pop, 0.9 * pop, 0.7 * pop, pop * 0.6, glow, 1);
  }

  private drawHints(ox: number, oy: number, px: number, py: number, ui: number, width: number, height: number, unit: number) {
    const batch = this.batch!;
    const cx = width / 2;
    const cy = height / 2;
    // How far, and which way, the camera's anchor is from the tree's centre.
    const vx = (px - ox) / ui;
    const vy = (py - oy) / ui;
    const away = Math.hypot(vx, vy);
    const directed = clamp01((away - 30) / 120);
    CLASS_HINTS.forEach((hint, i) => {
      const sprite = this.text.get(hint.nameKey);
      const pill = this.text.get(`pill:${hint.nameKey}`);
      if (!sprite || !pill) return;
      const t = this.fixedTime !== null ? 1 : clamp01((this.time - this.opened - HINT_DELAY - i * HINT_STAGGER) / HINT_SECONDS);
      if (t <= 0) return;
      const radians = (hint.degrees * Math.PI) / 180;
      const reach = (CENTER_RING_RADIUS + hint.distance) * ui;
      const dx = ox + Math.cos(radians) * reach - cx;
      const dy = oy + Math.sin(radians) * reach - cy;
      const halfW = cx - (width > 1200 * unit ? 250 * unit : sprite.w / 2 + 12 * unit);
      const halfTop = cy - (width > 1200 * unit ? 149 * unit : this.hintTop * this.dpr);
      const halfBottom = cy - 129 * unit;
      const fit = Math.min(1, halfW / Math.max(1, Math.abs(dx)), (dy < 0 ? halfTop : halfBottom) / Math.max(1, Math.abs(dy)));
      // A name held at the top or bottom edge sits a little below its point.
      const held = clamp01((Math.abs(dy) - (dy < 0 ? halfTop : halfBottom)) / (40 * unit));
      // On low screens the edges are so near that neighbours would overlap.
      const spread = mix(1, Math.max(1, (235 * unit) / (0.536 * (dy < 0 ? halfTop : halfBottom))), held);
      const across = Math.max(-halfW, Math.min(halfW, dx * fit * spread));
      const slide = mix(0.86, 1, smooth(t));
      const facing = away ? (Math.cos(radians) * vx + Math.sin(radians) * vy) / away : 0;
      const alpha = smooth(t) * mix(1, (0.5 + 0.5 * facing) ** 1.4, directed) * (this.view.matches ? 0.3 : 1);
      const x = Math.round(cx + across * slide);
      const y = Math.round(cy + dy * fit * slide + 16 * unit * held);
      const [r, g, b] = hint.ink;
      batch.quad(x, y, pill.w, pill.h, 1, 1, 1, alpha, pill.uv);
      batch.quad(x, y, sprite.w, sprite.h, r / 255, g / 255, b / 255, alpha, sprite.uv, 0.55);
    });
  }
}
