// The plan of the chests: each a box where it stands in the game, to scale, seen
// from above at a slant. Drag to move, wheel to zoom, and turn by quarters.
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Chest, FlameAltar } from "../storage/world";
import type { T } from "./Hud";
import { Key } from "./bits";

/** What the plan shows of a chest. */
export type Box = { index: number; label: string; title: string; chest: Chest; share: number; picture?: string; count?: number; dim: boolean; open: boolean };

const METRE = 100, COS = Math.cos(Math.PI / 6), SIN = 0.5;
const HALF = 0.47, TALL = 0.94, EDGE = 1.6;
/** A chest drawn smaller than this, in pixels a metre, shows its name and nothing else. */
const ROOMY = 62, NAME = { size: 25, pixels: 15, most: 58 };
const PAD = 120;
const ZOOM = { least: 0.35, most: 8 };
type Point = readonly [number, number];

const list = (points: readonly Point[]) => points.map((p) => p.map((n) => n.toFixed(1)).join()).join(" ");

/** The turn that shows a place largest: the one with its long side going down the screen. */
const roomiest = (boxes: readonly Box[]) => {
  const at = boxes.flatMap((b) => b.chest.place ?? []);
  const size = (values: number[]) => Math.max(...values) - Math.min(...values) + 1;
  const sum = size(at.map((p) => p.x + p.z)), apart = size(at.map((p) => p.x - p.z));
  const scale = (across: number, down: number) => Math.min(0.85 / (across * COS), 1 / (down * SIN + 2));
  return scale(sum, apart) > scale(apart, sum) ? 1 : 0;
};

