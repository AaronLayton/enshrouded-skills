// The game's items, loaded when a gear screen or a build with gear needs them.
import { useEffect, useState } from "react";
import { COUNTS_ON_TREE, type Gear, type GearItem, type ItemKind } from "./gear";

/** [text, value (null when unknown), format, signed] */
type Value = [text: number, value: number | null, format: "n" | "p" | "t" | "f", signed: 0 | 1];
type DamageType = "cut" | "pierce" | "blunt" | "fire" | "ice" | "fog" | "lightning" | "poison" | "healing";
type Perk = {
  n: number;
  /** Its picture, and what the game says it does. */
  i: number;
  t?: number;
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
  c?: ItemClass;
  i?: string;
  /** What the game says about it. */
  t?: number;
  /** How well a shield blocks. */
  b?: number;
  a?: [physical: number, magical: number];
  d?: [factor: number, types: Partial<Record<DamageType, number>>];
  v?: Value[];
  p?: number[];
  l?: [min: number, max: number];
};
export type ItemClass = "Warrior" | "Ranger" | "Mage";
/** What the planner weighs, whatever the language calls it. */
export type StatKey =
  | "hp" | "mana" | "stamina" | "hpRegen" | "manaRegen" | "staminaRegen" | "crit" | "critMelee" | "critRanged" | "critMagic" | "critDamage"
  | "melee" | "ranged" | "magic" | "all" | WeaponKind | "fire" | "ice" | "lightning" | "fog" | "cut" | "blunt" | "pierce"
  | "sometimes" | "leech" | "resist" | "speed";
export type WeaponKind = "oneHanded" | "twoHanded" | "dagger" | "greatsword" | "bow" | "wand" | "staff";
type Data = { items: Record<string, Item>; perks: Perk[]; stats: Record<StatKey, number[]>; weapons: Record<string, WeaponKind> };
/** An item as the planner sees it: everything it does, enhancements included. */
export type Effects = {
  stats: Partial<Record<StatKey, number>>;
  armor: [physical: number, magical: number];
  block: number;
  weapon?: { kind: WeaponKind; damage: number; shares: Partial<Record<DamageType, number>> };
  skills: [node: string, levels: number][];
};
export type GearText =
  | ItemKind | DamageType | "rarity0" | "rarity1" | "rarity2" | "rarity3" | "rarity4" | "equipped" | "enhancements" | "actionBar"
  | "block" | "power" | "backpackExtension" | "rangedPower" | "longRange" | "upgradeAt" | "currentLevel" | "ofBaseDamage" | "currentActionBar"
  | "warrior" | "ranger" | "mage" | "equippable"
  | "emptySlot" | "physicalArmor" | "magicalArmor" | "damage" | "level" | "perkNeedsSkill";
type Texts = { ui: Record<GearText, string>; text: string[] };

