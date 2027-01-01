import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Items } from "./data";
import { GOAL_NAMES, powerOf, suggest, type Goal, type Person } from "./plan";

const json = (name: string) => JSON.parse(readFileSync(join(__dirname, "../../public/items", name), "utf8"));
const data = json("data.json");
const items = new Items(data, json("en.json"), "en");
const nobody: Person = { levels: {}, points: {} };
const ARMOUR = [5, 6, 7, 8, 9];

describe("the best set", () => {
  for (const cls of ["Warrior", "Ranger", "Mage"] as const) {
    it(`gives a ${cls} what the goal asks for`, () => {
      const set = Object.fromEntries(GOAL_NAMES.map((goal) => [goal, powerOf(suggest({}, cls, items, null, goal), cls, items, nobody)])) as Record<Goal, ReturnType<typeof powerOf>>;
      expect(set.damage.damage).toBeGreaterThan(set.survival.damage);
      expect(set.survival.toughness).toBeGreaterThan(set.damage.toughness);
      expect(set.balanced.damage).toBeLessThanOrEqual(set.damage.damage);
      expect(set.balanced.toughness).toBeLessThanOrEqual(set.survival.toughness);
    });
  }
  it("cannot be bettered by swapping one piece", () => {
    const set = suggest({}, "Mage", items, null, "damage");
    const base = powerOf(set, "Mage", items, nobody);
    for (const id of items.choices(["chest"])) {
      if (items.class(id) !== "Mage") continue;
      const other = powerOf({ ...set, 6: items.finest(id) }, "Mage", items, nobody);
      expect(other.damage > base.damage && other.toughness > base.toughness && other.reserves > base.reserves).toBe(false);
    }
  });
  it("uses only what is owned, and no ring twice", () => {
    const owned = items.choices(["head", "chest", "ring", "melee"]).slice(0, 60).map(items.finest);
    const set = suggest({}, "Warrior", items, owned, "damage");
    for (const item of Object.values(set)) expect(owned.some((o) => o.id === item.id)).toBe(true);
    const whole = suggest({}, "Ranger", items, null, "damage");
    expect(whole[10].id).not.toBe(whole[11].id);
    for (const slot of ARMOUR) expect(items.class(whole[slot].id)).toBe("Ranger");
  });
  it("counts attributes towards the weapon that uses them", () => {
    const set = suggest({}, "Mage", items, null, "balanced");
    const plain = powerOf(set, "Mage", items, nobody).damage;
    expect(powerOf(set, "Mage", items, { levels: {}, points: { INT: 10 } }).damage).toBeGreaterThan(plain * 1.1);
    expect(powerOf(set, "Mage", items, { levels: {}, points: { STR: 10 } }).damage).toBe(plain);
  });
  it("knows every stat it weighs", () => {
    for (const [key, texts] of Object.entries(data.stats as Record<string, number[]>)) expect(texts.length, key).toBeGreaterThan(0);
  });
});
