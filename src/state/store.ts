// The build being edited, plus settings. A plain external store: the renderer
// reads it every frame, React subscribes to it.
import { useSyncExternalStore } from "react";
import {
  BIOMES,
  MAX_PLAYER_LEVEL,
  SkillNodes,
  applySkillAction,
  buildToSelection,
  clampFlameLevel,
  getPointsSummary,
  getSelectableSkills,
  isDifferentTreeVersion,
  sanitizeSelection,
  type SkillActionResult,
  type SkillBuild,
  type SkillSelection,
} from "../core";
import type { Person } from "../figure/Figure";
import { readGear, type Gear } from "../gear/gear";
import type { Character, SavedItem } from "../gear/save";
import { inUnlockOrder } from "../share/order";

const ALL_BIOMES = BIOMES.map((b) => b.id);
const STORAGE_KEY = "enshrouded-skills";

export type State = {
  levels: SkillSelection;
  selectable: ReadonlySet<string>;
  playerLevel: number;
  biomes: string[];
  flameLevel: number;
  hardCap: boolean;
  sound: boolean;
  locale: string;
  /** What the build is called, and what it wears and carries. */
  name: string;
  gear: Gear;
  /** Everything a loaded save had, for the backpack and for choosing gear. */
  owned: SavedItem[];
  /** What the loaded character looks like. */
  look: Person | null;
};
type Saved = Partial<Omit<State, "selectable">>;

const NAME_LENGTH = 48;
export const cleanName = (name: string) => name.replace(/\s+/g, " ").trimStart().slice(0, NAME_LENGTH);

const readSaved = (): Saved => {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    return value && typeof value === "object" ? (value as Saved) : {};
  } catch {
    return {};
  }
};

const saved = typeof localStorage === "undefined" ? {} : readSaved();
const levels = sanitizeSelection(saved.levels && typeof saved.levels === "object" ? saved.levels : {}).selection;

let state: State = {
  levels,
  selectable: new Set(getSelectableSkills(levels)),
  playerLevel: Number.isInteger(saved.playerLevel) ? Math.min(MAX_PLAYER_LEVEL, Math.max(1, saved.playerLevel!)) : MAX_PLAYER_LEVEL,
  biomes: Array.isArray(saved.biomes) ? ALL_BIOMES.filter((id) => saved.biomes!.includes(id)) : ALL_BIOMES,
  flameLevel: clampFlameLevel(saved.flameLevel ?? 1),
  hardCap: saved.hardCap !== false,
  sound: saved.sound !== false,
  locale: "en",
  name: typeof saved.name === "string" ? cleanName(saved.name) : "",
  gear: readGear(saved.gear),
  owned: Array.isArray(saved.owned) ? saved.owned.filter((item) => item && Number.isInteger(item.id)) : [],
  look: Array.isArray(saved.look?.colors) ? saved.look : null,
};
export const savedLocale = typeof saved.locale === "string" ? saved.locale : undefined;

// A shared build is only looked at until it is changed, so opening a link
// does not replace the build saved here.
let viewingShared = false;
const listeners = new Set<() => void>();

const save = () => {
  if (viewingShared) return;
  const { selectable: _, ...rest } = state;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rest));
  } catch {
    // Private windows may refuse storage; the build still works this visit.
  }
};

const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  if (patch.levels) state.selectable = new Set(getSelectableSkills(state.levels));
  save();
  listeners.forEach((listener) => listener());
};

export const getState = () => state;
export const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useStore = <T,>(select: (state: State) => T): T => useSyncExternalStore(subscribe, () => select(state));

export const summary = (s: State = state) => getPointsSummary(s.levels, { playerLevel: s.playerLevel, biomes: s.biomes });

/** The budget as links carry it: nothing when it is the maximum. */
export const sharedBudget = (s: State = state) =>
  s.playerLevel === MAX_PLAYER_LEVEL && s.biomes.length === ALL_BIOMES.length ? {} : { playerLevel: s.playerLevel, unlockedBiomes: s.biomes };

const edited = () => {
  viewingShared = false;
  // The address no longer describes this build.
  if (location.search) history.replaceState(null, "", location.pathname);
};

export const previewAction = (id: string, action: "primary" | "secondary"): SkillActionResult =>
  applySkillAction(state.levels, id, action, state.hardCap ? { maxPoints: summary().max } : {});

export const commit = (result: SkillActionResult) => {
  if (!("selection" in result)) return;
  edited();
  set({ levels: result.selection });
};

export const resetBuild = () => {
  edited();
  set({ levels: {} });
};

export type LoadReport = { removed: string[]; disconnected: string[]; clamped: string[]; differentTree: boolean };

type Extras = { shared: boolean; gear?: Gear; name?: string };
export const loadBuild = (build: SkillBuild, { shared, gear = {}, name = "" }: Extras): LoadReport => {
  const { selection, removed, disconnected, clamped } = sanitizeSelection(buildToSelection(build));
  viewingShared = shared;
  const level = build.playerLevel;
  set({
    levels: selection,
    playerLevel: typeof level === "number" && Number.isFinite(level) ? Math.min(MAX_PLAYER_LEVEL, Math.max(1, Math.floor(level))) : MAX_PLAYER_LEVEL,
    biomes: Array.isArray(build.unlockedBiomes) ? ALL_BIOMES.filter((id) => build.unlockedBiomes!.includes(id)) : ALL_BIOMES,
    gear,
    name: cleanName(name),
  });
  return { removed, disconnected, clamped, differentTree: isDifferentTreeVersion(build) };
};

/** A character from a save: skills, level, what it wears and all it owns. */
export const loadCharacter = (character: Character, gear: Gear): LoadReport => {
  const { selection, removed, disconnected, clamped } = sanitizeSelection(character.skills);
  edited();
  set({
    levels: Object.fromEntries(inUnlockOrder(selection, SkillNodes).map((id) => [id, selection[id]])),
    playerLevel: Math.min(MAX_PLAYER_LEVEL, Math.max(1, character.playerLevel)),
    gear,
    owned: character.items,
    look: character.look,
    name: "",
  });
  return { removed, disconnected, clamped, differentTree: character.unknownSkills > 0 };
};

export const setGear = (gear: Gear) => {
  edited();
  set({ gear });
};
export const setName = (name: string) => {
  edited();
  set({ name: cleanName(name) });
};

export const updateSettings = (patch: Partial<Pick<State, "playerLevel" | "biomes" | "flameLevel" | "hardCap" | "sound" | "locale">>) => {
  if ("playerLevel" in patch || "biomes" in patch) edited();
  set(patch);
};
