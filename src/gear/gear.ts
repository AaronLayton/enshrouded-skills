// What a build wears and carries, and how it travels in a link.
import type { SavedItem } from "./save";

export type GearItem = {
  id: number;
  level?: number;
  /** Enhancements the item can take, and how many it has. */
  max?: number;
  up?: number;
};
/** By slot number: the game's own for worn gear, then ours for what is carried. */
export type Gear = Readonly<Record<number, GearItem>>;

export type ItemKind =
  | "head" | "chest" | "arms" | "legs" | "feet" | "ring" | "shield" | "hook" | "glider" | "backpack"
  | "melee" | "mid" | "ranged" | "spell" | "arrow" | "consumable";

export const WORN: readonly { slot: number; kind: ItemKind }[] = [
  { slot: 5, kind: "head" },
  { slot: 6, kind: "chest" },
  { slot: 7, kind: "arms" },
  { slot: 8, kind: "legs" },
  { slot: 9, kind: "feet" },
  { slot: 10, kind: "ring" },
  { slot: 11, kind: "ring" },
  { slot: 12, kind: "shield" },
  { slot: 16, kind: "ranged" },
  { slot: 13, kind: "hook" },
  { slot: 14, kind: "glider" },
  { slot: 15, kind: "backpack" },
];
const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);
export const WEAPON_SLOTS = range(20, 8);
export const SPELL_SLOTS = range(30, 24);
const KINDS = new Map<number, readonly ItemKind[]>([
  ...WORN.map(({ slot, kind }) => [slot, [kind]] as const),
  ...WEAPON_SLOTS.map((slot) => [slot, ["melee", "mid", "ranged"]] as const),
  ...SPELL_SLOTS.map((slot) => [slot, ["spell", "arrow"]] as const),
]);
export const kindsFor = (slot: number): readonly ItemKind[] => KINDS.get(slot) ?? [];

// On the tree the game counts what is worn: armour, rings and the shield.
// Weapons and spells raise a skill too, but only while they are in hand.
export const COUNTS_ON_TREE = new Set([5, 6, 7, 8, 9, 10, 11, 12]);

const plain = ({ id, level, max, up }: GearItem): GearItem => ({
  id,
  ...(level !== undefined ? { level } : {}),
  ...(max !== undefined ? { max, up: up ?? 0 } : {}),
});
export const sameItem = (a: GearItem, b: GearItem) => a.id === b.id && a.level === b.level && a.max === b.max;

/** Puts an item where it belongs: its own slot, or the first free one. */
export const place = (gear: Gear, item: GearItem, kind: ItemKind): Gear => {
  const slots = [...KINDS].filter(([, kinds]) => kinds.includes(kind)).map(([slot]) => slot);
  // Worn gear has one home and is swapped; a carried item goes in a free slot.
  const slot = slots.find((s) => !gear[s]) ?? (kind === "melee" || kind === "mid" || kind === "spell" || kind === "arrow" ? undefined : slots[0]);
  return slot === undefined ? gear : { ...gear, [slot]: plain(item) };
};
export const put = (gear: Gear, slot: number, item: GearItem | null): Gear => {
  const { [slot]: _, ...rest } = gear;
  return item ? { ...rest, [slot]: plain(item) } : rest;
};

/** The gear a saved character has on: worn pieces, weapons at hand, spells. */
export const gearFromSave = (items: readonly SavedItem[], kindOf: (id: number) => ItemKind | undefined): Gear => {
  let gear: Gear = {};
  for (const item of items) if (item.place === "worn" && KINDS.has(item.slot)) gear = put(gear, item.slot, item);
  const held = items.find((item) => item.held && kindOf(item.id) === "ranged");
  if (held) gear = put(gear, 16, held);
  const take = (from: readonly SavedItem[], slots: readonly number[]) => from.slice(0, slots.length).forEach((item, i) => (gear = put(gear, slots[i], item)));
  // The torch is a melee weapon to the game, but never one to build around.
  take(items.filter((i) => i.place === "bar" && !i.held && i.max !== undefined && ["melee", "mid", "ranged"].includes(kindOf(i.id) ?? "")), WEAPON_SLOTS);
  const seen = new Set<number>();
  take(items.filter((i) => i.place !== "worn" && ["spell", "arrow"].includes(kindOf(i.id) ?? "") && !seen.has(i.id) && seen.add(i.id)), SPELL_SLOTS);
  return gear;
};

// A link holds seven bytes for each item: slot, id, level, enhancements. 255
// and 15 stand for "none", as for a glider.
const VERSION = 1;
export const encodeGear = (gear: Gear): string => {
  const entries = Object.entries(gear);
  if (!entries.length) return "";
  const bytes = new Uint8Array(1 + entries.length * 7);
  const view = new DataView(bytes.buffer);
  bytes[0] = VERSION;
  entries.forEach(([slot, item], i) => {
    const at = 1 + i * 7;
    bytes[at] = Number(slot);
    view.setUint32(at + 1, item.id, true);
    bytes[at + 5] = item.level ?? 255;
    bytes[at + 6] = ((item.max ?? 15) << 4) | (item.up ?? 0);
  });
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

/** Null for anything that is not a gear code. */
export const decodeGear = (text: string): Gear | null => {
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
  if (bytes[0] !== VERSION || (bytes.length - 1) % 7) return null;
  const view = new DataView(bytes.buffer);
  const gear: Record<number, GearItem> = {};
  for (let at = 1; at < bytes.length; at += 7) {
    if (!KINDS.has(bytes[at])) continue;
    const max = bytes[at + 6] >> 4;
    gear[bytes[at]] = {
      id: view.getUint32(at + 1, true),
      ...(bytes[at + 5] !== 255 ? { level: bytes[at + 5] } : {}),
      ...(max !== 15 ? { max: Math.min(5, max), up: Math.min(5, max, bytes[at + 6] & 15) } : {}),
    };
  }
  return gear;
};

/** Gear from storage may be anything. */
export const readGear = (value: unknown): Gear => {
  const gear: Record<number, GearItem> = {};
  if (value && typeof value === "object") {
    for (const [slot, item] of Object.entries(value as Record<string, Partial<GearItem> | null>)) {
      if (KINDS.has(Number(slot)) && item && Number.isInteger(item.id)) gear[Number(slot)] = plain(item as GearItem);
    }
  }
  return gear;
};
