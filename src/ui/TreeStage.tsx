// The canvas and everything that moves it: wheel, drag, pinch, keys, hover.
import { useEffect, useImperativeHandle, useRef, useState, type Ref, type RefObject } from "react";
import { getNodeName } from "../core";
import { TreeRenderer } from "../render/TreeRenderer";
import { NODES, ZOOM_STEPS } from "../render/config";
import { nodeById, nodes } from "../render/scene";
import { getState, subscribe } from "../state/store";
import { play, wakeAudio } from "../audio/sounds";

export type StageHandle = {
  renderer: TreeRenderer | null;
  zoom: (direction: 1 | -1) => void;
  overview: () => void;
  show: (id: string) => void;
  burst: (id: string) => void;
  snap: () => void;
  reopen: () => void;
  clearHover: () => void;
};
type Props = {
  ref: Ref<StageHandle>;
  labels: Record<string, string>;
  locale: string;
  help: string;
  matches: ReadonlySet<string> | null;
  /** Levels that worn gear adds. */
  bonus: Readonly<Record<string, number>>;
  /** Keyboard and pointer input pause while a card is open. */
  paused: boolean;
  tip: RefObject<HTMLDivElement | null>;
  onHover: (id: string | null) => void;
  onOpen: (id: string) => void;
  onUnlock: (id: string) => void;
  onRefund: (id: string) => void;
  onReady: () => void;
  onError: (kind: "gl" | "load") => void;
};

const CLICK_SLOP = 6;

