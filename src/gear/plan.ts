// Planning with gear: what it adds up to, and a good set to start from.
import { SkillNodes } from "../core";
import type { Effects, ItemClass, Items, Stat, StatKey } from "./data";
import { COUNTS_ON_TREE, put, type Gear, type GearItem, type ItemKind } from "./gear";

/** Everything worn, added up line by line. What is only carried is left out. */
export const totals = (gear: Gear, items: Items): Stat[] => {
  const sums = new Map<string, Stat>();
  for (const [slot, item] of Object.entries(gear)) {
    if (!COUNTS_ON_TREE.has(Number(slot))) continue;
    for (const stat of items.stats(item)) {
      const key = `${stat.name}|${stat.format}`;
      const sum = sums.get(key);
      sums.set(key, sum ? { ...sum, value: sum.value + stat.value } : stat);
    }
  }
  return [...sums.values()].sort((a, b) => a.name.localeCompare(b.name));
};

/** Armour of everything worn, with the skills that raise it: [physical, magical]. */
export const armorTotals = (gear: Gear, items: Items, levels: Readonly<Record<string, number>>): [number, number] => {
  const more = (type: string) => 1 + Object.entries(levels).reduce((sum, [id, level]) => (SkillNodes.nodes[id]?.type === type ? sum + level * Number(SkillNodes.types[type].perLevel?.value ?? 0) : sum), 0) / 100;
  const sum = [0, 1].map((kind) => Object.values(gear).reduce((all, item) => all + (items.armor(item)?.[kind] ?? 0), 0));
  return [Math.round(sum[0] * more("HEAVY_PLATES")), Math.round(sum[1] * more("SHINY_PLATES"))];
};

/** How much of its main job an item does: armour, blocking or damage. */
export const strength = (item: GearItem, items: Items, cls?: ItemClass): number => {
  const armor = items.armor(item);
  // Mages face magic and the others blows; either way both kinds help.
  if (armor) return cls === "Mage" ? armor[0] * 0.5 + armor[1] : armor[0] + armor[1] * 0.5;
  return items.block(item) ?? items.damage(item)?.total ?? (item.level ?? 0) + items.perks(item).filter((perk) => perk.on).length / 10;
};

const FILL: readonly [slot: number, kinds: readonly ItemKind[]][] = [
  [20, ["melee", "mid"]], [16, ["ranged"]], [5, ["head"]], [6, ["chest"]], [7, ["arms"]], [8, ["legs"]], [9, ["feet"]],
  [10, ["ring"]], [11, ["ring"]], [12, ["shield"]],
];

export type Goal = "damage" | "balanced" | "survival";
const GOALS: Record<Goal, [damage: number, toughness: number]> = { damage: [0.8, 0.2], balanced: [0.5, 0.5], survival: [0.2, 0.8] };
export const GOAL_NAMES = Object.keys(GOALS) as Goal[];
/** How much each class leans on the weapon in hand, and on the one at range. */
const LEANS: Record<ItemClass, [hand: number, ranged: number]> = { Warrior: [0.9, 0.1], Ranger: [0.25, 0.75], Mage: [0.5, 0.5] };

// The game's own balancing numbers.
const BASE = { crit: 10, critDamage: 80, health: 100, healthPerPoint: 50, mana: 100, manaPerPoint: 20, stamina: 100, staminaPerPoint: 10, damagePerPoint: 5 };
/** Bonuses against one kind of enemy, or from behind, hold this often. Our guess. */
const SOMETIMES = 0.2;
const DEFAULT_SPEED = 700;

/** The character around the gear: skills with their levels, and attribute points. */
export type Person = { levels: Readonly<Record<string, number>>; points: Readonly<Partial<Record<"CONS" | "STR" | "ENDURANCE" | "DEX" | "SPIRIT" | "INT", number>>> };
export type Power = { damage: number; toughness: number; reserves: number };

/**
 * An estimate of what gear is worth, for comparing one set with another. Damage
 * counts weapon speed, attributes, critical hits and every bonus that fits the
 * weapon; toughness is health times armour. The game does not publish how it
 * turns armour into damage taken, so these are not its numbers.
 */
