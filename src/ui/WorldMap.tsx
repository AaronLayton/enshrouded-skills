// The World page: the game's own map with everything on it, and a gold-framed
// panel for what to show, what is left to find, and where things grow.
import { useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import { clampFlameLevel } from "../core";
import type { Items } from "../gear/data";
import { GROUPS, ICON_ROWS, WORLD, blend, closeBy, isCrowd, loadVein, loadYield, mapUrl, useDetails, useSources, useWorld, type Cells, type Layer, type LayerId, type SourceId, type Spot, type World } from "../map/data";
import { explored, forgetProgress, inOrder, isLeft, judge, tally, useProgress, type Tally } from "../map/progress";
import { MapStage, type Pose, type Scene } from "../map/stage";
import { ReliefStage } from "../map/reliefStage";
import { play } from "../audio/sounds";
import { getState, updateSettings, useStore } from "../state/store";
import type { TextKey } from "../i18n";
import type { T } from "./Hud";
import { Picture } from "./ItemInfo";
import { LoadSave } from "./LoadSave";
import { HAS_VOXELS, placeOf } from "../map/viewer";
import { MapMenu, type MenuSpot } from "./MapMenu";
import { Voxels } from "./Voxels";
import { PlaceCard } from "./PlaceCard";
import { Key } from "./bits";

type Cover = "hidden" | "shaded" | "shown";
const COVERS: Record<Cover, number> = { shown: 0, shaded: 0.5, hidden: 1 };
/** The places the game itself marks. */
const MAIN: readonly LayerId[] = ["altar", "spire", "shrine", "sanctum", "night", "obelisk", "forge", "balefire", "travel", "root", "halls", "vault", "dungeon", "lair", "tomb", "area", "boss", "npc"];
const SETTINGS_KEY = "enshrouded-map";
const SETTINGS_VERSION = 3;
/** So many that they would bury the rest, so they wait until someone wants them. */
const LATER: readonly LayerId[] = ["respawn", "updraft", "jump", "grapple", "well", "fire", "puzzle"];
type Settings = { hidden: LayerId[]; forced: LayerId[]; cover: Cover; onlyMissing: boolean; panel: boolean };
const readSettings = (): Settings => {
  // What a save has not uncovered is hidden, like in the game, until someone lifts it.
  const first: Settings = { hidden: [...LATER], forced: [], cover: "hidden", onlyMissing: false, panel: true };
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as Partial<Settings> & { version?: number };
    const { version = 0 } = saved;
    return {
      // Version 3 brought these kinds.
      hidden: Array.isArray(saved.hidden) ? (version < 3 ? [...new Set([...saved.hidden, ...LATER])] : saved.hidden) : first.hidden,
      forced: Array.isArray(saved.forced) ? saved.forced : first.forced,
      // Before version 2 this was kept without anybody having chosen it.
      cover: version >= 2 && saved.cover && saved.cover in COVERS ? saved.cover : first.cover,
      onlyMissing: saved.onlyMissing === true,
      panel: saved.panel !== false,
    };
  } catch {
    return first;
  }
};

/** A place in the address: metres east and north, the zoom, and a waypoint. */
export type MapLink = Pose & { pin: boolean; relief: boolean; voxels: boolean };
export const readMapLink = (params: URLSearchParams): MapLink | null => {
  const [x, z, zoom = 8] = (params.get("map") ?? "").split(",").map(Number);
  const relief = params.has("3d"), voxels = HAS_VOXELS && params.has("voxels");
  if (![x, z, zoom].every(Number.isFinite) || !params.get("map")) return relief || voxels ? { x: WORLD / 2, v: WORLD / 2, zoom: 0, pin: false, relief, voxels } : null;
  return { x, v: WORLD - z, zoom, pin: params.has("pin"), relief, voxels };
};
const mapLink = (x: number, v: number, zoom: number, pin: boolean, relief: boolean) =>
  `${location.origin}/?map=${Math.round(x)},${Math.round(WORLD - v)},${Number(zoom.toFixed(1))}${pin ? "&pin" : ""}${relief ? "&3d" : ""}`;

/** In the voxel world the keys can only lead back out of it. */
const VOXELS_ONLY = (leave: () => void): MapHandle => {
  const none = () => {};
  return { zoom: none, search: none, recenter: none, panel: none, people: none, locate: none, relief: none, walk: none, voxels: leave, back: () => (leave(), true) };
};

/** Close enough to a waypoint to mean it. */
const isMarked = (waypoint: { x: number; v: number } | null, at: { x: number; v: number }) => !!waypoint && Math.hypot(waypoint.x - at.x, waypoint.v - at.v) < 24;

/** What lies on top where places crowd: the altars and spires, then what the game marks. */
const depth = ({ layer }: Spot) => (layer.fixed ? 1 : -GROUPS.indexOf(layer.group));

type View = { kind: "home" } | { kind: "layer"; layer: Layer; region: number } | { kind: "region"; region: number } | { kind: "people" } | { kind: "hunt"; item: number; off: readonly SourceId[] };
const HOME: View = { kind: "home" };
const ROWS = 120;
const BEST = 40;
const NEAR = 8;
const PEOPLE: readonly LayerId[] = ["altar", "spire", "npc", "folk"];
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
const percent = (share: number, locale: string) => share.toLocaleString(locale, { style: "percent", maximumFractionDigits: share > 0 && share < 0.1 ? 1 : 0 });
/** Of something rare it should not say that there is none, nor of a good chance that it is certain. */
const odds = (chance: number, locale: string) => {
  const least = chance > 0 && chance < 0.1;
  return `${least ? "<" : ""}${percent(Math.min(least ? 0.001 : chance / 100, chance < 99.95 ? 0.99 : 1), locale)}`;
};

