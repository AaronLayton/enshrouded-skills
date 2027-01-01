// Builds kept in this browser, each as the link that opens it.
import { useSyncExternalStore } from "react";

export type SavedBuild = { name: string; link: string };
const KEY = "enshrouded-builds";
const LIMIT = 60;

const read = (): SavedBuild[] => {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((b) => b && typeof b.name === "string" && typeof b.link === "string") : [];
  } catch {
    return [];
  }
};
let builds = typeof localStorage === "undefined" ? [] : read();
const listeners = new Set<() => void>();
const set = (next: SavedBuild[]): boolean => {
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    return false;
  }
  builds = next;
  listeners.forEach((listener) => listener());
  return true;
};

/** A build saved under a name already there takes its place. */
export const keepBuild = (build: SavedBuild) => set([build, ...builds.filter((b) => b.name !== build.name)].slice(0, LIMIT));
export const dropBuild = (name: string) => set(builds.filter((b) => b.name !== name));
export const useBuilds = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => builds,
  );
