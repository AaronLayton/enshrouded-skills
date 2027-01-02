// What a right-click on the map offers for the spot under the pointer.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { viewerRuns, viewerUrl } from "../map/viewer";
import type { T } from "./Hud";

/** A place on the map, and where on the screen it was clicked. */
export type MenuSpot = { x: number; v: number; left: number; top: number };

export const MapMenu = ({ at, marked, t, onWaypoint, onClose }: {
  at: MenuSpot;
  /** The waypoint is already here. */
  marked: boolean;
  t: T;
  onWaypoint: () => void;
  /** `done` when the keyboard should go back to the map. */
  onClose: (done: boolean) => void;
}) => {
  const box = useRef<HTMLDivElement>(null);
  const [runs, setRuns] = useState(false);
  const items = () => [...box.current!.querySelectorAll<HTMLElement>("[role=menuitem]")];
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const menu = box.current!, { offsetWidth: width, offsetHeight: height } = menu;
    const fit = (from: number, size: number, room: number) => Math.max(8, from + size <= room - 8 ? from : Math.min(from - size, room - size - 8));
    menu.style.left = `${Math.round(fit(at.left, width, innerWidth))}px`;
    menu.style.top = `${Math.round(fit(at.top, height, innerHeight))}px`;
  });
  useEffect(() => {
    let current = true;
    items()[0].focus({ preventScroll: true });
    void viewerRuns().then((answer) => current && setRuns(answer));
    const stop = new AbortController();
    const away = (e: Event) => {
      if (!(e.target instanceof Node && box.current?.contains(e.target))) close.current(false);
    };
    for (const name of ["pointerdown", "wheel", "resize"]) addEventListener(name, away, { capture: true, passive: true, signal: stop.signal });
    return () => {
      current = false;
      stop.abort();
    };
  }, []);

  const key = (e: KeyboardEvent) => {
    // The page has keys of its own, which wait until this is closed.
    e.stopPropagation();
    const all = items(), now = all.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowDown: (now + 1) % all.length, ArrowUp: (Math.max(now, 0) + all.length - 1) % all.length, Home: 0, End: all.length - 1 }[e.key];
    if (next !== undefined) all[next].focus();
    else if (e.key === "Escape" || e.key === "Tab") onClose(true);
    else return;
    e.preventDefault();
  };
  return (
    <div ref={box} className="map-menu" role="menu" tabIndex={-1} onKeyDown={key} onContextMenu={(e) => e.preventDefault()} onPointerOver={(e) => (e.target as Element).closest<HTMLElement>("[role=menuitem]")?.focus()}>
      <button type="button" role="menuitem" tabIndex={-1} onClick={() => { onWaypoint(); onClose(true); }}>{t(marked ? "mapClearWaypoint" : "mapDropWaypoint")}</button>
      <button type="button" role="menuitem" tabIndex={-1} aria-disabled={!runs} onClick={() => {
        if (!runs) return;
        open(viewerUrl(at.x, at.v), "_blank", "noopener");
        onClose(true);
      }}>{t("mapRender")}{!runs && <small>{t("mapRenderHint")}</small>}</button>
    </div>
  );
};
