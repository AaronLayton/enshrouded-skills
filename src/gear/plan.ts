// Planning with gear: what it adds up to, and a good set to start from.
import { SkillNodes } from "../core";
import type { ItemClass, Items, Stat } from "./data";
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
  [5, ["head"]], [6, ["chest"]], [7, ["arms"]], [8, ["legs"]], [9, ["feet"]],
  [10, ["ring"]], [11, ["ring"]], [12, ["shield"]], [16, ["ranged"]], [20, ["melee", "mid"]],
];
/**
 * The strongest gear of a class: most armour, block and damage. Chosen from
 * what a save holds, or from the whole game. It does not weigh up set bonuses
 * or skills, so it is a start rather than a verdict.
 */
export const suggest = (gear: Gear, cls: ItemClass, items: Items, owned: readonly GearItem[] | null): Gear => {
  const taken = new Set<number>();
  let next = gear;
  for (const [slot, kinds] of FILL) {
    const from = owned ? owned.filter((item) => kinds.includes(items.kind(item.id)!)) : items.choices(kinds).map(items.finest);
    const fits = from.filter((item) => items.class(item.id) === cls && !taken.has(item.id));
    // Better someone else's hat than none, when it is all there is.
    const pool = fits.length || !owned || slot >= 16 ? fits : from.filter((item) => !taken.has(item.id));
    const best = pool.reduce<GearItem | null>((a, b) => (a && strength(a, items, cls) >= strength(b, items, cls) ? a : b), null);
    if (!best) {
      // Nothing of theirs for it, so at least not another class's.
      if (next[slot] && items.class(next[slot].id) !== cls) next = put(next, slot, null);
      continue;
    }
    taken.add(best.id);
    next = put(next, slot, best);
  }
  return next;
};