/** One cell of the marker sheet. */
const Mark = ({ layer }: { layer: Layer }) => {
  if (layer.icon === undefined) return <span className="mark is-text">Aa</span>;
  const cell = `${(layer.icon % 10) * (100 / 9)}% ${Math.floor(layer.icon / 10) * (100 / (ICON_ROWS - 1))}%`;
  return <span className="mark" data-disc={layer.disc?.toLowerCase()}><i style={layer.disc ? { maskPosition: cell } : { backgroundPosition: cell }} /></span>;
};

export type MapHandle = { zoom: (direction: 1 | -1) => void; search: () => void; recenter: () => void; panel: () => void; people: () => void; back: () => boolean; locate: () => void; relief: () => void; voxels: () => void; walk: () => void };

type Props = {
  ref?: Ref<MapHandle>;
  t: T;
  locale: string;
  items: Items | null;
  paused: boolean;
  link: MapLink | null;
  onFile: (file: File) => void;
  onClose: () => void;
  toast: (text: string) => void;
};

export const WorldMap = ({ ref, t, locale, items, paused, link, onFile, onClose, toast }: Props) => {
  const world = useWorld(locale, () => toast(t("mapError")));
  const details = useDetails(locale, !!world, () => toast(t("mapError")));
  const progress = useProgress();
  const flame = useStore((s) => s.flameLevel);
  const [{ hidden, forced, cover, onlyMissing, panel }, setSettings] = useState(readSettings);
  const [view, setView] = useState<View>(HOME);
  const [selected, setSelected] = useState<Spot | null>(null);
  const [hovered, setHovered] = useState<Spot | null>(null);
  const [opened, setOpened] = useState<number | null>(null);
  const [waypoint, setWaypoint] = useState<{ x: number; v: number } | null>(link?.pin ? { x: link.x, v: link.v } : null);
  const [menu, setMenu] = useState<MenuSpot | null>(null);
  const [query, setQuery] = useState("");
  const from = useSources(world, () => toast(t("mapError")));
  // The squares of what is looked for, by where they come from.
  const [fields, setFields] = useState<{ item: number; gather?: Cells; vein?: Cells } | null>(null);
  const [failed, setFailed] = useState(false);
  const back = useRef<HTMLCanvasElement>(null), front = useRef<HTMLCanvasElement>(null);
  const side = useRef<HTMLElement>(null), scroll = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null);
  const tip = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null), readout = useRef<HTMLParagraphElement>(null);
  const stage = useRef<MapStage | ReliefStage | null>(null);
  // The same places over a flat map, or over the land itself.
  const [relief, setRelief] = useState(link?.relief ?? false);
  const [walking, setWalking] = useState(false);
  // Or the game's own voxels, over a map that waits below.
  const [voxels, setVoxels] = useState<{ at: { x: number; v: number } | null } | null>(link?.voxels ? { at: link.zoom ? placeOf(link) : null } : null);
  const eye = useRef<() => { x: number; v: number } | null>(() => null);
  const still = paused || !!voxels;
  const [hour, setHour] = useState(16.8);
  const stay = useRef<Pose | null>(link?.zoom ? link : null);
  const searchId = useId();

  const change = (patch: Partial<Settings>) =>
    setSettings((old) => {
      const next = { ...old, ...patch };
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...next, version: SETTINGS_VERSION }));
      } catch {
        // Nowhere to keep it; it holds for this visit.
      }
      return next;
    });
  const layerName = (layer: Layer) => world?.layerName(layer) || t(`layer_${layer.id}` as TextKey);
  const spotName = (spot: Spot) => spot.name || layerName(spot.layer);

  const status = useMemo(() => judge(progress), [progress]);
  const fog = progress.character?.fog ?? null;
  const shares = useMemo(() => (world && fog ? explored(fog, world.land) : null), [world, fog]);
  // The altars someone built join the one everybody starts at.
  const altars = useMemo((): Spot[] => {
    const layer = world?.layers.find((one) => one.id === "altar");
    return !world || !layer ? [] : (progress.world?.altars ?? []).map(({ x, z, y }, i) => ({
      id: world.spots.length + i, layer, x, v: WORLD - z, y, name: "", found: [], done: [], items: [], region: world.land.regionAt(x, WORLD - z),
    }));
  }, [world, progress.world]);
  const byLayer = useMemo(() => new Map(world?.layers.map((layer) => [layer.id, layer.id === "altar" ? [...world.at(layer.id), ...altars] : world.at(layer.id)])), [world, altars]);
  const tallies = useMemo(() => (status ? new Map([...byLayer].map(([id, spots]) => [id, tally(spots, status)])) : null), [byLayer, status]);
  const total = useMemo(() => [...(tallies?.values() ?? [])].reduce<Tally>((sum, one) => ({ have: sum.have + one.have, of: sum.of + one.of }), { have: 0, of: 0 }), [tallies]);

  // Ordinary enemies and animals only matter for what they drop: they come up when an item is looked for.
  const listed = useMemo(() => (world?.layers ?? []).filter((layer) => layer.group !== "foes"), [world]);
  const shownSet = useMemo(() => new Set(listed.map((layer) => layer.id).filter((id) => !hidden.includes(id))), [listed, hidden]);
  // Kinds with nothing left to get, or that no save tells about, drop out with the rest until one is asked for.
  const spent = useMemo(
    () => new Set(onlyMissing && status ? [...byLayer].flatMap(([id, spots]) => (!forced.includes(id) && !spots.some((one) => isLeft(one, status)) ? [id] : [])) : []),
    [onlyMissing, status, byLayer, forced],
  );
  const isOn = (id: LayerId) => shownSet.has(id) && !spent.has(id);
  const show = (ids: readonly LayerId[]) => change({ hidden: listed.map((layer) => layer.id).filter((id) => !ids.includes(id)) });
  const beforeAlone = useRef<Pick<Settings, "hidden" | "forced"> | null>(null);
  const [inset, setInset] = useState({ top: 0, right: 0, bottom: 0 });
  const hunted = view.kind === "hunt" ? view.item : null, off = view.kind === "hunt" ? view.off : null;
  const quarry = useMemo(() => (hunted !== null && from ? from.sources.of(hunted) : null), [hunted, from]);
  const chanceAt = useMemo(() => new Map(quarry?.finds.map((find) => [find.spot.id, find.chance])), [quarry]);
  const only = useMemo(() => (quarry && off ? new Set(quarry.finds.filter((find) => !off.includes(find.spot.layer.id)).map((find) => find.spot.id)) : null), [quarry, off]);
  const yields = useMemo(() => {
    if (!quarry || !off) return null;
    const { gather, vein } = fields?.item === quarry.item ? fields : {};
    const all = [!off.includes("gather") && gather, !off.includes("vein") && vein, !off.includes("crate") && quarry.crates].filter((cells) => !!cells);
    return all.length ? blend(all) : null;
  }, [quarry, off, fields]);
  const layered = useMemo(() => (world ? [...world.spots, ...altars].sort((a, b) => depth(a) - depth(b)) : []), [world, altars]);
  const scene: Scene = useMemo(
    () => ({ spots: layered, only, regions: world ? [...world.regions, ...(world.halls ? [{ id: 0, ...world.halls }] : [])] : [], shown: shownSet, onlyMissing: onlyMissing && !!status, forced: new Set(forced), status, selected, waypoint, fog, cover: COVERS[cover], flame, yields, inset }),
    [world, layered, only, shownSet, onlyMissing, forced, status, selected, waypoint, fog, cover, flame, yields, inset],
  );

  // The card of the place in question stays beside it while the map moves.
  const spot = selected ?? hovered;
  const detail = useMemo(() => (spot && details ? details.of(spot) : null), [spot, details]);
  const around = useMemo(() => (selected && world && !isCrowd(selected.layer) ? closeBy(world.spots, selected).slice(0, NEAR) : []), [selected, world]);
  useEffect(() => {
    setOpened(null);
    body.current?.scrollTo(0, 0);
  }, [selected]);
  const placeTip = () => {
    const card = tip.current, map = stage.current;
    if (!card || !map || !spot) return;
    const p = map.toScreen(spot.x, spot.v, spot);
    const room = front.current!.getBoundingClientRect();
    // Clear of the key hints, where those are shown.
    const keys = front.current!.parentElement!.querySelector(".legend")?.getBoundingClientRect();
    const floor = Math.min(room.height - inset.bottom, keys?.height ? keys.top - room.top : Infinity);
    card.style.maxHeight = `${Math.round((floor - inset.top - 16) * (room.width < 760 ? 0.75 : 1))}px`;
    const { offsetWidth: width, offsetHeight: height } = card;
    const gap = 44 * (innerHeight / 1440) + 6, { top: roof } = inset;
    const free = room.width - inset.right;
    const left = p.x + gap + width <= free - 8 ? p.x + gap : p.x - gap - width;
    // With no room on either side it goes above or below.
    const beside = p.x + gap + width <= free - 8 || p.x - gap - width >= 8;
    const top = beside ? p.y - height / 3 : p.y + gap + height <= floor - 8 ? p.y + gap : p.y - gap - height;
    card.style.transform = `translate(${Math.round(Math.max(8, Math.min(free - width - 8, beside ? left : p.x - width / 2)))}px, ${Math.round(Math.max(8, Math.min(floor - height - 8, top) - roof))}px)`;
    card.style.visibility = p.x < -40 || p.y < roof - 40 || p.x > free + 40 || p.y > room.height - inset.bottom + 40 ? "hidden" : "visible";
  };
  useLayoutEffect(placeTip);

  /** Puts the waypoint here, or takes it away again. */
  const markSpot = (at: { x: number; v: number }) => {
    setWaypoint((old) => (isMarked(old, at) ? null : at));
    void play("select");
  };
  const events = useRef({ placeTip, spotName });
  events.current = { placeTip, spotName };
  const worldRef = useRef(world);
  worldRef.current = world;
  useEffect(() => {
    let map: MapStage | ReliefStage;
    try {
      const on = {
        onHover: (next: Spot | null) => {
          setHovered(next);
          if (next) void play("hover");
        },
        onPick: (next: Spot | null) => {
          setSelected(next);
          if (next) void play("click");
        },
        onWaypoint: markSpot,
        onMenu: (at: { x: number; v: number }, client: { left: number; top: number }) => {
          setHovered(null);
          setMenu({ ...at, ...client });
          void play("click");
        },
        onPoint: (at: { x: number; v: number } | null) => {
          const land = worldRef.current?.land;
          if (!readout.current) return;
          if (!at || !land?.inside(at.x, at.v)) return void (readout.current.textContent = "");
          const level = land.shroudAt(at.x, at.v);
          readout.current.textContent = [worldRef.current!.regionName(land.regionAt(at.x, at.v)), `${Math.round(at.x)}, ${Math.round(WORLD - at.v)}`, `${Math.round(land.heightAt(at.x, at.v))} m`, level && `${worldRef.current!.say("shroud")} ${level > 10 ? "☠" : level}`].filter(Boolean).join("  ·  ");
        },
        onMove: () => events.current.placeTip(),
        onZoom: (direction: 1 | -1) => void play(direction > 0 ? "zoomIn" : "zoomOut"),
        onWalk: setWalking,
      };
      map = new (relief ? ReliefStage : MapStage)(back.current!, front.current!, scene, on);
    } catch (reason) {
      console.error(reason);
      setFailed(true);
      return;
    }
    stage.current = map;
    map.resize();
    map.paused = still;
    if (stay.current) map.go(stay.current, true);
    if (world) map.setArt(world.art);
    if (map instanceof MapStage) map.load().catch(() => toast(t("mapError")));
    else front.current!.focus({ preventScroll: true });
    const resize = () => {
      const box = side.current?.getBoundingClientRect();
      const room = front.current!.getBoundingClientRect();
      const below = !!box && box.width > room.width * 0.8;
      setInset({ top: Math.max(0, front.current!.parentElement!.getBoundingClientRect().top - room.top), right: !box || below ? 0 : Math.max(0, room.right - box.left), bottom: below ? Math.max(0, room.bottom - box.top) : 0 });
      map.resize();
    };
    const watch = new ResizeObserver(resize);
    watch.observe(front.current!);
    sizer.current = resize;
    return () => {
      watch.disconnect();
      if (map.placed) stay.current = map.pose;
      setWalking(false);
      setHovered(null);
      stage.current = null;
      map.dispose();
    };
  }, [relief]);
  useEffect(() => {
    if (stage.current instanceof ReliefStage) stage.current.setHour(hour);
  }, [relief, hour]);
  useEffect(() => {
    if (world && stage.current instanceof ReliefStage) stage.current.load(world.land).catch(() => toast(t("mapError")));
  }, [relief, world?.land]);
  const sizer = useRef(() => {});
  useLayoutEffect(() => sizer.current(), [panel]);
  useEffect(() => stage.current?.set(scene), [scene]);
  useEffect(() => void (stage.current && (stage.current.paused = still)), [still]);
  useEffect(() => {
    if (world) stage.current?.setArt(world.art);
  }, [world]);
  useEffect(() => void scroll.current?.scrollTo(0, 0), [view]);
  useEffect(() => {
    if (hunted === null) setSelected((old) => (old?.layer.group === "foes" ? null : old));
  }, [hunted]);
  // The names are the same places in another language.
  useEffect(() => {
    setSelected((old) => old && (world?.spots[old.id] ?? old));
    setHovered(null);
  }, [world]);
  useEffect(() => {
    if (!quarry) return;
    let current = true;
    const has = (id: SourceId) => quarry.sources.some((source) => source.id === id);
    Promise.all([has("gather") ? loadYield(quarry.item) : undefined, has("vein") ? loadVein(quarry.item) : undefined]).then(
      ([gather, vein]) => current && setFields({ item: quarry.item, gather, vein }),
      () => current && toast(t("mapError")),
    );
    return () => void (current = false);
  }, [quarry]);

  const flyTo = (next: Spot) => {
    if (view.kind === "hunt") {
      if (!only?.has(next.id)) setView(HOME);
    } else if (!shownSet.has(next.layer.id)) change({ hidden: hidden.filter((id) => id !== next.layer.id) });
    setSelected(next);
    setHovered(null);
    stage.current?.go({ x: next.x, v: next.v, zoom: Math.max(stage.current.pose.zoom, isCrowd(next.layer) ? 8 : 5) });
    void play("click");
  };
  /** Shows only where this can be found. */
  const hunt = (item: number) => {
    void play("click");
    setSelected(null);
    setHovered(null);
    setView({ kind: "hunt", item, off: [] });
    stage.current?.overview();
  };
  const copyLink = (x: number, v: number) =>
    void navigator.clipboard.writeText(mapLink(x, v, stage.current?.pose.zoom ?? 8, true, relief)).then(() => toast(t("mapLinkCopied")), () => toast(t("mapLinkNotCopied")));

  const openPeople = () => {
    void play("click");
    change({ panel: true });
    setView(view.kind === "people" ? HOME : { kind: "people" });
  };

  const switchRelief = () => {
    void play("click");
    setFailed(false);
    setRelief(!relief);
  };
  const enterVoxels = (at: { x: number; v: number } | null) => {
    void play("select");
    setHovered(null);
    setVoxels({ at });
  };
  const leaveVoxels = () => {
    void play("back");
    const at = eye.current();
    setVoxels(null);
    if (at) stage.current?.go({ ...at, zoom: Math.max(6, stage.current.pose.zoom) }, true);
    front.current?.focus({ preventScroll: true });
  };
  const switchVoxels = () => {
    if (voxels) leaveVoxels();
    else if (HAS_VOXELS) enterVoxels(stage.current ? placeOf(stage.current.pose) : null);
  };
  const walk = () => {
    if (!(stage.current instanceof ReliefStage)) return;
    void play("select");
    stage.current.walk(!stage.current.walking);
    front.current!.focus({ preventScroll: true });
  };

  useImperativeHandle(ref, () => voxels ? VOXELS_ONLY(leaveVoxels) : ({
    relief: switchRelief,
    voxels: switchVoxels,
    walk,
    zoom: (direction) => {
      stage.current?.zoom(direction > 0 ? 1.6 : 1 / 1.6);
      void play(direction > 0 ? "zoomIn" : "zoomOut");
    },
    search: () => {
      change({ panel: true });
      setView(HOME);
      setTimeout(() => search.current?.focus());
    },
    recenter: () => stage.current?.overview(),
    panel: () => change({ panel: !panel }),
    people: openPeople,
    locate: () => waypoint && stage.current?.go({ ...waypoint, zoom: Math.max(6, stage.current.pose.zoom) }),
    back: () => {
      if (walking) walk();
      else if (opened !== null) setOpened(null);
      else if (selected) setSelected(null);
      else if (view.kind !== "home") setView(HOME);
      else return false;
      return true;
    },
  }), [panel, waypoint, selected, opened, view, relief, walking, voxels]);

  // ---- the panel

  const found = useMemo(() => {
    const wanted = plain(query.trim());
    if (!world || wanted.length < 2) return null;
    const seen = new Set<string>();
    const spots = world.spots.filter((one) => {
      const key = `${one.layer.id} ${one.name}`;
      if (!one.name || seen.has(key) || !plain(one.name).includes(wanted)) return false;
      seen.add(key);
      return true;
    });
    const first = (name: string) => (plain(name).startsWith(wanted) ? 0 : 1);
    return {
      spots: spots.sort((a, b) => first(a.name) - first(b.name) || a.name.localeCompare(b.name, locale)).slice(0, 60),
      items: items && from ? [...from.sources.items].map((id) => [id, items.name(id)] as const).filter(([, name]) => plain(name).includes(wanted))
        .sort(([, a], [, b]) => first(a) - first(b) || a.localeCompare(b, locale)).slice(0, 40).map(([id]) => from.sources.of(id)) : [],
    };
  }, [query, world, items, from, locale]);

  const toggle = (layer: Layer) => {
    void play("click");
    const { id } = layer;
    if (isOn(id)) change({ hidden: [...hidden, id], forced: forced.filter((one) => one !== id) });
    else change({ hidden: hidden.filter((one) => one !== id), forced: spent.has(id) ? [...forced, id] : forced });
    if (selected?.layer.id === layer.id) setSelected(null);
  };
  // Shows one kind by itself, and a second time everything that was there before.
  const isolate = (layer: Layer) => {
    void play("select");
    if (shownSet.size === 1 && isOn(layer.id)) change(beforeAlone.current ?? { hidden: [], forced: [] });
    else {
      if (shownSet.size > 1) beforeAlone.current = { hidden, forced };
      show([layer.id]);
      if (spent.has(layer.id)) change({ forced: [...forced, layer.id] });
      if (selected && selected.layer.id !== layer.id) setSelected(null);
    }
  };
  const count = ({ have, of }: Tally, all: number) =>
    of ? <b data-full={have === of || undefined}>{have}<small>/{of}</small></b> : <b>{all.toLocaleString(locale)}</b>;
  const layerRow = (layer: Layer, region = 0) => {
    const spots = (byLayer.get(layer.id) ?? []).filter((one) => !region || one.region === region);
    if (!spots.length) return null;
    const sum = region ? (status ? tally(spots, status) : null) : tallies?.get(layer.id);
    return (
      <li key={layer.id} data-off={!isOn(layer.id) || undefined} onContextMenu={(e) => { e.preventDefault(); isolate(layer); }}>
        <button type="button" className="layer" aria-pressed={isOn(layer.id)} onClick={() => toggle(layer)}>
          <Mark layer={layer} />
          <span>{layerName(layer)}</span>
        </button>
        <button type="button" className="layer-open" aria-label={`${layerName(layer)}: ${t("mapList")}`} onClick={() => { void play("click"); setView({ kind: "layer", layer, region }); }}>
          {count(sum ?? { have: 0, of: 0 }, spots.length)} <i>›</i>
        </button>
      </li>
    );
  };
  const sourceName = (id: SourceId) => (id === "gather" ? t("mapGather") : id === "vein" ? t("huntVeins") : id === "crate" ? t("huntCrates") : layerName(world!.layers.find((l) => l.id === id)!));
  /** The levels of those at a place, and how many there are. */
  const crowd = (one: Spot) => {
    const { levels, here = 0 } = (isCrowd(one.layer) && details?.of(one)) || {};
    return [levels && `${world!.say("level")} ${levels[0]}${levels[1] > levels[0] ? `–${levels[1]}` : ""}`, here > 1 && t("infoHere", { count: `~${here}` })].filter(Boolean).join(" · ");
  };
  const STATUS: Record<string, TextKey> = { done: "statusDone", found: "statusFound", missing: "statusMissing", open: "statusOpen" };
  const spotRow = (one: Spot, place = true, note = crowd(one), end: ReactNode = null) => {
    const s = status?.(one);
    return (
      <li key={one.id}>
        <button type="button" aria-pressed={one === selected} data-status={s} onClick={() => flyTo(one)}>
          <Mark layer={one.layer} />
          <span>
            {spotName(one)}
            <small>{[note, place && world?.placeOf(one), items ? one.items.map(items.name).filter((name) => name !== one.name).join(", ") : ""].filter(Boolean).join(" · ")}</small>
          </span>
          {end}
          {s === "done" && <i className="icon icon-checkmark" role="img" aria-label={t("statusDone")} />}
          {s === "found" && <em>{t("statusFound")}</em>}
        </button>
      </li>
    );
  };

  const head = (title: ReactNode) => (
    <div className="panel-head">
      <button type="button" className="text-button" onClick={() => { void play("back"); setView(view.kind === "layer" && view.region ? { kind: "region", region: view.region } : HOME); }}>‹ {t("back")}</button>
      <h3>{title}</h3>
    </div>
  );
  const load = (again: boolean) => <LoadSave t={t} map again={again} onFile={onFile} onCopied={() => toast(t("saveCopied"))} />;

  const home = world && (
    <>
      <section className="map-search" role="search">
        <label className="sr-only" htmlFor={searchId}>{t("mapSearch")}</label>
        <input ref={search} id={searchId} value={query} placeholder={t("mapSearch")} autoComplete="off" spellCheck={false} onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              if (query) setQuery("");
              else e.currentTarget.blur();
            } else if (e.key === "Enter" && found) {
              if (found.items.length) hunt(found.items[0].item);
              else if (found.spots.length) flyTo(found.spots[0]);
            } else return;
            e.preventDefault();
            e.stopPropagation();
          }} />
      </section>
      {found ? (
        <section className="choices">
          {found.items.length > 0 && (
            <>
              <h3>{t("mapItems")}</h3>
              <ul>{found.items.map(({ item, sources }) => (
                <li key={item}>
                  <button type="button" onClick={() => hunt(item)}>
                    <span className="tile" data-rarity={items!.rarity({ id: item })}><Picture items={items!} id={item} /></span>
                    <span>{items!.name(item)}<small>{[...sources.slice(0, 3).map(({ id }) => sourceName(id)), sources.length > 3 && `+${sources.length - 3}`].filter(Boolean).join(", ")}</small></span>
                  </button>
                </li>
              ))}</ul>
            </>
          )}
          {found.spots.length > 0 && <><h3>{t("mapPlaces")}</h3><ul className="spots">{found.spots.map((one) => spotRow(one))}</ul></>}
          {!found.items.length && !found.spots.length && <p className="quiet">{t("noMatches")}</p>}
        </section>
      ) : (
        <>
          {status ? (
            <section className="map-progress">
              {shares && <p className="big-share"><b>{percent(shares.get(0) ?? 0, locale)}</b> <span>{t("mapExplored")}</span></p>}
              {shares && <meter min={0} max={1} value={shares.get(0) ?? 0} aria-label={t("mapExplored")} />}
              <p>{t("mapFound", { have: total.have.toLocaleString(locale), of: total.of.toLocaleString(locale) })}</p>
              {!progress.world && <p className="quiet">{t("mapAddWorld")}</p>}
              {!progress.character && <p className="quiet">{t("mapAddCharacter")}</p>}
              <label className="check"><input type="checkbox" checked={onlyMissing} onChange={(e) => change({ onlyMissing: e.target.checked, forced: [] })} /> {t("mapOnlyMissing")}</label>
              {onlyMissing && <p className="quiet">{t("mapMissingNote")}</p>}
              {fog && (
                <fieldset className="chips"><legend>{t("mapCover")}</legend>
                  {(Object.keys(COVERS) as Cover[]).map((one) => <button key={one} type="button" aria-pressed={cover === one} onClick={() => change({ cover: one })}>{t(`cover_${one}`)}</button>)}
                </fieldset>
              )}
            </section>
          ) : load(false)}
          <section>
            <h3>{t("mapRegions")}</h3>
            <ul className="regions">
              {world.regions.map((region) => (
                <li key={region.id}>
                  <button type="button" onClick={() => { void play("click"); setView({ kind: "region", region: region.id }); stage.current?.go({ x: region.x, v: region.v, zoom: Math.max(1.3, stage.current.pose.zoom) }); }}>
                    <span>{region.name}</span>
                    {shares && <><meter min={0} max={1} value={shares.get(region.id) ?? 0} aria-hidden /><b>{percent(shares.get(region.id) ?? 0, locale)}</b></>}
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <section>
            <div className="layer-tools">
              <button type="button" className="text-button" onClick={() => change({ hidden: [] })}>{t("mapShowAll")}</button>
              <button type="button" className="text-button" onClick={() => show([])}>{t("mapHideAll")}</button>
              <button type="button" className="text-button" onClick={() => show(MAIN)}>{t("mapDefault")}</button>
            </div>
            <p className="quiet for-mouse layer-hint"><img src="/game/mouse_hint_rmb.webp" alt="" /> {t("mapIsolate")}</p>
            {GROUPS.filter((group) => group !== "foes").map((group) => (
              <div key={group} className="layer-group">
                <h3>{t(`group_${group}`)}</h3>
                <ul className="layers">{listed.filter((l) => l.group === group).map((l) => layerRow(l))}</ul>
              </div>
            ))}
            {items && from && (
              <div className="layer-group">
                <h3>{t("huntVeins")}</h3>
                <ul className="ores">{[...from.ores].sort((a, b) => items.name(a).localeCompare(items.name(b), locale)).map((id) => (
                  <li key={id}><button type="button" onClick={() => hunt(id)}><span><Picture items={items} id={id} /></span>{items.name(id)}</button></li>
                ))}</ul>
              </div>
            )}
          </section>
          {status && <>{load(true)}<section><button type="button" className="text-button" onClick={() => { forgetProgress(); setSelected(null); }}>{t("mapForget")}</button></section></>}
        </>
      )}
    </>
  );

  const hunting = view.kind === "hunt" && world && items && quarry && (() => {
    const finds = quarry.finds.filter(({ spot: one }) => only?.has(one.id) && !(onlyMissing && status?.(one) === "done"));
    return (
      <>
        {head(items.name(quarry.item))}
        <section className="hunt choices">
          <p className="hunt-item"><span className="tile" data-rarity={items.rarity({ id: quarry.item })}><Picture items={items} id={quarry.item} /></span>{items.about(quarry.item)}</p>
          <ul className="layers">
            {quarry.sources.map(({ id, count: many, best }) => {
              const on = !view.off.includes(id), layer = world.layers.find((l) => l.id === id);
              return (
                <li key={id} data-off={!on || undefined}>
                  <button type="button" className="layer" aria-pressed={on} onClick={() => { void play("click"); setView({ ...view, off: on ? [...view.off, id] : view.off.filter((one) => one !== id) }); }}>
                    {layer ? <Mark layer={layer} /> : <span className="mark is-squares" />}
                    <span>{sourceName(id)}{best !== null && best < 99.95 && <small>{t("huntUpTo", { chance: odds(best, locale) })}</small>}</span>
                    <b>{many.toLocaleString(locale)}</b>
                  </button>
                </li>
              );
            })}
          </ul>
          {quarry.sources.some(({ id }) => id === "vein") && <p className="quiet">{t("huntDepth")}</p>}
          <button type="button" className="text-button" onClick={() => { void play("back"); setView(HOME); }}>{t("huntEnd")}</button>
        </section>
        {finds.length > 0 && (
          <section className="choices">
            <h3>{t("huntBest")}</h3>
            {finds.some(({ chance }) => chance === null || chance < 99.95) && <p className="quiet">{t("huntNote")}</p>}
            <ul className="spots">{finds.slice(0, BEST).map(({ spot: one, chance }) => spotRow(one, true, crowd(one), chance !== null && <b>{odds(chance, locale)}</b>))}</ul>
            {finds.length > BEST && <p className="quiet">{t("huntRest", { count: (finds.length - BEST).toLocaleString(locale) })}</p>}
          </section>
        )}
      </>
    );
  })();

  return (
    <section className="map" aria-label={t("world")} data-panel={panel || undefined} data-relief={relief || undefined} data-voxels={voxels ? "" : undefined} style={{ "--icons": `url("${mapUrl("icons.webp")}")` } as CSSProperties}>
      <canvas key={relief ? "land" : "flat"} ref={back} className="map-ground" />
      <canvas key={relief ? "over land" : "over flat"} ref={front} className="map-front" tabIndex={0} role="application" aria-label={t(relief ? "reliefHelp" : "mapHelp")} />
      <div className="map-edge" />
      {voxels && <Voxels at={voxels.at} t={t} onLeave={leaveVoxels} eye={eye} />}
      {voxels && <div className="map-leave"><button type="button" className="hint" onClick={leaveVoxels}><Key>4</Key> {t(relief ? "mapRelief" : "mapFlat")}</button></div>}
      {!world && !failed && <p className="map-wait">{t("mapLoading")}</p>}
      {failed && <p className="map-wait">{t("glError")}</p>}
      {world && (
        <dl className="map-stats">
          <div>
            <dt>{world.say("flame")}</dt>
            <dd>
              {world.say("level")} {flame}
              <span className="step">
                <button type="button" aria-label={`${world.say("flame")} −`} onClick={() => updateSettings({ flameLevel: clampFlameLevel(getState().flameLevel - 1) })}>−</button>
                <button type="button" aria-label={`${world.say("flame")} +`} onClick={() => updateSettings({ flameLevel: clampFlameLevel(getState().flameLevel + 1) })}>+</button>
              </span>
            </dd>
          </div>
          {progress.world?.altars && <div><dt>{world.say("altars")}</dt><dd>{altars.length}/{world.altarLimit[progress.world.flame ?? flame]}</dd></div>}
          {tallies && <div><dt>{layerName(world.layers.find((l) => l.id === "npc")!)}</dt><dd>{tallies.get("npc")!.have}/{tallies.get("npc")!.of}</dd></div>}
          {shares && <div><dt>{t("mapExplored")}</dt><dd>{percent(shares.get(0) ?? 0, locale)}</dd></div>}
        </dl>
      )}
      <p ref={readout} className="map-readout" aria-hidden />
      {spot && world && (
        <div ref={tip} className="map-tip" data-pinned={selected ? "" : undefined} data-wide={opened !== null || spot.items.length > 0 || !!detail?.loot.length || !!detail?.own.length || !!detail?.pages.length || !!detail?.fish.length || undefined} role={selected ? "dialog" : "tooltip"} aria-label={spotName(spot)}>
          <header><Mark layer={spot.layer} /><div><h2>{spotName(spot)}</h2><p>{[spotName(spot) !== layerName(spot.layer) && layerName(spot.layer), !isCrowd(spot.layer) && detail?.levels && `${world.say("level")} ${detail.levels[0]}`, crowd(spot), world.placeOf(spot)].filter(Boolean).join(" · ")}</p></div>{selected && <button type="button" className="tip-close" aria-label={t("close")} onClick={() => { void play("back"); setSelected(null); setHovered(null); }}>×</button>}</header>
          {hunted !== null && items && chanceAt.has(spot.id) && <p className="place-lock"><span><Picture items={items} id={hunted} /></span>{items.name(hunted)}{chanceAt.get(spot.id) !== null && <b>{odds(chanceAt.get(spot.id)!, locale)}</b>}</p>}
          {status && (spot.layer.group !== "foes" && spot.layer.group !== "way") && <p className="spot-status" data-status={status(spot)}>{t(STATUS[status(spot)])}</p>}
          {(() => {
            const level = world.land.shroudAt(spot.x, spot.v);
            return level > flame && level <= 10 ? <p className="spot-warn">{t("mapTooDeadly", { level })}</p> : null;
          })()}
          <div ref={body} className="place-body">
            <PlaceCard onHunt={(id) => hunt(id)} spot={spot} detail={detail} items={items} full={!!selected} opened={selected && opened} locale={locale} t={t} onItem={(id) => { void play(id === null ? "back" : "click"); setOpened(id); body.current?.scrollTo(0, 0); }}
              near={around.length > 0 && (
                <section className="choices"><h3>{t("infoNear")}</h3><ul className="spots">{around.map(({ spot: one, far }) => spotRow(one, false, `${Math.round(far)} m`))}</ul></section>
              )} />
          </div>
          {selected && (
            <div className="chips">
              <button type="button" onClick={() => copyLink(spot.x, spot.v)}>{t("mapCopyLink")}</button>
              <button type="button" onClick={() => setWaypoint({ x: spot.x, v: spot.v })}>{t("mapSetWaypoint")}</button>
            </div>
          )}
        </div>
      )}
      {world && (
        <button type="button" className="map-people hint" aria-pressed={panel && view.kind === "people"} onClick={openPeople}>
          <Key>1</Key> <span>{world.say("people")}</span>
          <span className="map-people-marks" aria-hidden>{PEOPLE.map((id) => <Mark key={id} layer={world.layers.find((l) => l.id === id)!} />)}</span>
        </button>
      )}
      <button type="button" className="map-filter hint" aria-expanded={panel} onClick={() => { void play("click"); change({ panel: !panel }); }}>
        <Key>2</Key> <span>{world?.say("filter") ?? ""}</span>
        <small>{hunted !== null && items ? t("huntOnly", { item: items.name(hunted) }) : t("mapHidden", { count: listed.length - shownSet.size })}</small>
      </button>
      <div className="map-modes">
        <button type="button" className="hint" aria-pressed={relief} onClick={switchRelief}><Key>3</Key> {t(relief ? "mapFlat" : "mapRelief")}</button>
        {HAS_VOXELS && <button type="button" className="hint" aria-pressed={false} onClick={switchVoxels}><Key>4</Key> {t("mapVoxels")}</button>}
        {relief && !failed && <button type="button" className="hint" aria-pressed={walking} onClick={walk}><Key>G</Key> {t(walking ? "mapFly" : "mapWalk")}</button>}
        {relief && !failed && <label className="map-hour"><span>{t("mapHour")}</span><input type="range" min={0} max={24} step={0.1} value={hour} aria-valuetext={`${Math.floor(hour) % 24}:00`} onChange={(e) => setHour(Number(e.target.value))} /></label>}
      </div>
      {walking && <button type="button" className="map-march" onContextMenu={(e) => e.preventDefault()} onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); (stage.current as ReliefStage).march(true); }}
        onPointerUp={() => (stage.current as ReliefStage | null)?.march(false)} onPointerCancel={() => (stage.current as ReliefStage | null)?.march(false)}>{t("mapForward")}</button>}
      {panel && (
        <aside ref={side} className="map-side gear">
          <div className="gold-panel">
            <div className="gold-scroll" ref={scroll} tabIndex={-1}>
              {view.kind === "home" || !world ? home : view.kind === "hunt" ? hunting : view.kind === "region" ? (
                <>
                  {head(world.regionName(view.region))}
                  {shares && <section className="map-progress"><p className="big-share"><b>{percent(shares.get(view.region) ?? 0, locale)}</b> <span>{t("mapExplored")}</span></p><meter min={0} max={1} value={shares.get(view.region) ?? 0} aria-label={t("mapExplored")} /></section>}
                  <section><ul className="layers">{listed.map((l) => layerRow(l, view.region))}</ul></section>
                </>
              ) : view.kind === "people" ? (
                <>
                  {head(world.say("people"))}
                  {PEOPLE.map((id) => {
                    const layer = world.layers.find((l) => l.id === id)!;
                    return <section key={id} className="choices"><h3>{layerName(layer)}</h3><ul className="spots">{inOrder(byLayer.get(id)!, status, world).map((one) => spotRow(one))}</ul></section>;
                  })}
                </>
              ) : (
                <LayerList key={`${view.layer.id} ${view.region}`} crowded={view.layer.group === "way"} title={head} t={t} world={world} name={layerName(view.layer)} region={view.region}
                  spots={inOrder((byLayer.get(view.layer.id) ?? []).filter((one) => !view.region || one.region === view.region), status, world)}
                  sum={status ? tally((byLayer.get(view.layer.id) ?? []).filter((one) => !view.region || one.region === view.region), status) : null}
                  hides={onlyMissing && status && !forced.includes(view.layer.id) ? (one) => !isLeft(one, status) : null} row={spotRow} />
              )}
            </div>
          </div>
        </aside>
      )}
      {menu && (
        <MapMenu key={`${menu.left} ${menu.top}`} at={menu} marked={isMarked(waypoint, menu)} t={t} onWaypoint={() => markSpot({ x: menu.x, v: menu.v })} onVoxels={HAS_VOXELS ? () => enterVoxels({ x: menu.x, v: menu.v }) : null}
          onClose={(done) => { setMenu(null); if (done) front.current?.focus({ preventScroll: true }); }} />
      )}
      <div className="legend">
        {waypoint ? (
          <>
            <button type="button" className="hint" onClick={() => stage.current?.go({ ...waypoint, zoom: Math.max(6, stage.current.pose.zoom) })}><Key>L</Key> {t("mapLocate")}</button>
            <button type="button" className="hint" onClick={() => copyLink(waypoint.x, waypoint.v)}>{t("mapCopyLink")}</button>
          </>
        ) : <span className="hint for-mouse"><img src="/game/mouse_hint_rmb.webp" alt="" /> {t("mapSetWaypoint")}</span>}
        <button type="button" className="hint" onClick={() => stage.current?.overview()}><Key>C</Key> {world?.say("recenter") ?? ""}</button>
        {relief && <span className="hint for-mouse">{t(walking ? "mapWalkKeys" : "mapFlyKeys")}</span>}
        {!walking && <span className="hint for-mouse">
          <button type="button" aria-label={`${t("zoom")} −`} onClick={() => stage.current?.zoom(1 / 1.6)}><img src="/game/mouse_hint_wheel_down.webp" alt="" /></button>
          <button type="button" aria-label={`${t("zoom")} +`} onClick={() => stage.current?.zoom(1.6)}><img src="/game/mouse_hint_wheel_up.webp" alt="" /></button>
          {t("zoom")}
        </span>}
        <button type="button" className="hint" onClick={onClose}><Key>ESC</Key> {t("close")}</button>
      </div>
    </section>
  );
};

