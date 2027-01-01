// The tree's camera: two zoom steps with an eased jump between them that
// keeps the point under the cursor in place, a soft stop past either end, and
// dragging that trails the pointer slightly.
import { PX_PER_ZOOM, REFERENCE_HEIGHT, ZOOM_ON_OPEN, ZOOM_STEPS } from "./config";
import { bounds } from "./scene";

const ZOOM_SECONDS = 0.5;
const DRAG_RATE = 22; // per second; about 0.1 s of trail
const MARGIN = 160; // app units past the outermost nodes

const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export class Camera {
  width = 1;
  height = 1;
  /** Centre of the view in app units, and the zoom. */
  x = 0;
  y = 0;
  zoom = ZOOM_ON_OPEN;
  /**
   * Where the last zoom was anchored, in px from the middle of the screen. The
   * game measures its background parallax and class-name fading from here, so
   * both jump to the cursor the moment a zoom starts.
   */
  pivotX = 0;
  pivotY = 0;
  private targetX = 0;
  private targetY = 0;
  private tween: null | { from: number; to: number; t: number; seconds: number; ax: number; ay: number; sx: number; sy: number } = null;
  private glide: null | { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number; t: number } = null;
  private bounce = { v: 0, t: 1, sx: 0, sy: 0 };
  minZoom = ZOOM_STEPS[1] as number;
  maxZoom = ZOOM_STEPS[0] as number;

  get base() {
    // Tall narrow screens scale by width so nodes stay a sensible size.
    return (Math.min(this.height, this.width * 1.25) / REFERENCE_HEIGHT) * PX_PER_ZOOM;
  }
  private bounceFactor() {
    const { v, t } = this.bounce;
    return t >= 1 ? 1 : 1 + v * Math.sin(Math.PI * Math.sqrt(t)) * (1 - t * 0.5);
  }
  /** Screen pixels per app unit. */
  get scale() {
    return this.base * this.zoom * this.bounceFactor();
  }
  toScreen(x: number, y: number) {
    const s = this.scale;
    const { sx, sy } = this.bounceOffset();
    return { x: this.width / 2 + (x - this.x) * s + sx, y: this.height / 2 + (y - this.y) * s + sy };
  }
  toWorld(sx: number, sy: number) {
    const s = this.scale;
    const o = this.bounceOffset();
    return { x: this.x + (sx - o.sx - this.width / 2) / s, y: this.y + (sy - o.sy - this.height / 2) / s };
  }
  private bounceOffset() {
    // Keeps the cursor's point fixed while the view bounces.
    const k = 1 - this.bounceFactor();
    return { sx: this.bounce.sx * k, sy: this.bounce.sy * k };
  }
  get moving() {
    return !!this.tween || !!this.glide || this.bounce.t < 1 || Math.abs(this.targetX - this.x) + Math.abs(this.targetY - this.y) > 0.02;
  }

  resize(width: number, height: number) {
    this.pivotX *= Math.max(1, width) / this.width;
    this.pivotY *= Math.max(1, height) / this.height;
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
  }

  open() {
    this.x = this.y = this.targetX = this.targetY = 0;
    this.zoom = ZOOM_ON_OPEN;
    this.startZoom(ZOOM_STEPS[0], this.width / 2, this.height / 2, 0.65);
  }

  set(x: number, y: number, zoom: number) {
    this.tween = this.glide = null;
    this.bounce.t = 1;
    this.x = this.targetX = x;
    this.y = this.targetY = y;
    this.zoom = zoom;
  }

  private startZoom(to: number, sx: number, sy: number, seconds = ZOOM_SECONDS) {
    const anchor = this.toWorld(sx, sy);
    this.glide = null;
    this.pivotX = sx - this.width / 2;
    this.pivotY = sy - this.height / 2;
    this.tween = { from: this.zoom, to, t: 0, seconds, ax: anchor.x, ay: anchor.y, sx: sx - this.width / 2, sy: sy - this.height / 2 };
  }

  /** One wheel notch. Says what happened, so the caller can play a sound. */
  step(direction: 1 | -1, sx: number, sy: number): "in" | "out" | "limit" {
    const current = this.tween?.to ?? this.glide?.z1 ?? this.zoom;
    const steps = [this.maxZoom, ...ZOOM_STEPS, this.minZoom].filter((z) => z <= this.maxZoom + 1e-6 && z >= this.minZoom - 1e-6).sort((a, b) => a - b);
    const next = direction > 0 ? steps.find((z) => z > current + 0.01) : steps.findLast((z) => z < current - 0.01);
    if (next === undefined) {
      if (!this.tween && this.bounce.t >= 1) {
        this.bounce = { v: direction > 0 ? 0.04 : -0.015, t: 0, sx: sx - this.width / 2, sy: sy - this.height / 2 };
      }
      return "limit";
    }
    this.startZoom(next, sx, sy);
    return direction > 0 ? "in" : "out";
  }

  /** Continuous zoom, for pinching. */
  pinch(factor: number, sx: number, sy: number) {
    const anchor = this.toWorld(sx, sy);
    this.tween = this.glide = null;
    this.zoom = clamp(this.zoom * factor, this.minZoom, this.maxZoom);
    const s = this.base * this.zoom;
    this.x = this.targetX = anchor.x - (sx - this.width / 2) / s;
    this.y = this.targetY = anchor.y - (sy - this.height / 2) / s;
    this.limit();
  }

  drag(dx: number, dy: number) {
    this.glide = null;
    if (this.tween) {
      this.tween.sx += dx;
      this.tween.sy += dy;
      return;
    }
    this.targetX -= dx / this.scale;
    this.targetY -= dy / this.scale;
    this.limit();
  }

  /** Eases to a point, for search results and the overview. */
  flyTo(x: number, y: number, zoom = this.zoom) {
    this.tween = null;
    this.glide = { x0: this.x, y0: this.y, z0: this.zoom, x1: x, y1: y, z1: zoom, t: 0 };
  }

  /** The zoom at which the whole tree fits. */
  get fitZoom() {
    return Math.min(this.width / (bounds.right - bounds.left + 220), (this.height * 0.86) / (bounds.bottom - bounds.top + 200)) / this.base;
  }

  private limit() {
    this.targetX = clamp(this.targetX, bounds.left - MARGIN, bounds.right + MARGIN);
    this.targetY = clamp(this.targetY, bounds.top - MARGIN, bounds.bottom + MARGIN);
  }

  update(dt: number) {
    if (this.bounce.t < 1) this.bounce.t = Math.min(1, this.bounce.t + dt / 0.35);
    if (this.tween) {
      const tween = this.tween;
      tween.t = Math.min(1, tween.t + dt / tween.seconds);
      this.zoom = tween.from + (tween.to - tween.from) * easeOutCubic(tween.t);
      const s = this.base * this.zoom;
      this.x = this.targetX = tween.ax - tween.sx / s;
      this.y = this.targetY = tween.ay - tween.sy / s;
      if (tween.t >= 1) {
        this.tween = null;
        this.limit();
      }
      return;
    }
    if (this.glide) {
      const glide = this.glide;
      glide.t = Math.min(1, glide.t + dt / 0.55);
      const k = easeOutCubic(glide.t);
      this.zoom = glide.z0 + (glide.z1 - glide.z0) * k;
      this.x = this.targetX = glide.x0 + (glide.x1 - glide.x0) * k;
      this.y = this.targetY = glide.y0 + (glide.y1 - glide.y0) * k;
      if (glide.t >= 1) this.glide = null;
      return;
    }
    const k = 1 - Math.exp(-DRAG_RATE * dt);
    this.x += (this.targetX - this.x) * k;
    this.y += (this.targetY - this.y) * k;
  }
}
