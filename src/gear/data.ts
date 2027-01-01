// The game's items, loaded when a gear screen or a build with gear needs them.
import { useEffect, useState } from "react";
import { COUNTS_ON_TREE, type Gear, type GearItem, type ItemKind } from "./gear";

/** [text, value (null when unknown), format, signed] */
type Value = [text: number, value: number | null, format: "n" | "p" | "t" | "f", signed: 0 | 1];
type DamageType = "cut" | "pierce" | "blunt" | "fire" | "ice" | "fog" | "lightning" | "poison" | "healing";
type Perk = {
  n: number;
  v?: Value[];
  /** Armour and damage it adds, as a share of the item's. */
  a?: Record<string, number>;
  d?: Partial<Record<DamageType, number>>;
  /** The skill it raises, and by how much. */
  s?: [node: number, levels: number];
};
type Item = {
  n: number;
  r?: number;
  s?: ItemKind;
  /** Weapon class. */
  w?: number;
  c?: "Mage" | "Warrior" | "Ranger";
  i?: number;
  a?: [physical: number, magical: number];
  d?: [factor: number, types: Partial<Record<DamageType, number>>];
  v?: Value[];
  p?: number[];
  l?: [min: number, max: number];
};
type Data = { items: Record<string, Item>; perks: Perk[] };
export type GearText =
  | ItemKind | DamageType | "rarity0" | "rarity1" | "rarity2" | "rarity3" | "rarity4" | "equipped" | "enhancements" | "actionBar"
  | "emptySlot" | "physicalArmor" | "magicalArmor" | "damage" | "level" | "perkNeedsSkill";
type Texts = { ui: Record<GearText, string>; text: string[] };

const cache = new Map<string, Promise<unknown>>();
const load = <T,>(name: string): Promise<T> => {
  let file = cache.get(name);
  if (!file) {
    file = fetch(`/items/${name}.json`).then((r) => {
      if (!r.ok) throw new Error(`Could not load ${name}: ${r.status}`);
      return r.json();
    });
    // A failed load is tried again the next time it is asked for.
    file.catch(() => cache.delete(name));
    cache.set(name, file);
  }
  return file as Promise<T>;
};

const LEVEL_CAP = 55;
const SLOTS_OF_PERKS = 5;
const armorBase = (level: number) => 23 + 15 * level;
const damageBase = (level: number) => 10 * (1 + 0.15 * level);

const number = (value: number, digits: number, locale: string) => value.toLocaleString(locale, { maximumFractionDigits: digits });
const formatValue = ([, value, format, signed]: Value, locale: string): string | null => {
  if (value === null) return null;
  const sign = signed && value >= 0 ? "+" : "";
  if (format === "p") return `${sign}${number(value, 1, locale)}%`;
  if (format === "f") return `${sign}${number(value / 100, 2, locale)}`;
  if (format === "n") return `${sign}${number(value, 1, locale)}`;
  const seconds = value / 1000;
  if (Math.abs(seconds) < 60) return `${sign}${number(seconds, 1, locale)}s`;
  const whole = Math.round(Math.abs(seconds));
  return `${seconds < 0 ? "-" : sign}${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")} min`;
};

export type PerkLine = { text: string; on: boolean; level: number; skill?: { node: string; levels: number } };

export class Items {
  constructor(private data: Data, private texts: Texts, private locale: string) {}

  has = (id: number) => id in this.data.items;
  kind = (id: number): ItemKind | undefined => this.data.items[id]?.s;
  name = (id: number): string => this.texts.text[this.data.items[id]?.n] ?? `#${id}`;
  say = (key: GearText): string => this.texts.ui[key];
  /** What the game writes under the name: the weapon's class, or the slot. */
  type = (id: number): string => {
    const item = this.data.items[id];
    return item?.w !== undefined ? this.texts.text[item.w] : item?.s ? this.say(item.s) : "";
  };
  picture = (id: number): { src: string; glyph: boolean } => {
    const item = this.data.items[id];
    return item?.i !== undefined ? { src: `/items/icon/${item.i}.webp`, glyph: false } : { src: `/items/glyph-${item?.s ?? "other"}.webp`, glyph: true };
  };
  /** How many enhancements an item was found with decides its rarity. */
  rarity = (item: GearItem): number => (item.max ? item.max - 1 : (this.data.items[item.id]?.r ?? 0));