export const powerOf = (gear: Gear, cls: ItemClass, items: Items, { levels, points }: Person, known = new Map<string, Effects>()): Power => {
  const sum: Partial<Record<StatKey, number>> = {};
  const armor = [0, 0];
  let block = 0, skills = 0;
  const at = new Map<number, Effects>();
  for (const [slot, item] of Object.entries(gear)) {
    if (!FILL.some(([s]) => s === Number(slot))) continue;
    const key = `${item.id} ${item.level} ${item.up}`;
    let effects = known.get(key);
    if (!effects) known.set(key, (effects = items.effects(item)));
    at.set(Number(slot), effects);
    armor[0] += effects.armor[0];
    armor[1] += effects.armor[1];
    block += effects.block;
    // A weapon's bonuses are its own; what is worn helps both of them.
    if (COUNTS_ON_TREE.has(Number(slot))) {
      for (const [stat, value] of Object.entries(effects.stats)) sum[stat as StatKey] = (sum[stat as StatKey] ?? 0) + value;
      for (const [node, more] of effects.skills) if (levels[node]) skills += more;
    }
  }
  const hit = (slot: number): number => {
    const effects = at.get(slot);
    if (!effects?.weapon) return 1;
    const { kind, damage, shares } = effects.weapon;
    const get = (stat: StatKey) => (sum[stat] ?? 0) + (effects.stats[stat] ?? 0);
    const [style, crit, attribute] = kind === "bow" ? (["ranged", "critRanged", "DEX"] as const) : kind === "wand" || kind === "staff" ? (["magic", "critMagic", "INT"] as const) : (["melee", "critMelee", "STR"] as const);
    let more = get(style) + get(kind) + get("all") + (points[attribute] ?? 0) * BASE.damagePerPoint + SOMETIMES * get("sometimes");
    if (kind === "greatsword") more += get("twoHanded");
    for (const [type, share] of Object.entries(shares)) {
      if (["cut", "blunt", "pierce"].includes(type) || (style === "magic" && ["fire", "ice", "lightning", "fog"].includes(type))) more += share * get(type as StatKey);
    }
    const chance = Math.min(100, Math.max(0, BASE.crit + get("crit") + get(crit))) / 100;
    return ((damage * (1 + more / 100)) / (effects.stats.speed ?? DEFAULT_SPEED)) * 1000 * (1 + (chance * (BASE.critDamage + get("critDamage"))) / 100);
  };
  const [hand, ranged] = LEANS[cls];
  const raise = (type: string) => 1 + Object.entries(levels).reduce((n, [id, level]) => (SkillNodes.nodes[id]?.type === type ? n + level * Number(SkillNodes.types[type].perLevel?.value ?? 0) : n), 0) / 100;
  const health = BASE.health + (points.CONS ?? 0) * BASE.healthPerPoint + (sum.hp ?? 0);
  // Blows and magic count alike: most of what hits hard does both.
  const plates = Math.sqrt((20 + armor[0] * raise("HEAVY_PLATES")) * (20 + armor[1] * raise("SHINY_PLATES")));
  const small = 1 + skills * 0.01;
  return {
    damage: Math.max(1, hit(20)) ** hand * Math.max(1, hit(16)) ** ranged * small,
    toughness: health * plates * (1 + block / 400) * (1 + ((sum.resist ?? 0) + (sum.hpRegen ?? 0) * 2 + (sum.leech ?? 0) * 2) / 400) * small,
    reserves: cls === "Mage"
      ? (BASE.mana + (points.SPIRIT ?? 0) * BASE.manaPerPoint + (sum.mana ?? 0)) * (1 + (sum.manaRegen ?? 0) / 50)
      : (BASE.stamina + (points.ENDURANCE ?? 0) * BASE.staminaPerPoint + (sum.stamina ?? 0)) * (1 + (sum.staminaRegen ?? 0) / 50),
  };
};
const RESERVES = 0.05;
const worth = ({ damage, toughness, reserves }: Power, goal: Goal): number => GOALS[goal][0] * Math.log(damage) + GOALS[goal][1] * Math.log(toughness) + RESERVES * Math.log(reserves);

/**
 * The best gear of a class for a goal, from what a save holds or from the whole
 * game. Pieces are judged by what the whole set comes to, so it goes round the
 * slots until nothing is worth changing.
 */
export const suggest = (gear: Gear, cls: ItemClass, items: Items, owned: readonly GearItem[] | null, goal: Goal = "balanced", person: Person = { levels: {}, points: {} }): Gear => {
  const known = new Map<string, Effects>();
  let next = gear;
  const pools = FILL.map(([slot, kinds]) => {
    const from = owned ? owned.filter((item) => kinds.includes(items.kind(item.id)!)) : items.choices(kinds).map(items.finest);
    const fits = from.filter((item) => items.class(item.id) === cls || (kinds[0] === "ring" && !items.class(item.id)));
    // Better someone else's hat than none, when it is all there is.
    const pool = fits.length || !owned || slot >= 16 ? fits : from;
    const first = pool.reduce<GearItem | null>((a, b) => (a && strength(a, items, cls) >= strength(b, items, cls) ? a : b), null);
    // Nothing of theirs for it, so at least not another class's.
    if (first) next = put(next, slot, first);
    else if (next[slot] && items.class(next[slot].id) !== cls) next = put(next, slot, null);
    return [slot, pool] as const;
  });
  const [left, right] = [10, 11];
  if (next[left]?.id === next[right]?.id && next[right]) next = put(next, right, null);
  const rate = (set: Gear, aim: Goal) => worth(powerOf(set, cls, items, person, known), aim);
  const climb = (set: Gear, aim: Goal): Gear => {
    for (let round = 0; round < 6; round++) {
      const before = set;
      for (const [slot, pool] of pools) {
        const other = slot === left ? set[right]?.id : slot === right ? set[left]?.id : undefined;
        let best = set[slot] ? rate(set, aim) + 1e-9 : -Infinity;
        for (const item of pool) {
          if (item.id === other) continue;
          const tried = put(set, slot, item), score = rate(tried, aim);
          if (score > best) [best, set] = [score, tried];
        }
      }
      if (set === before) break;
    }
    return set;
  };
  // One piece at a time can end on a lower peak, so it sets off from several places.
  return GOAL_NAMES.map((aim) => climb(climb(next, aim), goal)).reduce((a, b) => (rate(a, goal) >= rate(b, goal) ? a : b));
};
