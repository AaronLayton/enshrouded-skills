// The world map's places, loaded when the map is opened. Positions are metres
// from the north-west corner: x to the east, v to the south.
import { useEffect, useState } from "react";

export const WORLD = 10240;
export type Group = "flame" | "dungeon" | "place" | "find" | "loot";
export const GROUPS: readonly Group[] = ["flame", "dungeon", "place", "find", "loot"];
export type LayerId =
  | "altar" | "spire" | "shrine" | "sanctum" | "night" | "obelisk" | "forge" | "balefire" | "travel"
  | "root" | "halls" | "vault" | "dungeon" | "lair" | "tomb"
  | "village" | "camp" | "enemy" | "farm" | "mine" | "cave" | "area" | "quest"
  | "boss" | "npc" | "folk" | "lore" | "gear" | "gold" | "collect" | "palette" | "pet"
  | "chestgold" | "chestsilver" | "chestwood" | "fish";
export type Layer = {
  id: LayerId;
  group: Group;
  count: number;
  /** What the game calls these, when it has a word for them. */
  name?: number;
  /** Cells of the icon sheet: the marker, and how it looks before it is found. */
  icon?: number;
  muted?: number;
  /** The colour behind an icon the game's own map does not have. */
  disc?: string;
  dot?: string;
  /** Zoom steps (0 is closest) past which the game shows a dot, or nothing. */
  small?: number;
  hide?: number;
  /** As large from afar as from close by. */
  fixed?: boolean;
  /** How large it is against the others. */
  size?: number;
};
type Row = [layer: number, x: number, z: number, y: number, name: number, found?: number[], done?: number[], items?: number[]];
type Word = "people" | "filter" | "recenter" | "completed" | "resources" | "flame" | "level" | "search" | "shroud" | "altars";
type Data = {
  altars: number[];
  art: string[];
  layers: Layer[];
  regions: Record<string, number>;
  halls: [x0: number, z0: number, x1: number, z1: number, name: number][];
  words: Record<Word, number>;
  points: Row[];
};

export type Spot = {
  id: number;
  layer: Layer;
  x: number;
  v: number;
  /** Metres above the bottom of the world. */
  y: number;
  /** Empty when the game has no name for it. */
  name: string;
  /** What a save knows once it was seen, and once everything in it is done. */
  found: readonly number[];
  done: readonly number[];
  items: readonly number[];
  region: number;
};
export type Region = { id: number; name: string; x: number; v: number };

const NONE: readonly number[] = [];
const cache = new Map<string, Promise<unknown>>();
const once = <T,>(key: string, load: () => Promise<T>): Promise<T> => {
  let value = cache.get(key);
  if (!value) {
    value = load();
    value.catch(() => cache.delete(key));
    cache.set(key, value);
  }
  return value as Promise<T>;
};
export const mapUrl = (file: string) => `/map/${file}?v=${__MAP__}`;
const fetchOk = async (file: string) => {
  const r = await fetch(mapUrl(file));
  if (!r.ok) throw new Error(`Could not load ${file}: ${r.status}`);
  return r;
};
const json = <T,>(file: string) => once(file, async () => (await fetchOk(file)).json() as Promise<T>);

