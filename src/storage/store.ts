// The world save being looked at, and what has been moved about in it. Kept in
// this browser only, so that a reload does not lose an evening's sorting.
import { useSyncExternalStore } from "react";
import { readWorld, type Chest, type FlameAltar, type Slots } from "./world";

const STEPS = 200;
export type Storage = {
  file: Uint8Array;
  fileName: string;
  /** When the file was saved. */
  date: number;
  chests: readonly Chest[];
  altars: readonly FlameAltar[];
  /** What is in each chest now, and before each change. */
  contents: readonly Slots[];
  past: readonly (readonly Slots[])[];
  future: readonly (readonly Slots[])[];
};
type Kept = { file: Uint8Array; fileName: string; date: number; contents: readonly Slots[] };

const ROOM = "chests";
const open = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("enshrouded-storage", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(ROOM);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
const ask = async (mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest) => {
  const db = await open();
  try {
    return await new Promise<unknown>((resolve, reject) => {
      const request = act(db.transaction(ROOM, mode).objectStore(ROOM));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
};

let state: Storage | null = null;
let started = false;
const listeners = new Set<() => void>();
const set = (next: Storage | null) => {
  state = next;
  listeners.forEach((listener) => listener());
};
// Private windows may refuse storage; it all still works this visit.
const keep = () => {
  const kept: Kept | null = state && { file: state.file, fileName: state.fileName, date: state.date, contents: state.contents };
  void ask("readwrite", (s) => (kept ? s.put(kept, "latest") : s.delete("latest"))).catch(() => {});
};

const start = (file: Uint8Array, fileName: string, date: number, contents?: readonly Slots[]) => {
  const { chests, altars } = readWorld(file);
  const now = chests.map((chest) => chest.slots);
  // What was kept only fits the chests it was made for.
  const fits = contents?.length === now.length && contents.every((slots, i) => slots.length === now[i].length);
  // The steps are not kept, but one undo still leads back to the save as it was.
  const changed = fits && JSON.stringify(contents) !== JSON.stringify(now);
  set({ file, fileName, date, chests, altars, contents: changed ? contents : now, past: changed ? [now] : [], future: [] });
};
export const openWorld = (file: Uint8Array, fileName: string, date: number): number => {
  started = true;
  start(file, fileName, date);
  keep();
  return state!.chests.length;
};
export const change = (contents: readonly Slots[] | null): boolean => {
  if (!state || !contents) return false;
  set({ ...state, contents, past: [...state.past, state.contents].slice(-STEPS), future: [] });
  keep();
  return true;
};
export const undo = () => {
  if (!state?.past.length) return;
  set({ ...state, contents: state.past.at(-1)!, past: state.past.slice(0, -1), future: [state.contents, ...state.future] });
  keep();
};
export const redo = () => {
  if (!state?.future.length) return;
  set({ ...state, contents: state.future[0], past: [...state.past, state.contents], future: state.future.slice(1) });
  keep();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  if (!started) {
    started = true;
    void ask("readonly", (s) => s.get("latest")).then((value) => {
      const kept = value as Kept | undefined;
      if (kept && !state) start(kept.file, kept.fileName, kept.date, kept.contents);
    }).catch(() => {});
  }
  return () => void listeners.delete(listener);
};
export const useStorage = (): Storage | null => useSyncExternalStore(subscribe, () => state);
