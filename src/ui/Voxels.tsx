// The voxel world in the map's place.
import { useEffect, useRef, useState } from "react";
import { lookedAt, viewerRuns, viewerUrl } from "../map/viewer";
import type { T } from "./Hud";

type Viewer = Window & { __world?: { camera: Parameters<typeof lookedAt>[0] } };

export const Voxels = ({ at, t, onLeave, eye }: {
  /** Where to start. None is all of the world. */
  at: { x: number; v: number } | null;
  t: T;
  onLeave: () => void;
  /** Filled with a way to ask what is being looked at. */
  eye: { current: () => { x: number; v: number } | null };
}) => {
  const frame = useRef<HTMLIFrameElement>(null);
  const [state, setState] = useState<"waiting" | "there" | "missing">("waiting");
  const [url] = useState(() => viewerUrl(at));
  const leave = useRef(onLeave);
  leave.current = onLeave;
  useEffect(() => {
    const stop = new AbortController();
    void viewerRuns(stop.signal).then((runs) => !stop.signal.aborted && setState(runs ? "there" : "missing"));
    eye.current = () => lookedAt((frame.current?.contentWindow as Viewer | null)?.__world?.camera);
    return () => {
      stop.abort();
      eye.current = () => null;
    };
  }, []);
  if (state !== "there") return <div className="map-voxels"><p className="map-wait">{t(state === "missing" ? "mapVoxelsError" : "mapLoading")}</p></div>;
  return (
    <iframe ref={frame} className="map-voxels" src={url} title={t("mapVoxels")} onLoad={() => {
      const inside = frame.current!.contentWindow!;
      inside.focus();
      // The page has the keyboard to itself, but for the way back.
      inside.addEventListener("keydown", (e) => {
        if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || (e.target as Element).closest?.("input:not([type=range]), select, textarea")) return;
        if (e.key === "4" || (e.key === "Escape" && !e.defaultPrevented && !inside.document.pointerLockElement)) leave.current();
      });
    }} />
  );
};
