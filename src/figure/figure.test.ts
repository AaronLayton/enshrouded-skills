import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

const folder = join(__dirname, "../../public/figure");
const data = JSON.parse(readFileSync(join(folder, "data.json"), "utf8"));
const items = JSON.parse(readFileSync(join(__dirname, "../../public/items/data.json"), "utf8")).items;

describe("figure data", () => {
  it("dresses items that exist, in models that exist", () => {
    for (const id of Object.keys(data.items)) expect(items[id], id).toBeTruthy();
    data.models.forEach((model: { p: number[][] }, i: number) => {
      expect(gunzipSync(readFileSync(join(folder, `m/${i}.bin`))).length, `${i}`).toBeGreaterThan(0);
      for (const [, , material] of model.p) expect(data.materials[material], `${i}`).toBeTruthy();
    });
    data.materials.forEach((_: unknown, i: number) => expect(existsSync(join(folder, `t/${i}a.webp`)), `${i}`).toBe(true));
  });
  it("covers the armour", () => {
    const armour = Object.keys(items).filter((id) => ["head", "chest", "arms", "legs", "feet"].includes(items[id].s) && items[id].a);
    const bare = armour.filter((id) => !data.items[id]);
    expect(bare.length / armour.length).toBeLessThan(0.02);
  });
});