export const TreeStage = (props: Props) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<TreeRenderer | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const [hovered, setHovered] = useState<string | null>(null);

  useImperativeHandle(props.ref, () => {
    const center = () => ({ x: innerWidth / 2, y: innerHeight / 2 });
    return {
      get renderer() {
        return rendererRef.current;
      },
      zoom(direction) {
        const camera = rendererRef.current?.camera;
        const { x, y } = center();
        const result = camera?.step(direction, x, y);
        if (result === "in" || result === "out") void play(result === "in" ? "zoomIn" : "zoomOut");
      },
      overview() {
        const camera = rendererRef.current?.camera;
        if (!camera) return;
        const far = camera.zoom < ZOOM_STEPS[1] - 0.05;
        camera.minZoom = Math.min(ZOOM_STEPS[1], camera.fitZoom);
        camera.flyTo(0, far ? 0 : 20, far ? ZOOM_STEPS[1] : camera.minZoom);
        if (far) camera.minZoom = ZOOM_STEPS[1];
        void play(far ? "zoomIn" : "zoomOut");
      },
      show(id) {
        const node = nodeById.get(id);
        if (node) rendererRef.current?.camera.flyTo(node.x, node.y, ZOOM_STEPS[0]);
      },
      burst: (id) => rendererRef.current?.burst(id),
      snap: () => rendererRef.current?.snapStates(),
      reopen: () => rendererRef.current?.reopen(),
      clearHover: () => setHovered(null),
    };
  }, []);

  // Hover state lives here so the renderer hears about it without a re-render.
  const hoverRef = useRef<string | null>(null);
  useEffect(() => {
    hoverRef.current = hovered;
    if (rendererRef.current) rendererRef.current.view.hovered = hovered;
    props.onHover(hovered);
  }, [hovered]);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const renderer = new TreeRenderer(canvas);
    const camera = renderer.camera;
    rendererRef.current = renderer;
    // For still captures that are compared with the game.
    if (import.meta.env.DEV) Object.assign(window, { tree: renderer, nodeById });
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const readMotion = () => void (renderer.reducedMotion = motion.matches);
    readMotion();
    motion.addEventListener("change", readMotion);

    const resize = () => {
      const width = innerWidth;
      const height = innerHeight;
      const px = Math.min(2, Math.max(0.5, Math.min(height / 1440, width / 1800)));
      document.documentElement.style.setProperty("--px", `${px}px`);
      renderer.textUnit = px;
      renderer.hintTop = window.innerWidth <= 560 ? 190 : 72;
      renderer.resize(width, height, Math.min(window.devicePixelRatio || 1, 2));
    };
    resize();
    addEventListener("resize", resize);

    const sync = () => {
      const { levels, selectable } = getState();
      renderer.view.levels = levels;
      renderer.view.selectable = selectable;
    };
    sync();
    const unsubscribe = subscribe(sync);

    // The tooltip tracks its node: to the right, or the left when there is no
    // room, with its top level with the node's.
    renderer.onFrame = () => {
      const tip = latest.current.tip.current;
      const node = hoverRef.current ? nodeById.get(hoverRef.current) : null;
      if (!tip || !node) return;
      const { x, y } = camera.toScreen(node.x, node.y);
      const unit = renderer.textUnit;
      const r = node.radius * camera.scale * NODES[node.kind].focusScale;
      const gap = r + 25 * unit;
      const w = tip.offsetWidth;
      const h = tip.offsetHeight;
      const edge = 24 * unit;
      const right = x + gap + w <= camera.width - edge;
      const left = right ? x + gap : x - gap - w;
      const top = Math.min(camera.height - h - edge, Math.max(130 * unit, y - r - 14 * unit));
      tip.style.transform = `translate(${Math.round(Math.max(edge, Math.min(camera.width - w - edge, left)))}px, ${Math.round(top)}px)`;
      tip.style.visibility = "visible";
    };

    let alive = true;
    renderer
      .load()
      .then(() => {
        if (!alive) return;
        renderer.start();
        latest.current.onReady();
      })
      .catch((error: unknown) => {
        console.error(error);
        if (alive) latest.current.onError(error instanceof Error && /WebGL/.test(error.message) ? "gl" : "load");
      });

    const pointers = new Map<string | number, { x: number; y: number }>();
    let travel = 0;
    let pinched = false;
    const hover = (x: number, y: number) => {
      const id = renderer.pick(x, y)?.id ?? null;
      if (id !== hoverRef.current) {
        hoverRef.current = id;
        setHovered(id);
        if (id) void play("hover");
      }
    };
    const down = (e: PointerEvent) => {
      wakeAudio();
      if (e.button !== 0 && e.pointerType === "mouse") return;
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // The pointer may already be gone.
      }
      if (pointers.size === 0) {
        travel = 0;
        pinched = false;
      }
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size > 1) pinched = true;
    };
    const move = (e: PointerEvent) => {
      const before = pointers.get(e.pointerId);
      if (!before) {
        if (e.pointerType !== "touch") hover(e.clientX, e.clientY);
        return;
      }
      const dx = e.clientX - before.x;
      const dy = e.clientY - before.y;
      if (pointers.size === 2) {
        const [other] = [...pointers].filter(([id]) => id !== e.pointerId).map(([, p]) => p);
        const from = Math.hypot(before.x - other.x, before.y - other.y);
        const to = Math.hypot(e.clientX - other.x, e.clientY - other.y);
        camera.minZoom = Math.min(ZOOM_STEPS[1], camera.fitZoom);
        camera.drag(dx / 2, dy / 2);
        if (from > 10) camera.pinch(to / from, (e.clientX + other.x) / 2, (e.clientY + other.y) / 2);
      } else {
        travel += Math.hypot(dx, dy);
        if (travel > CLICK_SLOP) {
          canvas.dataset.dragging = "";
          if (hoverRef.current) setHovered(null);
          camera.drag(dx, dy);
        }
      }
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    };
    const up = (e: PointerEvent) => {
      if (!pointers.delete(e.pointerId)) return;
      delete canvas.dataset.dragging;
      if (e.type === "pointerup" && !pinched && travel <= CLICK_SLOP) {
        const node = renderer.pick(e.clientX, e.clientY, e.pointerType === "touch" ? 14 : 5);
        if (node) latest.current.onOpen(node.id);
      } else if (e.pointerType !== "touch") hover(e.clientX, e.clientY);
    };
    const leave = () => {
      if (pointers.size === 0) setHovered(null);
    };
    const menu = (e: MouseEvent) => {
      e.preventDefault();
      const node = renderer.pick(e.clientX, e.clientY);
      if (node) latest.current.onRefund(node.id);
    };

    // One notch is one step. Trackpads send a stream of small deltas, so those
    // add up to a notch and then rest for the length of the zoom.
    let wheelSum = 0;
    let wheelRest = 0;
    let wheelLast = 0;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey && Math.abs(e.deltaY) < 50) {
        camera.minZoom = Math.min(ZOOM_STEPS[1], camera.fitZoom);
        camera.pinch(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
        return;
      }
      const now = performance.now();
      const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      if (now - wheelLast > 200 || Math.sign(delta) !== Math.sign(wheelSum)) wheelSum = 0;
      wheelLast = now;
      const notch = Math.abs(delta) >= 80;
      if (!notch && now < wheelRest) return;
      wheelSum += delta;
      if (Math.abs(wheelSum) < 50) return;
      const result = camera.step(wheelSum < 0 ? 1 : -1, e.clientX, e.clientY);
      wheelSum = 0;
      wheelRest = now + 450;
      if (camera.zoom >= ZOOM_STEPS[1] - 0.01) camera.minZoom = ZOOM_STEPS[1];
      if (result !== "limit") {
        wakeAudio();
        void play(result === "in" ? "zoomIn" : "zoomOut");
      }
    };

    const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const key = (e: KeyboardEvent) => {
      if (latest.current.paused || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement;
      if (target.closest("input, select, textarea")) return;
      wakeAudio();
      const current = hoverRef.current;
      const arrow = ARROWS[e.key];
      if (arrow) {
        e.preventDefault();
        const from = current ? nodeById.get(current)! : camera;
        let best: (typeof nodes)[number] | null = null;
        let score = Infinity;
        for (const node of nodes) {
          const dx = node.x - from.x;
          const dy = node.y - from.y;
          const along = dx * arrow[0] + dy * arrow[1];
          const across = Math.abs(dx * arrow[1]) + Math.abs(dy * arrow[0]);
          if (node.id === current || (current && along < 4) || across > along * 1.6 + (current ? 0 : 400)) continue;
          const s = Math.hypot(dx, dy) + across * 1.2;
          if (s < score) [best, score] = [node, s];
        }
        if (!best) return;
        hoverRef.current = best.id;
        setHovered(best.id);
        void play("hover");
        const p = camera.toScreen(best.x, best.y);
        if (p.x < camera.width * 0.15 || p.x > camera.width * 0.85 || p.y < camera.height * 0.2 || p.y > camera.height * 0.85) camera.flyTo(best.x, best.y);
      } else if (e.key === " " && (current || target === canvas)) {
        e.preventDefault();
        if (current && !e.repeat) latest.current.onUnlock(current);
      } else if (e.key === "Enter" && current && !target.closest("button, a")) latest.current.onOpen(current);
      else if ((e.key === "Delete" || e.key === "Backspace") && current) latest.current.onRefund(current);
    };

    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("pointerleave", leave);
    canvas.addEventListener("contextmenu", menu);
    canvas.addEventListener("wheel", wheel, { passive: false });
    addEventListener("keydown", key);
    return () => {
      alive = false;
      removeEventListener("resize", resize);
      removeEventListener("keydown", key);
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("pointerleave", leave);
      canvas.removeEventListener("contextmenu", menu);
      canvas.removeEventListener("wheel", wheel);
      motion.removeEventListener("change", readMotion);
      unsubscribe();
      renderer.dispose();
      rendererRef.current = null;
    };
  }, []);

  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.view.labels = props.labels;
    renderer.view.matches = props.matches;
    renderer.view.bonus = props.bonus;
  }, [props.labels, props.matches, props.bonus]);

  return (
    <>
      <canvas ref={canvasRef} className="tree" tabIndex={0} role="application" aria-label={props.help} data-over={hovered ? "" : undefined} />
      <p className="sr-only" aria-live="polite">{hovered ? getNodeName(hovered, props.locale) : ""}</p>
    </>
  );
};
