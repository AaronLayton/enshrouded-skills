// The world map's places, loaded when the map is opened. Positions are metres
// from the north-west corner: x to the east, v to the south.
import { useEffect, useMemo, useState } from "react";

export const WORLD = 10240;
/** The marker sheet is ten wide and this many high. */
export const ICON_ROWS = 7;
export type Group = "flame" | "dungeon" | "place" | "find" | "loot" | "foes" | "way";
export const GROUPS: readonly Group[] = ["flame", "dungeon", "place", "find", "loot", "foes", "way"];
/** So many of these that only a closer look shows more than dots. */
export const isCrowd = ({ group }: Layer): boolean => group === "loot" || group === "foes" || group === "way";
export type LayerId =
  | "altar" | "spire" | "shrine" | "sanctum" | "night" | "obelisk" | "forge" | "balefire" | "travel"
  | "root" | "halls" | "vault" | "dungeon" | "lair" | "tomb"
  | "village" | "camp" | "enemy" | "farm" | "mine" | "cave" | "area" | "quest"
  | "boss" | "npc" | "folk" | "lore" | "gear" | "gold" | "collect" | "palette" | "pet"
  | "chestgold" | "chestsilver" | "chestwood" | "fish"
  | "fell" | "scavenger" | "vukah" | "drak" | "hollow" | "ancient" | "wildlife"
  | "respawn" | "updraft" | "jump" | "grapple" | "well" | "fire" | "puzzle";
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
  /** The same without steps between the squares. */
  smoothAt = (x: number, v: number): number => {
    const a = Math.min(GRID - 1.001, Math.max(0, x / CELL - 0.5)), b = Math.min(GRID - 1.001, Math.max(0, v / CELL - 0.5));
    const i = Math.floor(a), k = Math.floor(b), f = a - i, g = b - k, at = k * GRID + i, h = this.height;
    return ((h[at] * (1 - f) + h[at + 1] * f) * (1 - g) + (h[at + GRID] * (1 - f) + h[at + GRID + 1] * f) * g) / 16;
  };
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
type Facts = { level?: number; table?: number; lock?: [item: number, amount: number]; amounts?: Record<string, number>; read?: [book: number, title: number, text: number][]; fish?: number[]; carried?: 1; levels?: [min: number, max: number]; here?: number; foes?: [table: number, count: number][]; night?: 1 };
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
  /** The lowest and the highest here. */
  levels?: [min: number, max: number];
  /** How many enemies or animals, and whether they only come out at night. */
  here: number;
  night: boolean;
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
    const { level, table, lock, amounts, read = [], fish = [], carried, levels = level ? [level, level] : undefined, here = 0, foes = [], night } = this.data.spots[id] ?? {};
    const { items, tables, about } = this.data;
    const { own = [], pools = [] } = foes.length ? this.perHead(foes) : (tables[table ?? -1] ?? {});
    const stack = ([i, chance, min, max]: Stack): Chance => ({ item: items[i], chance, min, max });
    const ids = (list: number[] = []) => list.map((i) => items[i]);
    return {
      levels,
      here,
      night: !!night,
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
  /** What one of a mixed group leaves behind, taken together. */
  private perHead(foes: [table: number, count: number][]): Table {
    const here = foes.reduce((sum, [, count]) => sum + count, 0);
    const sum = new Map<number, Stack>(), extra = new Map<string, Pool>();
    for (const [table, count] of foes) {
      for (const [item, chance, min, max] of this.data.tables[table]?.own ?? []) {
        const old = sum.get(item) ?? [item, 0, min, max];
        sum.set(item, [item, old[1] + (chance * count) / here, Math.min(old[2], min), Math.max(old[3], max)]);
      }
      for (const pool of this.data.tables[table]?.pools ?? []) {
        const key = JSON.stringify([pool.n, pool.gear, pool.goods]);
        extra.set(key, { ...pool, chance: (extra.get(key)?.chance ?? 0) + ((pool.chance ?? 100) * count) / here });
      }
    }
    return { own: [...sum.values()].sort((a, b) => b[1] - a[1]), pools: [...extra.values()] };
  }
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

// ---- where an item comes from

export const YIELD_GRID = 640;
/** How many of something in each 16 m square, or how likely it is there. */
export type Cells = ReadonlyMap<number, number>;
const numbers = (bytes: Uint8Array) => {
  let at = 0;
  return {
    more: () => at < bytes.length,
    next: () => {
      let value = 0, shift = 0, byte;
      do {
        byte = bytes[at++];
        value += (byte & 127) * 2 ** shift;
        shift += 7;
      } while (byte & 128);
      return value;
    },
  };
};
export const readYield = (bytes: Uint8Array): Cells => {
  const { more, next } = numbers(bytes);
  const cells = new Map<number, number>();
  for (let cell = 0; more(); ) {
    cell += next();
    cells.set(cell, next());
  }
  return cells;
};
/** Where the barrels and crates of each sort stand. */
export const readCrates = (bytes: Uint8Array): Cells[] => {
  const { more, next } = numbers(bytes);
  const all: Cells[] = [];
  while (more()) {
    const cells = new Map<number, number>();
    for (let left = next(), cell = 0; left; left--) {
      cell += next();
      cells.set(cell, next());
    }
    all.push(cells);
  }
  return all;
};
/** How much of each thing there is to gather, and in how many squares its veins are. */
export type Gathered = { gather: Record<string, number>; veins: Record<string, number> };
export type Crates = { items: number[]; tables: number[][]; cells: Cells[] };

/** What grows or lies in the open, is in the ground, and is in barrels and crates; the rest are kinds of places. */
export type SourceId = LayerId | "gather" | "vein" | "crate";
export type Source = { id: SourceId; count: number; /** The best chance in percent, if that is known. */ best: number | null };
/** The chance is to get at least one, in percent. Null: it can be there, nobody knows how likely. */
export type Find = { spot: Spot; chance: number | null };
export type Quarry = { item: number; sources: Source[]; finds: Find[]; crates: Cells | null };

/** The chance of at least one of each thing in a chest or on an enemy. */
const odds = ({ own = [], pools = [] }: Table): Map<number, number | null> => {
  const all = new Map<number, number | null>();
  const add = (item: number, chance: number) => all.set(item, 100 - ((100 - (all.get(item) ?? 0)) * (100 - chance)) / 100);
  for (const { gear = [], rarer = [] } of pools) for (const item of [...gear, ...rarer]) all.set(item, null);
  for (const [item, chance] of own) add(item, chance);
  for (const { n: [least, most], chance = 100, goods = [] } of pools)
    for (const [item, share] of goods) {
      let none = 0;
      for (let n = least; n <= most; n++) none += (1 - share / 100) ** n / (most - least + 1);
      add(item, chance * (1 - none));
    }
  return all;
};

export class Sources {
  private tables: Map<number, number | null>[];
  private tablesOf = new Map<number, number[]>();
  private spotsOf = new Map<number, number[]>();
  private itemsAt = new Map<number, number[]>();
  constructor(private world: World, private data: DetailsData, private gathered: Gathered, private crates: Crates) {
    const push = (map: Map<number, number[]>, key: number, value: number) => void (map.get(key)?.push(value) ?? map.set(key, [value]));
    this.tables = data.tables.map(odds);
    this.tables.forEach((table, i) => [...table.keys()].forEach((item) => push(this.tablesOf, data.items[item], i)));
    for (const { id, layer, items } of world.spots) {
      const { table, foes = [], fish = [] } = data.spots[id] ?? {};
      // A person to bring home is not something to loot.
      if (layer.id !== "npc" && layer.id !== "folk") for (const item of items) push(this.itemsAt, item, id);
      for (const item of fish) push(this.itemsAt, data.items[item], id);
      for (const one of new Set([...foes.map(([one]) => one), table ?? -1])) if (one >= 0) push(this.spotsOf, one, id);
    }
  }
  /** Everything that can be got somewhere on the map. */
  get items(): Set<number> {
    return new Set([...this.tablesOf.keys(), ...this.itemsAt.keys(), ...Object.keys(this.gathered.gather).map(Number), ...Object.keys(this.gathered.veins).map(Number), ...this.crates.items]);
  }
  private chance(id: number, index: number): number | null {
    const { table = -1, foes } = this.data.spots[id];
    if (!foes) return this.tables[table].get(index) ?? null;
    const here = foes.reduce((sum, [, count]) => sum + count, 0);
    const each = foes.reduce((sum, [one, count]) => sum + ((this.tables[one]?.get(index) ?? 0) * count) / here, 0) / 100;
    // Only among the gear that one of them may carry.
    if (!each) return null;
    return 100 * (1 - (1 - Math.min(1, each)) ** here);
  }
  of = (item: number): Quarry => {
    const { spots } = this.world;
    const index = this.data.items.indexOf(item);
    const chances = new Map<number, number | null>();
    for (const table of this.tablesOf.get(item) ?? []) for (const id of this.spotsOf.get(table) ?? []) if (!chances.has(id)) chances.set(id, this.chance(id, index));
    // Fish come as they like; what lies there lies there.
    for (const id of this.itemsAt.get(item) ?? []) chances.set(id, spots[id].layer.id === "fish" ? null : 100);
    const finds = [...chances].map(([id, chance]) => ({ spot: spots[id], chance })).sort((a, b) => (b.chance ?? 0) - (a.chance ?? 0) || a.spot.region - b.spot.region || a.spot.id - b.spot.id);

    const sources = new Map<SourceId, Source>();
    for (const { spot: { layer }, chance } of finds) {
      // The best comes first.
      const source = sources.get(layer.id) ?? { id: layer.id, count: 0, best: chance };
      source.count++;
      sources.set(layer.id, source);
    }
    const { gather, veins } = this.gathered;
    if (gather[item]) sources.set("gather", { id: "gather", count: gather[item], best: null });
    if (veins[item]) sources.set("vein", { id: "vein", count: veins[item], best: null });

    const inCrates = this.crates.items.indexOf(item);
    const cells = new Map<number, number>();
    let count = 0, best = 0;
    if (inCrates >= 0) this.crates.tables.forEach((table, i) => {
      for (let k = 0; k < table.length; k += 2) {
        if (table[k] !== inCrates) continue;
        best = Math.max(best, table[k + 1]);
        for (const [cell, n] of this.crates.cells[i]) {
          count += n;
          cells.set(cell, (cells.get(cell) ?? 0) + n * table[k + 1]);
        }
      }
    });
    if (count) sources.set("crate", { id: "crate", count, best });
    return { item, sources: [...sources.values()], finds, crates: count ? cells : null };
  };
}

const loadNumbers = async (file: string) => new Uint8Array(await (await fetchOk(file)).arrayBuffer());
export const loadYield = (item: number) => once(`yield ${item}`, async () => readYield(await loadNumbers(`res/${item}.bin`)));
export const loadVein = (item: number) => once(`vein ${item}`, async () => readYield(await loadNumbers(`vein/${item}.bin`)));
const loadGathered = () => json<Gathered>("res.json");
const loadCrates = () => once("crates", async (): Promise<Crates> => {
  const [data, bytes] = await Promise.all([json<Omit<Crates, "cells">>("drops.json"), loadNumbers("drops.bin")]);
  return { ...data, cells: readCrates(bytes) };
});
/** Everything there is to find, and the veins in the ground. */
export const useSources = (world: World | null, onError: () => void): { sources: Sources; ores: number[] } | null => {
  const [parts, setParts] = useState<[DetailsData, Gathered, Crates] | null>(null);
  const wanted = !!world;
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    Promise.all([json<DetailsData>("lore/data.json"), loadGathered(), loadCrates()]).then((loaded) => current && setParts(loaded), () => current && onError());
    return () => void (current = false);
  }, [wanted]);
  return useMemo(() => world && parts && { sources: new Sources(world, ...parts), ores: Object.keys(parts[1].veins).map(Number) }, [world, parts]);
};

/** Several kinds of squares in one picture, each as bright as the next. */
export const blend = (all: readonly Cells[]): Cells => {
  const sum = new Map<number, number>();
  for (const cells of all) {
    // Common things would flood the map, so the brightest is a busy square, not the busiest.
    const sorted = [...cells.values()].sort((a, b) => a - b);
    const most = sorted[Math.floor(sorted.length * 0.95)] || 1;
    for (const [cell, n] of cells) sum.set(cell, Math.max(sum.get(cell) ?? 0, Math.min(1, n / most)));
  }
  return sum;
};