/** A picture as it was written: no colour management, nothing multiplied. */
export const readPicture = async (file: string) => createImageBitmap(await (await fetchOk(file)).blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
export const picture = (file: string) => once(`picture ${file}`, () => readPicture(file));

export const GRID = 1280;
const CELL = WORLD / GRID;
/** Which land is where, how high it is, and how deadly its shroud. */
export class Land {
  /** Region number × 16, plus 1 inside the world. */
  readonly region = new Uint8Array(GRID * GRID);
  private height = new Uint16Array(GRID * GRID);
  private shroud = new Uint8Array(GRID * GRID);
  constructor(base: Uint8ClampedArray, zone: Uint8ClampedArray) {
    for (let i = 0; i < GRID * GRID; i++) {
      this.height[i] = base[i * 4] * 256 + base[i * 4 + 1];
      this.region[i] = base[i * 4 + 2];
      this.shroud[i] = Math.round(zone[i * 4 + 1] / 15);
    }
  }
  private at = (x: number, v: number) => (x < 0 || v < 0 || x >= WORLD || v >= WORLD ? -1 : Math.floor(v / CELL) * GRID + Math.floor(x / CELL));
  regionAt = (x: number, v: number): number => this.region[this.at(x, v)] >> 4;
  inside = (x: number, v: number): boolean => (this.region[this.at(x, v)] & 1) === 1;
  heightAt = (x: number, v: number): number => (this.height[this.at(x, v)] ?? 0) / 16;
  shroudAt = (x: number, v: number): number => this.shroud[this.at(x, v)] ?? 0;
}

const readPixels = (image: ImageBitmap) => {
  const canvas = new OffscreenCanvas(GRID, GRID);
  const pen = canvas.getContext("2d", { willReadFrequently: true })!;
  pen.imageSmoothingEnabled = false;
  pen.drawImage(image, 0, 0, GRID, GRID);
  return pen.getImageData(0, 0, GRID, GRID).data;
};
const loadLand = () => once("land", async () => {
  const [base, zone] = await Promise.all([picture("base.webp"), picture("zone.webp")]);
  return new Land(readPixels(base), readPixels(zone));
});

export class World {
  readonly art: readonly string[];
  readonly layers: Layer[];
  readonly spots: Spot[];
  readonly regions: Region[];
  /** Big dungeons lie off the edge of the land, where the map has no regions. */
  readonly halls: { name: string; x: number; v: number } | null;
  /** How many altars each Flame level allows. */
  readonly altarLimit: readonly number[];
  private words: Data["words"];
  private rooms: Data["halls"];
  constructor(data: Data, private text: string[], readonly land: Land) {
    this.altarLimit = data.altars;
    this.words = data.words;
    this.rooms = data.halls;
    this.art = data.art;
    this.layers = data.layers;
    this.spots = data.points.map(([layer, x, z, y, name, found = NONE, done = NONE, items = NONE], id) => ({
      id, layer: data.layers[layer], x, v: WORLD - z, y, name: text[name] ?? "", found, done, items, region: land.regionAt(x, WORLD - z),
    }));
    this.regions = Object.entries(data.regions).map(([id, name]) => ({ id: Number(id), name: text[name], ...middle(land, Number(id)) }));
    const [first] = data.halls;
    const span = (from: 0 | 1) => (Math.min(...data.halls.map((h) => h[from])) + Math.max(...data.halls.map((h) => h[from + 2]))) / 2;
    this.halls = first ? { name: text[first[4]], x: span(0), v: WORLD - span(1) } : null;
  }
  say = (word: Word): string => this.text[this.words[word]];
  layerName = (layer: Layer): string => this.text[layer.name ?? -1] ?? "";
  regionName = (id: number): string => this.regions.find((r) => r.id === id)?.name ?? "";
  /** The region a place is in, or the dungeon. */
  placeOf = ({ region, x, v }: Spot): string => {
    if (region) return this.regionName(region);
    const room = this.rooms.find(([x0, z0, x1, z1]) => x >= x0 && x <= x1 && WORLD - v >= z0 && WORLD - v <= z1);
    return room ? this.text[room[4]] : "";
  };
  at = (layer: LayerId): Spot[] => this.spots.filter((spot) => spot.layer.id === layer);
}

/** The average place of a region, for its name and for flying to it. */
const middle = (land: Land, id: number): { x: number; v: number } => {
  let n = 0, x = 0, v = 0;
  for (let i = 0; i < GRID * GRID; i += 3) {
    if (land.region[i] !== id * 16 + 1) continue;
    n++;
    x += i % GRID;
    v += Math.floor(i / GRID);
  }
  return n ? { x: (x / n) * CELL, v: (v / n) * CELL } : { x: WORLD / 2, v: WORLD / 2 };
};

export const loadWorld = async (locale: string): Promise<World> => {
  const [data, text, land] = await Promise.all([json<Data>("data.json"), json<string[]>(`${locale}.json`), loadLand()]);
  return new World(data, text, land);
};

export const useWorld = (locale: string, onError: () => void): World | null => {
  const [world, setWorld] = useState<World | null>(null);
  useEffect(() => {
    let current = true;
    loadWorld(locale)
      .then((loaded) => current && setWorld(loaded))
      .catch(() => current && onError());
    return () => void (current = false);
  }, [locale]);
  return world;
};

// ---- what a place's card says

type Stack = [item: number, chance: number, min: number, max: number];
type Pool = { n: [min: number, max: number]; chance?: number; r?: number[]; gear?: number[]; rarer?: number[]; goods?: Stack[] };
type Table = { own?: Stack[]; pools?: Pool[] };
type Facts = { level?: number; table?: number; lock?: [item: number, amount: number]; amounts?: Record<string, number>; read?: [book: number, title: number, text: number][]; fish?: number[]; carried?: 1 };
type DetailsData = { about: Partial<Record<LayerId, number[]>>; spots: Record<string, Facts>; items: number[]; tables: Table[] };

export type Page = { book: string; title: string; text: string };
/** How likely in percent, and how many of it. */
export type Chance = { item: number; chance: number; min: number; max: number };
export type Loot = {
  /** How many things are drawn, and how likely that is to happen at all. */
  draws: [min: number, max: number];
  chance: number;
  /** The chance of each rarity in percent, the plainest first. */
  rarities: number[];
  /** What comes up most among its own sort, and what does less. */
  gear: number[];
  rarer: number[];
  goods: Chance[];
};
export type Detail = {
  level?: number;
  /** An enemy has it, so it takes a fight. */
  carried: boolean;
  /** What opens it, and how many of those. */
  lock?: { item: number; amount: number };
  /** What is in there besides what is drawn, each by its own chance. */
  own: Chance[];
  loot: Loot[];
  amount: (item: number) => number;
  fish: number[];
  pages: Page[];
  /** What the game says about all of these. */
  about: string[];
};
export class Details {
  constructor(private data: DetailsData, private text: string[]) {}
  of = ({ id, layer }: Spot): Detail => {
    const { level, table, lock, amounts, read = [], fish = [], carried } = this.data.spots[id] ?? {};
    const { items, tables, about } = this.data;
    const { own = [], pools = [] } = tables[table ?? -1] ?? {};
    const stack = ([i, chance, min, max]: Stack): Chance => ({ item: items[i], chance, min, max });
    const ids = (list: number[] = []) => list.map((i) => items[i]);
    return {
      level,
      carried: !!carried,
      lock: lock && { item: lock[0], amount: lock[1] },
      own: own.map(stack),
      loot: pools.map(({ n, chance = 100, r = [], gear, rarer, goods = [] }) => ({ draws: n, chance, rarities: r, gear: ids(gear), rarer: ids(rarer), goods: goods.map(stack) })),
      amount: (item) => amounts?.[item] ?? 1,
      fish: ids(fish),
      pages: read.map(([book, title, text]) => ({ book: this.text[book] ?? "", title: this.text[title] ?? "", text: this.text[text] ?? "" })),
      about: (about[layer.id] ?? []).map((i) => this.text[i]),
    };
  };
}
export const loadDetails = async (locale: string): Promise<Details> => {
  const [data, text] = await Promise.all([json<DetailsData>("lore/data.json"), json<string[]>(`lore/${locale}.json`)]);
  return new Details(data, text);
};
/** Once there is a map to look at. */
export const useDetails = (locale: string, wanted: boolean, onError: () => void): Details | null => {
  const [details, setDetails] = useState<Details | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    loadDetails(locale)
      .then((loaded) => current && setDetails(loaded))
      .catch(() => current && onError());
    return () => void (current = false);
  }, [locale, wanted]);
  return details;
};

