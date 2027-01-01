// How much of Embervale a save has seen. A character remembers the map it
// uncovered and what it found; the world remembers what was done in it.
// Kept in this browser only.
import { useSyncExternalStore } from "react";
import { readBlock, SaveError } from "../gear/save";
import { GRID, type Land, type Spot, type World } from "./data";

const FOG_HEAD = 13;
const MOST_KNOWN = 1_000_000;

/** One byte for each 8 m square from the north-west: 0 is covered, 255 clear. */
export type Fog = Uint8Array;
/** A Flame Altar that was built, and how wide the land it claims is. */
export type Altar = { x: number; z: number; y: number; size: number };
type Part = { known: Uint32Array; fog?: Fog; flame?: number; altars?: Altar[] };
export type Progress = { character?: Part; world?: Part };
export type SaveKind = "character" | "world";

/** What the game ticked off: a version, how many, their ids, then values. */
export const readKnowledge = (block: Uint8Array): Uint32Array => {
  const view = new DataView(block.buffer, block.byteOffset, block.byteLength);
  const count = block.length >= 8 ? view.getUint32(4, true) : MOST_KNOWN;
  if (count >= MOST_KNOWN || 8 + count * 4 > block.length) throw new SaveError("unreadable");
  return Uint32Array.from({ length: count }, (_, i) => view.getUint32(8 + i * 4, true));
};

// Each base is a block of its own: an id, then the corners of its land in half metres.
const readAltar = (block: Uint8Array): Altar => {
  const view = new DataView(block.buffer, block.byteOffset, block.byteLength);
  const [x0, y0, z0, x1, y1, z1] = Array.from({ length: 6 }, (_, i) => view.getUint32(16 + i * 4, true));
  return { x: Math.round((x0 + x1) / 4), y: Math.round((y0 + y1) / 4), z: Math.round((z0 + z1) / 4), size: (x1 - x0) / 2 };
};
const FLAME_AT = 20;
const MOST_ALTARS = 32;

export const readProgress = (file: Uint8Array): { kind: SaveKind; part: Part } => {
  const block = (name: string) => {
    try {
      return readBlock(file, name);
    } catch (error) {
      throw error instanceof SaveError ? error : new SaveError("unreadable");
    }
  };
  const player = block("player_knowledge");
  if (player) {
    const fog = block("fogofwar");
    if (fog && fog.length !== FOG_HEAD + GRID * GRID) throw new SaveError("unreadable");
    return { kind: "character", part: { known: readKnowledge(player), ...(fog ? { fog: fog.slice(FOG_HEAD) } : {}) } };
  }
  const world = block("world_knowledge");
  if (world) {
    const altars: Altar[] = [];
    for (let i = 0; i < MOST_ALTARS; i++) {
      const base = block(`base${String(i).padStart(2, "0")}`);
      if (!base || base.length < 40) break;
      altars.push(readAltar(base));
    }
    const other = block("miscellaneous");
    const flame = other && other.length >= FLAME_AT + 4 ? new DataView(other.buffer, other.byteOffset).getUint32(FLAME_AT, true) : 0;
    return { kind: "world", part: { known: readKnowledge(world), altars, ...(flame >= 1 && flame <= 20 ? { flame } : {}) } };
  }
  throw new SaveError("no-character");
};

// ---- kept between visits

const open = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("enshrouded-map", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("progress");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
const store = async (mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest) => {
  const db = await open();
  try {
    return await new Promise<unknown>((resolve, reject) => {
      const request = act(db.transaction("progress", mode).objectStore("progress"));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
};

let progress: Progress = {};
let started = false;
const listeners = new Set<() => void>();
const set = (next: Progress) => {
  progress = next;
  listeners.forEach((listener) => listener());
};
// Private windows may refuse storage; the map still works this visit.
const keep = () => void store("readwrite", (s) => s.put(progress, "latest")).catch(() => {});

export const addSave = (file: Uint8Array): { kind: SaveKind; flame?: number } => {
  const { kind, part } = readProgress(file);
  started = true;
  set({ ...progress, [kind]: part });
  keep();
  return { kind, flame: part.flame };
};
export const forgetProgress = () => {
  set({});
  keep();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  if (!started) {
    started = true;
    void store("readonly", (s) => s.get("latest")).then((saved) => saved && !progress.character && !progress.world && set(saved as Progress), () => {});
  }
  return () => void listeners.delete(listener);
};
export const useProgress = (): Progress => useSyncExternalStore(subscribe, () => progress);

// ---- what it adds up to

/** "open": the save does not say, which the game leaves to the player. */
export type Status = "done" | "found" | "missing" | "open";
export type Statuses = (spot: Spot) => Status;
export const judge = (progress: Progress): Statuses | null => {
  const parts = [progress.character, progress.world].filter((part) => part !== undefined);
  if (!parts.length) return null;
  const known = new Set(parts.flatMap((part) => [...part.known]));
  return ({ found, done }) => {
    if (!found.length && !done.length) return "open";
    if (done.length ? done.every((id) => known.has(id)) : found.some((id) => known.has(id))) return "done";
    // Part of it done is as good as having been there.
    return found.some((id) => known.has(id)) || done.some((id) => known.has(id)) ? "found" : "missing";
  };
};

/**
 * What is left to get. What no save tells about would only be in the way, unless
 * it is the one kind being looked at; the altars stay, to travel by.
 */
export const isLeft = (spot: Spot, status: Statuses, alone = false): boolean => {
  const s = status(spot);
  if (alone) return s !== "done";
  return s === "missing" || s === "found" || spot.layer.id === "altar";
};

export type Tally = { have: number; of: number };
export const tally = (spots: readonly Spot[], status: Statuses): Tally => {
  const count = { have: 0, of: 0 };
  for (const spot of spots) {
    const s = status(spot);
    if (s === "open") continue;
    count.of++;
    if (s === "done") count.have++;
  }
  return count;
};

const CLEAR = 128;
/** The share of land uncovered: of each region, and under 0 of them all. */
export const explored = (fog: Fog, land: Land): Map<number, number> => {
  const seen = new Uint32Array(16), all = new Uint32Array(16);
  for (let i = 0; i < GRID * GRID; i++) {
    const cell = land.region[i];
    const region = cell >> 4;
    if (!(cell & 1) || !region) continue;
    all[region]++;
    all[0]++;
    if (fog[i] < CLEAR) continue;
    seen[region]++;
    seen[0]++;
  }
  return new Map([...all].flatMap((n, region) => (n ? [[region, seen[region] / n]] : [])));
};

/** What is left of a layer, the undone first, then by region. */
export const inOrder = (spots: readonly Spot[], status: Statuses | null, world: World): Spot[] => {
  const rank: Record<Status, number> = { missing: 0, found: 1, open: 2, done: 3 };
  const of = new Map(spots.map((spot) => [spot, status ? rank[status(spot)] : 0]));
  return [...spots].sort((a, b) => of.get(a)! - of.get(b)! || a.region - b.region || a.name.localeCompare(b.name) || world.land.heightAt(a.x, a.v) - world.land.heightAt(b.x, b.v));
};