export const Room = ({ boxes, altars, over, lit, t, onOpen, onPoint }: { boxes: readonly Box[]; altars: readonly FlameAltar[]; /** The chest something is being dragged over. */ over: number | null; /** The chest pointed at in the list. */ lit: number | null; t: T; onOpen: (index: number) => void; onPoint: (index: number | null, box?: DOMRect) => void }) => {
  const [turn, setTurn] = useState(() => roomiest(boxes));
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 });
  const svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 800, height: 800 });
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  const scene = useMemo(() => {
    const placed = boxes.filter((b) => b.chest.place);
    const xs = placed.map((b) => b.chest.place!.x), zs = placed.map((b) => b.chest.place!.z), ys = placed.map((b) => b.chest.place!.y);
    const box = { x0: Math.min(...xs) - EDGE, x1: Math.max(...xs) + EDGE, z0: Math.min(...zs) - EDGE, z1: Math.max(...zs) + EDGE };
    const middle = [(box.x0 + box.x1) / 2, (box.z0 + box.z1) / 2] as const, floor = Math.min(...ys);
    const c = [1, 0, -1, 0][turn], s = [0, 1, 0, -1][turn];
    const turned = (x: number, z: number) => [(x - middle[0]) * c - (z - middle[1]) * s, (x - middle[0]) * s + (z - middle[1]) * c] as const;
    const flat = (x: number, y: number, z: number): Point => {
      const [u, v] = turned(x, z);
      return [(u - v) * COS * METRE, (-(u + v) * SIN - (y - floor)) * METRE];
    };
    const depth = (x: number, z: number) => turned(x, z).reduce((a, b) => a + b);
    const corners = [[box.x0, box.z0], [box.x1, box.z0], [box.x1, box.z1], [box.x0, box.z1]] as const;
    const ground = corners.map(([x, z]) => flat(x, floor, z));
    const lines: [Point, Point][] = [];
    for (let x = Math.ceil(box.x0); x <= box.x1; x++) lines.push([flat(x, floor, box.z0), flat(x, floor, box.z1)]);
    for (let z = Math.ceil(box.z0); z <= box.z1; z++) lines.push([flat(box.x0, floor, z), flat(box.x1, floor, z)]);
    const chests = placed
      .map((b) => {
        const { x, y, z, yaw } = b.chest.place!;
        const at = (a: number, d: number): [number, number] => [x + a * Math.cos(yaw) + d * Math.sin(yaw), z - a * Math.sin(yaw) + d * Math.cos(yaw)];
        const foot = [at(-HALF, HALF), at(HALF, HALF), at(HALF, -HALF), at(-HALF, -HALF)];
        // Only the sides that face the eye are drawn; the name goes on the one the lid opens over.
        const sides = foot
          .map((p, i) => ({ i, p, q: foot[(i + 1) % 4] }))
          .filter(({ p, q }) => depth((p[0] + q[0]) / 2, (p[1] + q[1]) / 2) < depth(x, z) - 0.01)
          .map(({ i, p, q }) => {
            // A chest right in front of this side hides it.
            const [nx, nz] = [p[0] + q[0] - x, p[1] + q[1] - z];
            const hidden = placed.some((o) => o !== b && Math.hypot(o.chest.place!.x - nx, o.chest.place!.z - nz) < 0.5 && Math.abs(o.chest.place!.y - y) < 0.5);
            const [a, b2] = [flat(p[0], y, p[1]), flat(q[0], y, q[1])].sort((m, n) => m[0] - n[0]);
            return { long: i % 2 === 0, hidden, left: (a[0] + b2[0]) / 2 < flat(x, y, z)[0], a, b: b2 };
          });
        const face = sides.find((side) => side.long && !side.hidden) ?? sides.find((side) => !side.hidden) ?? sides[0];
        return { ...b, top: foot.map(([fx, fz]) => flat(fx, y + TALL, fz)), sides, face, far: depth(x, z), y };
      })
      .sort((p, q) => q.far - p.far || p.y - q.y);
    // Two boxes as good as in one spot are a stack: the lower one first.
    chests.sort((p, q) => (Math.abs(p.far - q.far) < 0.35 ? p.y - q.y : q.far - p.far));
    const fires = altars.filter((a) => a.x > box.x0 && a.x < box.x1 && a.z > box.z0 && a.z < box.z1 && Math.abs(a.y - floor) < 8).map((a) => ({ at: flat(a.x, floor, a.z), far: depth(a.x, a.z) }));
    const all = chests.flatMap((b) => [...b.top, ...b.sides.flatMap((side) => [side.a, side.b])]);
    const frame = { x0: Math.min(...all.map((p) => p[0])), x1: Math.max(...all.map((p) => p[0])), y0: Math.min(...all.map((p) => p[1])), y1: Math.max(...all.map((p) => p[1])) };
    const north = turned(middle[0], middle[1] + 1);
    return { ground, lines, chests, fires, frame, north: [(north[0] - north[1]) * COS, -(north[0] + north[1]) * SIN] as const };
  }, [boxes, altars, turn]);

  const { frame } = scene;
  const wide = frame.x1 - frame.x0 + PAD, high = frame.y1 - frame.y0 + PAD;
  const middle = { x: (frame.x0 + frame.x1) / 2 + view.x, y: (frame.y0 + frame.y1) / 2 + view.y };
  const port = [middle.x - wide / view.zoom / 2, middle.y - high / view.zoom / 2, wide / view.zoom, high / view.zoom];
  const metre = Math.min(size.width / port[2], size.height / port[3]) * METRE, roomy = metre > ROOMY;
  const nameSize = Math.min(NAME.most, Math.max(NAME.size, ((NAME.pixels * Math.max(1, size.height / 720)) / metre) * METRE));
  const unit = () => 1 / (svg.current?.getScreenCTM()?.a ?? 1);

  useEffect(() => {
    const watch = new ResizeObserver(([entry]) => setSize(entry.contentRect));
    watch.observe(svg.current!);
    return () => watch.disconnect();
  }, []);

  // React listens to the wheel passively, and the page must not scroll with it.
  useEffect(() => {
    const el = svg.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const ctm = el.getScreenCTM()!;
      const x = (e.clientX - ctm.e) / ctm.a, y = (e.clientY - ctm.f) / ctm.d;
      setView((v) => {
        const zoom = Math.min(ZOOM.most, Math.max(ZOOM.least, v.zoom * Math.exp(-e.deltaY * 0.0015))), k = 1 - v.zoom / zoom;
        const cx = (frame.x0 + frame.x1) / 2 + v.x, cy = (frame.y0 + frame.y1) / 2 + v.y;
        return { zoom, x: v.x + (x - cx) * k, y: v.y + (y - cy) * k };
      });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [frame]);

  const whole = () => setView({ zoom: 1, x: 0, y: 0 });
  const rotate = (by: number) => {
    setTurn((turn + by + 4) % 4);
    setView((v) => ({ ...v, x: 0, y: 0 }));
  };
  const keys = useRef({ rotate, whole });
  keys.current = { rotate, whole };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector("dialog[open]") || (e.target as HTMLElement).closest("input, select, textarea")) return;
      if (e.key === "ArrowLeft") keys.current.rotate(1);
      else if (e.key === "ArrowRight") keys.current.rotate(-1);
      else if (e.key.toLowerCase() === "c") keys.current.whole();
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    addEventListener("keydown", key, true);
    return () => removeEventListener("keydown", key, true);
  }, []);
  return (
    <div className="room">
      <svg
        ref={svg}
        viewBox={port.join(" ")}
        role="group"
        aria-label={t("chestsRoom")}
        onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY, moved: false }; }}
        onPointerMove={(e) => {
          const from = drag.current;
          if (!from || !e.buttons) return;
          if (!from.moved && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 5) return;
          if (!from.moved) e.currentTarget.setPointerCapture(e.pointerId);
          const k = unit(), dx = (e.clientX - from.x) * k, dy = (e.clientY - from.y) * k;
          drag.current = { x: e.clientX, y: e.clientY, moved: true };
          setView((v) => ({ ...v, x: v.x - dx, y: v.y - dy }));
        }}
        // The click that ends a drag is not one on a chest.
        onClickCapture={(e) => { if (drag.current?.moved) e.stopPropagation(); drag.current = null; }}
      >
        <polygon className="room-floor" points={list(scene.ground)} />
        {scene.lines.map(([a, b], i) => <line key={i} className="room-line" x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} />)}
        {scene.fires.map(({ at: [x, y] }, i) => (
          <g key={i} className="room-fire" transform={`translate(${x} ${y})`}><ellipse rx="85" ry="49" /><path d="M0 -95C34 -52 44 -30 32 -4C22 18 -22 18 -32 -4C-42 -26 -14 -40 0 -95Z" /></g>
        ))}
        {scene.chests.map((b) => {
          const { a, b: c } = b.face, wide = [(c[0] - a[0]) / 100, (c[1] - a[1]) / 100];
          return (
            <g
              key={b.index}
              className="box"
              role="button"
              tabIndex={0}
              aria-label={b.title}
              aria-pressed={b.open}
              data-drop-chest={b.index}
              data-magic={b.chest.magic || undefined}
              data-dim={b.dim || undefined}
              data-hit={b.count !== undefined || undefined}
              data-over={over === b.index || lit === b.index || undefined}
              onPointerEnter={(e) => e.pointerType === "mouse" && !e.buttons && onPoint(b.index, e.currentTarget.getBoundingClientRect())}
              onPointerLeave={() => onPoint(null)}
              onClick={() => onOpen(b.index)}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); onOpen(b.index); } }}
            >
              {b.sides.map((side, i) => (
                <polygon key={i} className={side.left ? "box-left" : "box-right"} points={list([side.a, side.b, [side.b[0], side.b[1] - TALL * METRE], [side.a[0], side.a[1] - TALL * METRE]])} />
              ))}
              <polygon className="box-top" points={list(b.top)} />
              <g transform={`matrix(${wide[0]} ${wide[1]} 0 ${TALL} ${a[0]} ${a[1] - TALL * METRE})`}>
                {roomy && b.picture && <image href={b.picture} x="22" y="24" width="56" height="56" />}
                {roomy ? <text x="8" y="27">{b.label}</text> : <text x="50" y={42 + nameSize * 0.35} textAnchor="middle" style={{ fontSize: nameSize }}>{b.label}</text>}
                {roomy && b.count !== undefined && <text className="box-count" x="92" y="27" textAnchor="end">×{b.count}</text>}
                <rect className="box-gauge" x="8" y="86" width="84" height="6" />
                <rect className="box-gauge is-used" x="8" y="86" width={84 * b.share} height="6" />
              </g>
            </g>
          );
        })}
      </svg>
      <div className="room-tools">
        <button type="button" className="hint" onClick={() => rotate(1)} aria-label={t("chestsTurnLeft")} title={t("chestsTurnLeft")}><Key>←</Key></button>
        <span className="room-north" style={{ "--n": `${Math.atan2(scene.north[0], -scene.north[1])}rad` } as CSSProperties}><i>↑</i>{t("chestsNorth")}</span>
        <button type="button" className="hint" onClick={() => rotate(-1)} aria-label={t("chestsTurnRight")} title={t("chestsTurnRight")}><Key>→</Key></button>
        <button type="button" className="hint" onClick={whole}><Key>C</Key> {t("chestsFit")}</button>
      </div>
    </div>
  );
};