const cache = new Map<string, Promise<unknown>>();
const load = <T,>(name: string): Promise<T> => {
  let file = cache.get(name);
  if (!file) {
    file = fetch(`/items/${name}.json?v=${__ITEMS__}`).then((r) => {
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
// Whole numbers only: the game drops the half before it multiplies.
const damageBase = (level: number) => Math.floor(10 + 1.5 * level);

// Checked against one shield in the game, at three of its levels.
const blockBase = (level: number) => armorBase(level) / 4;

const number = (value: number, digits: number, locale: string) => value.toLocaleString(locale, { maximumFractionDigits: digits });
const formatValue = ([, value, format, signed]: Value, locale: string): string | null => {
  // The game lists a few that do nothing, such as "+0 Parry Power".
  if (!value) return null;
  const sign = signed && value >= 0 ? "+" : "";
  if (format === "p") return `${sign}${number(value, 1, locale)}%`;
  if (format === "f") return `${sign}${number(value / 100, 2, locale)}`;
  if (format === "n") return `${sign}${number(value, 1, locale)}`;
  const seconds = value / 1000;
  if (Math.abs(seconds) < 60) return `${sign}${number(seconds, 1, locale)}s`;
  const whole = Math.round(Math.abs(seconds));
  return `${seconds < 0 ? "-" : sign}${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")} min`;
};

export type PerkLine = {
  text: string;
  amount: string;
  name: string;
  note: string;
  picture: string;
  on: boolean;
  /** The item's level with this enhancement, and what that level alone adds. */
  level: number;
  gain: string;
  skill?: { node: string; levels: number };
};
/** One line of what gear adds up to. */
export type Stat = { name: string; value: number; format: Value[2]; signed: 0 | 1 };

export class Items {
  private statOf: ReadonlyMap<number, StatKey>;
  constructor(private data: Data, private texts: Texts, private locale: string) {
    this.statOf = new Map(Object.entries(data.stats).flatMap(([key, texts]) => texts.map((text) => [text, key as StatKey] as const)));
  }

  has = (id: number) => id in this.data.items;
  all = (): number[] => Object.keys(this.data.items).map(Number);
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
  class = (id: number): ItemClass | undefined => this.data.items[id]?.c;
  about = (id: number): string => this.texts.text[this.data.items[id]?.t ?? -1] ?? "";
  /** How many enhancements an item was found with decides its rarity. */
  rarity = (item: GearItem): number => (item.max ? item.max - 1 : (this.data.items[item.id]?.r ?? 0));

  armor = ({ id, level }: GearItem): [physical: number, magical: number] | null => {
    const share = this.data.items[id]?.a;
    return share && level !== undefined ? [Math.round(armorBase(level) * share[0]), Math.round(armorBase(level) * share[1])] : null;
  };
  block = ({ id, level }: GearItem): number | null => {
    const quality = this.data.items[id]?.b;
    return quality && level !== undefined ? Math.round(blockBase(level) * quality) : null;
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

  /** The values that add up over everything worn, enhancements included. */
  stats = (item: GearItem): Stat[] => {
    const entry = this.data.items[item.id];
    const stat = ([text, value, format, signed]: Value): Stat[] => (value === null || !signed ? [] : [{ name: this.texts.text[text], value, format, signed }]);
    const first = (item.level ?? 0) - (item.up ?? 0) + 1;
    return [
      ...(entry?.v ?? []).flatMap(stat),
      ...(entry?.p ?? []).slice(0, item.up ?? 0).flatMap((index, i): Stat[] => {
        const perk = this.data.perks[index];
        if (!perk || perk.s || perk.d) return [];
        const share = Object.values(perk.a ?? {})[0];
        if (share) return [{ name: this.texts.text[perk.n], value: Math.round(armorBase(first + i) * share), format: "n", signed: 1 }];
        return (perk.v ?? []).flatMap(stat);
      }),
    ];
  };
  effects = (item: GearItem): Effects => {
    const entry = this.data.items[item.id];
    const stats: Effects["stats"] = {}, skills: Effects["skills"] = [];
    const armor = this.armor(item) ?? [0, 0], damage = this.damage(item);
    const kind = this.data.weapons[entry?.w ?? -1];
    const shares = new Map<DamageType, number>(damage?.types);
    const add = ([text, value]: Value) => {
      const key = this.statOf.get(text);
      if (!key || !value) return;
      // A speed is the weapon's own, and the last one said is the one that holds.
      stats[key] = key === "speed" ? value : (stats[key] ?? 0) + value;
    };
    entry?.v?.forEach(add);
    const first = (item.level ?? 0) - (item.up ?? 0) + 1;
    (entry?.p ?? []).slice(0, item.up ?? 0).forEach((index, i) => {
      const perk = this.data.perks[index];
      if (!perk) return;
      if (perk.s) skills.push([String(perk.s[0]), perk.s[1]]);
      else if (perk.a) for (const [type, share] of Object.entries(perk.a)) armor[["cut", "pierce", "blunt"].includes(type) ? 0 : 1] += Math.round(armorBase(first + i) * share) / 3;
      else if (perk.d) for (const [type, share] of Object.entries(perk.d) as [DamageType, number][]) shares.set(type, (shares.get(type) ?? 0) + damageBase(item.level ?? 0) * (entry.d?.[0] ?? 1) * share);
      else perk.v?.forEach(add);
    });
    const typed = [...shares.values()].reduce((sum, n) => sum + n, 0);
    const total = damage ? (damage.types.length ? typed : damage.total + typed) : 0;
    return {
      stats, armor, skills, block: this.block(item) ?? 0,
      ...(damage && kind ? { weapon: { kind, damage: total, shares: Object.fromEntries([...shares].map(([type, n]) => [type, n / Math.max(1, total)])) } } : {}),
    };
  };
  show = ({ value, format, signed }: Stat): string => formatValue([0, value, format, signed], this.locale) ?? "";

  /** What a level adds to an item, as the game lists it beside each enhancement. */
  private gain = (item: GearItem, level: number): string => {
    const at = (l: number) => ({ id: item.id, level: l });
    const armor = [this.armor(at(level)), this.armor(at(level - 1))];
    if (armor[0] && armor[1]) return `+${armor[0][0] - armor[1][0]}/+${armor[0][1] - armor[1][1]}`;
    const one = this.block(item) !== null ? this.block : (i: GearItem) => this.damage(i)?.total ?? null;
    const now = one(at(level)), before = one(at(level - 1));
    return now === null || before === null ? "" : `+${now - before}`;
  };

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
      let amount = perk.v?.flatMap((v) => formatValue(v, this.locale) ?? [])[0] ?? "";
      if (perk.a && share) amount = `+${Math.round(armorBase(level) * share)}`;
      if (perk.d && share) amount = `+${number(Math.floor(damageBase(item.level ?? 0) * (entry.d?.[0] ?? 1)) * share, 1, this.locale)}`;
      const note = perk.d && share ? this.say("ofBaseDamage").replace("%k", `${number(share * 100, 0, this.locale)}%`) : (this.texts.text[perk.t ?? -1] ?? "");
      return [{ text: amount ? `${amount} ${name}` : name, amount, name, note, picture: `/items/perk/${perk.i}.webp`, on: i < up, level, gain: this.gain(item, level), ...(perk.s ? { skill: { node: String(perk.s[0]), levels: perk.s[1] } } : {}) }];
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
  /** The levels an item can be found at, before any enhancement. */
  found = (id: number): [min: number, max: number] | null => {
    const range = this.data.items[id]?.l;
    return range && this.data.items[id].p ? [range[0], Math.min(LEVEL_CAP, range[1])] : null;
  };
  perkCount = (id: number): number => Math.min(SLOTS_OF_PERKS, this.data.items[id]?.p?.length ?? 0);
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

/** How high each item stacks, and which of `groups` it belongs to. */
export type StackFacts = { groups: string[]; items: Record<string, [stack: number, group: number]> };
export const loadStackFacts = () => load<StackFacts>("storage");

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