/** What is worth finding around a place, the nearest first. */
export const closeBy = (spots: readonly Spot[], { id, x, v, y }: Spot, reach = 120): { spot: Spot; far: number }[] =>
  spots
    .filter((one) => one.id !== id && (one.layer.group === "find" || one.layer.id === "root" || one.layer.id === "shrine") && Math.abs(one.x - x) < reach && Math.abs(one.v - v) < reach)
    .map((spot) => ({ spot, far: Math.hypot(spot.x - x, spot.v - v, spot.y - y) }))
    .filter(({ far }) => far <= reach)
    .sort((a, b) => a.far - b.far);

/** Everything that can be gathered in the open, and how much of it there is. */
export const loadGathered = () => json<Record<string, number>>("res.json");

export const YIELD_GRID = 640;
/** Where one item grows or lies: how many in each 16 m square. */
export const readYield = (bytes: Uint8Array): Map<number, number> => {
  const cells = new Map<number, number>();
  let at = 0, cell = 0;
  const next = () => {
    let value = 0, shift = 0, byte;
    do {
      byte = bytes[at++];
      value += (byte & 127) * 2 ** shift;
      shift += 7;
    } while (byte & 128);
    return value;
  };
  while (at < bytes.length) {
    cell += next();
    cells.set(cell, next());
  }
  return cells;
};
export const loadYield = (item: number) => once(`yield ${item}`, async () => readYield(new Uint8Array(await (await fetchOk(`res/${item}.bin`)).arrayBuffer())));