  armor = ({ id, level }: GearItem): [physical: number, magical: number] | null => {
    const share = this.data.items[id]?.a;
    return share && level !== undefined ? [Math.round(armorBase(level) * share[0]), Math.round(armorBase(level) * share[1])] : null;
  };
  /** Before skills and attributes. */
  damage = ({ id, level }: GearItem): { total: number; types: [DamageType, number][] } | null => {
    const d = this.data.items[id]?.d;
    if (!d || level === undefined) return null;
    const base = damageBase(level) * d[0];
    const types = Object.entries(d[1]).map(([type, share]) => [type, Math.floor(base * share)] as [DamageType, number]);
    return { total: Math.floor(types.length ? types.reduce((sum, [, v]) => sum + v, 0) : base), types };
  };
  values = (id: number): { name: string; value: string }[] =>
    (this.data.items[id]?.v ?? []).flatMap((v) => {
      const value = formatValue(v, this.locale);
      return value === null ? [] : [{ name: this.texts.text[v[0]], value }];
    });

  perks = (item: GearItem): PerkLine[] => {
    const entry = this.data.items[item.id];
    const up = item.up ?? 0;
    const first = (item.level ?? 0) - up + 1;
    const count = Math.min(item.max ?? 0, SLOTS_OF_PERKS);
    return (entry?.p ?? []).slice(0, count).flatMap((index, i) => {
      const perk = this.data.perks[index];
      if (!perk) return [];
      // Damage perks have names of their own ("Heavy") that the game never shows.
      const [type] = Object.keys(perk.d ?? {}) as DamageType[];
      const name = type ? this.say(type) : (this.texts.text[perk.n] ?? "");
      const level = first + i;
      const share = Object.values(perk.a ?? perk.d ?? {})[0];
      let text = perk.v?.flatMap((v) => formatValue(v, this.locale) ?? []).map((v) => `${v} `)[0] ?? "";
      if (perk.a && share) text = `+${Math.round(armorBase(level) * share)} `;
      if (perk.d && share) text = `+${number(Math.floor(damageBase(item.level ?? 0) * (entry.d?.[0] ?? 1)) * share, 1, this.locale)} `;
      return [{ text: text + name, on: i < up, level, ...(perk.s ? { skill: { node: String(perk.s[0]), levels: perk.s[1] } } : {}) }];
    });
  };

  /** Everything that fits one of the slots, for choosing by hand. */
  choices = (kinds: readonly ItemKind[]): number[] =>
    Object.keys(this.data.items)
      .map(Number)
      .filter((id) => kinds.includes(this.data.items[id].s!) && (this.data.items[id].p || !["head", "chest", "arms", "legs", "feet", "ring", "shield", "melee", "mid", "ranged"].includes(this.data.items[id].s!)));

  /** An item as good as it gets, for one that was not found yet. */
  finest = (id: number): GearItem => {
    const item = this.data.items[id];
    const perks = Math.min(SLOTS_OF_PERKS, item?.p?.length ?? 0);
    if (!perks || !item?.l) return { id };
    const fixed = item.l[0] === item.l[1];
    return { id, level: Math.min(LEVEL_CAP, item.l[1] + (fixed ? perks : 0)) || undefined, max: perks, up: perks };
  };
}

export type SkillBoost = { node: string; levels: number; from: number; slot: number; on: boolean; need: number; max: number };
/** Skills that worn gear raises, with the ones an enhancement away. */
export const skillBoosts = (gear: Gear, items: Items): SkillBoost[] =>
  Object.entries(gear).flatMap(([slot, item]) =>
    items.perks(item).flatMap((perk, i) =>
      perk.skill && COUNTS_ON_TREE.has(Number(slot)) ? [{ ...perk.skill, from: item.id, slot: Number(slot), on: perk.on, need: i + 1, max: item.max ?? 0 }] : [],
    ),
  );
export const bonusLevels = (boosts: readonly SkillBoost[]): Record<string, number> => {
  const bonus: Record<string, number> = {};
  for (const { node, levels, on } of boosts) if (on) bonus[node] = (bonus[node] ?? 0) + levels;
  return bonus;
};

export const loadItems = async (locale: string): Promise<Items> => {
  const [data, texts] = await Promise.all([load<Data>("data"), load<Texts>(locale)]);
  return new Items(data, texts, locale);
};

export const useItems = (locale: string, wanted: boolean, onError: () => void): Items | null => {
  const [items, setItems] = useState<Items | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    loadItems(locale)
      .then((loaded) => current && setItems(loaded))
      .catch(() => current && onError());
    return () => void (current = false);
  }, [locale, wanted]);
  return items;
};