const LayerList = ({ crowded, title, t, world, name, region, spots, sum, hides, row }: {
  /** Nothing a save would be expected to know. */
  crowded: boolean;
  title: (title: ReactNode) => ReactNode;
  t: T;
  world: World;
  name: string;
  region: number;
  spots: readonly Spot[];
  sum: Tally | null;
  /** Left out of the list, unless that leaves nothing. */
  hides: ((spot: Spot) => boolean) | null;
  row: (spot: Spot, place?: boolean) => ReactNode;
}) => {
  const [most, setMost] = useState(ROWS);
  const listed = hides && sum?.of ? spots.filter((one) => !hides(one)) : spots;
  return (
    <>
      {title(name)}
      <section className="choices">
        <p>{[region && world.regionName(region), sum?.of ? t("mapFound", { have: sum.have, of: sum.of }) : t(crowded ? "huntPlaces" : "mapUntracked", { count: spots.length.toLocaleString(document.documentElement.lang || "en") })].filter(Boolean).join(" · ")}</p>
        <ul className="spots">{listed.slice(0, most).map((one) => row(one, !region))}</ul>
        {listed.length > most && <button type="button" className="text-button" onClick={() => setMost(most + ROWS)}>{t("moreItems", { count: listed.length - most })}</button>}
      </section>
    </>
  );
};
