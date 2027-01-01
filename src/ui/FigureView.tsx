// The character in the middle of the page. It is decoration: when it cannot
// be drawn, the page works without it.
import { useEffect, useRef } from "react";
import type { Figure } from "../figure/Figure";

const STEP = 0.35;

export const FigureView = ({ ids, label }: { ids: readonly number[]; label: string }) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const figure = useRef<Figure | null>(null);
  const wear = ids.join();
  const latest = useRef(ids);
  latest.current = ids;

  useEffect(() => {
    let current = true;
    void import("../figure/Figure")
      .then(async ({ Figure }) => {
        if (!current) return;
        const made = (figure.current = new Figure(canvas.current!));
        await made.wear(latest.current);
        if (!current) return;
        canvas.current!.dataset.ready = "";
        made.start();
      })
      .catch(() => {});
    return () => {
      current = false;
      figure.current?.dispose();
      figure.current = null;
    };
  }, []);
  useEffect(() => void figure.current?.wear(latest.current).catch(() => {}), [wear]);

  const from = useRef<number | null>(null);
  return (
    <canvas
      ref={canvas}
      className="figure"
      role="img"
      aria-label={label}
      tabIndex={0}
      onPointerDown={(e) => {
        from.current = e.clientX;
        e.currentTarget.setPointerCapture(e.pointerId);
        figure.current?.hold(true);
      }}
      onPointerMove={(e) => {
        if (from.current === null) return;
        figure.current?.turn((e.clientX - from.current) * 0.011);
        from.current = e.clientX;
      }}
      onLostPointerCapture={() => {
        from.current = null;
        figure.current?.hold(false);
      }}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        figure.current?.turn(e.key === "ArrowLeft" ? -STEP : STEP);
      }}
    />
  );
};
