import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { zstdCompressSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readMapLink } from "../ui/WorldMap";
import { Details, GRID, Land, WORLD, World, YIELD_GRID, closeBy, readYield, type Detail, type Spot } from "./data";
import { explored, inOrder, isLeft, judge, readKnowledge, readProgress, tally } from "./progress";

const folder = join(__dirname, "../../public/map");
const json = (name: string) => JSON.parse(readFileSync(join(folder, name), "utf8"));
const data = json("data.json");
const locales = readdirSync(folder).filter((f) => f.endsWith(".json") && !["data.json", "res.json"].includes(f));

// Land without its pictures: the west half is region 2, the east half region 5,
// and the outermost squares lie outside the world.
const pixels = () => new Uint8ClampedArray(GRID * GRID * 4);
const base = pixels(), zone = pixels();
for (let i = 0; i < GRID * GRID; i++) {
  const x = i % GRID, v = Math.floor(i / GRID);
  const edge = !x || !v || x === GRID - 1 || v === GRID - 1;
  base[i * 4] = 10;
  base[i * 4 + 2] = (x < GRID / 2 ? 2 : 5) * 16 + (edge ? 0 : 1);
  zone[i * 4 + 1] = x === 100 ? 60 : 0;
}
const land = new Land(base, zone);
const world = new World(data, json("en.json"), land);

// A made-up save with the blocks given, written the way the game writes one.
const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const knowledge = (...ids: number[]) => Uint8Array.from([...u32(1), ...u32(ids.length), ...ids.flatMap(u32), ...ids.map(() => 1)]);
const save = (blocks: Record<string, Uint8Array>) => {
  const all = Object.entries(blocks).map(([name, body]) => ({ name: Buffer.from(name), body: Buffer.concat([Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0]), zstdCompressSync(body)]) }));
  const table = 0x30;
  let at = table + all.length * 20;
  const rows = all.map(({ name, body }, i) => {
    const row = [...u32(at - (table + i * 20)), ...u32(name.length), ...u32(at + name.length), ...u32(body.length), ...u32(0)];
    at += name.length + body.length;
    return row;
  });
  return new Uint8Array(Buffer.concat([Buffer.from("SV2C"), Buffer.alloc(0x24), Buffer.from([...u32(table - 0x28), ...u32(all.length), ...rows.flat()]), ...all.flatMap(({ name, body }) => [name, body])]));
};

describe("the map's places", () => {
  it("names every kind of place and region in every language", () => {
    expect(locales.length).toBe(15);
    for (const file of locales) {
      const text: string[] = json(file);
      for (const index of [...data.layers.map((l: { name?: number }) => l.name), ...Object.values(data.regions), ...Object.values(data.words)])
        if (index !== undefined) expect(text[index as number], `${file} ${index}`).toBeTruthy();
      expect(text.length, file).toBe(json("en.json").length);
    }
  });
  it("counts what it lists, and keeps it all on the map", () => {
    for (const layer of world.layers) expect(world.at(layer.id).length, layer.id).toBe(layer.count);
    for (const { x, v, name } of world.spots) expect(x >= 0 && v >= 0 && x <= WORLD && v <= WORLD, name).toBe(true);
  });
  it("has a picture for every marker and item", () => {
    for (const layer of world.layers) if (layer.icon !== undefined) expect(data.art[layer.icon], layer.id).toBeTruthy();
    const items = JSON.parse(readFileSync(join(folder, "../items/data.json"), "utf8")).items;
    for (const spot of world.spots) for (const id of spot.items) expect(items[id], `${spot.name} ${id}`).toBeTruthy();
  });
  it("knows the lie of the land", () => {
    expect([land.regionAt(3000, 3000), land.regionAt(9000, 3000), land.heightAt(3000, 3000), land.shroudAt(804, 3000)]).toEqual([2, 5, 160, 4]);
    expect([land.inside(4, 4), land.inside(3000, 3000), land.inside(-1, 50), land.regionAt(WORLD + 1, 0)]).toEqual([false, true, false, 0]);
  });
  it("reads where things grow", () => {
    expect([...readYield(Uint8Array.from([5, 2, 0x80 | 44, 2, 1]))]).toEqual([[5, 2], [305, 1]]);
    const gathered: Record<string, number> = json("res.json");
    const files = readdirSync(join(folder, "res"));
    expect(files.length).toBe(Object.keys(gathered).length);
    for (const [item, count] of Object.entries(gathered)) {
      const cells = readYield(readFileSync(join(folder, "res", `${item}.bin`)));
      expect([...cells.values()].reduce((a, b) => a + b, 0), item).toBe(count);
      expect([...cells.keys()].at(-1), item).toBeLessThan(YIELD_GRID * YIELD_GRID);
    }
  });
});

describe("what a place's card says", () => {
  const facts = json("lore/data.json");
  const items = JSON.parse(readFileSync(join(folder, "../items/data.json"), "utf8")).items;
  const details = new Details(facts, json("lore/en.json"));
  const at = (layer: string, x: number, z: number) => world.spots.find((s) => s.layer.id === layer && s.x === x && s.v === WORLD - z)!;
  it("has the same texts in every language, and points at none that are missing", () => {
    const size = json("lore/en.json").length;
    for (const file of locales) {
      const text: string[] = json(`lore/${file}`);
      expect(text.length, file).toBe(size);
      expect(text.findIndex((line) => !line), file).toBe(-1);
      expect(text.some((line) => /<\/?\w+>/.test(line)), file).toBe(false);
    }
    for (const spot of world.spots) for (const page of details.of(spot).pages) expect(page.text, spot.name).toBeTruthy();
  });
  it("has the text of everything there is to read", () => {
    for (const spot of world.at("lore")) expect(details.of(spot).pages.length, spot.name).toBeGreaterThan(0);
  });
  it("lists loot that exists, with chances that add up", () => {
    const tables = facts.tables.map((_: unknown, table: number) => new Details({ ...facts, spots: { 0: { table } } }, []).of(world.spots[0]));
    expect(tables.length).toBeGreaterThan(50);
    for (const { own, loot } of tables as Detail[]) {
      expect(own.length + loot.length).toBeGreaterThan(0);
      for (const { item, chance, min, max } of own) expect(items[item] && chance > 0 && chance <= 100 && min > 0 && max >= min, String(item)).toBe(true);
      for (const { draws, chance, goods, gear, rarer, rarities } of loot) {
        expect(draws[0] > 0 && draws[1] >= draws[0] && chance > 0 && chance <= 100).toBe(true);
        for (const id of [...gear, ...rarer, ...goods.map((g) => g.item)]) expect(items[id], String(id)).toBeTruthy();
        // Gear comes with the chance of each rarity, all else with its own.
        expect(gear.length > 0).not.toBe(goods.length > 0);
        if (goods.length) expect(goods.reduce((sum, g) => sum + g.chance, 0)).toBeCloseTo(100, 0);
        if (rarities.length) expect(rarities.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 0);
      }
    }
  });
  it("knows what chests keep besides what is drawn", () => {
    const names = JSON.parse(readFileSync(join(folder, "../items/en.json"), "utf8")).text;
    const own = (layer: string, x: number, z: number) => details.of(at(layer, x, z)).own.map(({ item, chance, min, max }) => [names[items[item].n], chance, min, max]);
    expect(own("chestgold", 7632, 8578)).toEqual([["Gold Coins", 100, 5, 7]]);
    const wood = world.at("chestwood").map(details.of);
    // A third of the wooden ones have a piece of gear too; shells have their pearl.
    expect(wood.filter((d) => d.loot.some((l) => l.chance === 33.3 && l.gear.length)).length).toBeGreaterThan(1000);
    expect(wood.filter((d) => d.own.some(({ item }) => names[items[item].n] === "Pearl")).length).toBe(99);
  });
  it("knows how strong the bosses are", () => {
    const level = (name: string) => details.of(world.at("boss").find((s) => s.name.startsWith(name))!).level;
    expect([level("Vorgoth"), level("Fell Dragon")]).toEqual([48, 32]);
    for (const spot of world.at("boss")) expect(details.of(spot).level ?? 1).toBeLessThanOrEqual(50);
  });
  it("tracks every special chest, and leaves the random ones open", () => {
    const status = judge({ world: { known: Uint32Array.of(1) } })!;
    for (const spot of world.at("gold")) expect(status(spot)).not.toBe("open");
    for (const layer of ["chestgold", "chestsilver", "chestwood", "fish"] as const) for (const spot of world.at(layer)) expect(status(spot)).toBe("open");
    // Five pieces that lie nowhere else, so knowing them is knowing the chest.
    const chest = at("gold", 312, 9557);
    expect(chest.items.length).toBe(5);
    expect(judge({ character: { known: Uint32Array.from(chest.done) } })!(chest)).toBe("done");
  });
  it("finds what is close by, the nearest first", () => {
    const near = closeBy(world.spots, at("gear", 2811, 1836));
    expect(near.length).toBeGreaterThan(0);
    expect(near.map((n) => n.far)).toEqual(near.map((n) => n.far).sort((a, b) => a - b));
    expect(near.every(({ far, spot }) => far <= 120 && spot.layer.group !== "loot")).toBe(true);
  });
  it("has nothing to add for an altar somebody built", () => {
    expect(details.of({ ...world.spots[0], id: world.spots.length + 3 })).toMatchObject({ pages: [], fish: [], carried: false, loot: [], own: [] });
  });
});

describe("links to a spot", () => {
  const read = (query: string) => readMapLink(new URLSearchParams(query));
  it("reads metres, zoom and a waypoint", () => {
    expect(read("map=3782,1335,2&pin")).toEqual({ x: 3782, v: WORLD - 1335, zoom: 2, pin: true });
    expect(read("map=100,200")).toMatchObject({ zoom: 8, pin: false });
  });
  it("ignores what is not a place", () => {
    for (const query of ["", "map=", "map=5", "map=a,b", "b=abc"]) expect(read(query), query).toBeNull();
  });
});

describe("progress from saves", () => {
  const fog = new Uint8Array(13 + GRID * GRID);
  // The character uncovered the whole west, half-way at its border.
  for (let i = 0; i < GRID * GRID; i++) fog[13 + i] = i % GRID < GRID / 2 - 1 ? 255 : i % GRID < GRID / 2 ? 90 : 0;
  const altar = (x: number, y: number, z: number, size: number) =>
    Uint8Array.from([...Array(16).fill(7), ...[x - size / 2, y - size / 2, z - size / 2, x + size / 2, y + size / 2, z + size / 2].flatMap((m) => u32(m * 2)), ...Array(8).fill(0)]);

  it("reads a character's map and finds", () => {
    const { kind, part } = readProgress(save({ player_knowledge: knowledge(11, 22), fogofwar: fog }));
    expect([kind, [...part.known], part.fog!.length, part.fog![0]]).toEqual(["character", [11, 22], GRID * GRID, 255]);
    const share = explored(part.fog!, land);
    expect(share.get(2)).toBeCloseTo(638 / 639);
    expect(share.get(5)).toBe(0);
    expect(share.get(0)).toBeCloseTo(638 / 1278);
  });
  it("reads a world's altars and Flame level", () => {
    const { kind, part } = readProgress(save({
      world_knowledge: knowledge(33), base00: altar(3695, 300, 1214, 40), base01: altar(5000, 200, 2000, 160),
      miscellaneous: Uint8Array.from([...Array(20).fill(0), ...u32(9), 0, 0]),
    }));
    expect(kind).toBe("world");
    expect(part).toMatchObject({ flame: 9, altars: [{ x: 3695, y: 300, z: 1214, size: 40 }, { x: 5000, y: 200, z: 2000, size: 160 }] });
    expect(world.altarLimit[9]).toBeGreaterThanOrEqual(world.altarLimit[1]);
  });
  it("refuses anything else", () => {
    expect(() => readProgress(new Uint8Array(200))).toThrow("not-a-save");
    expect(() => readProgress(save({ other: knowledge(1) }))).toThrow("no-character");
    expect(() => readProgress(save({ player_knowledge: knowledge(1), fogofwar: new Uint8Array(50) }))).toThrow("unreadable");
    expect(() => readKnowledge(Uint8Array.from([...u32(1), ...u32(500), 1, 2]))).toThrow("unreadable");
  });
  it("tells done from found, missing and not tracked", () => {
    const spot = (found: number[], done: number[]) => ({ found, done, region: 2, name: "", x: 50, v: 50 }) as unknown as Spot;
    const list = [spot([1], [2, 3]), spot([1], [2, 9]), spot([8], [9]), spot([], []), spot([1], []), spot([], [2, 9])];
    expect(judge({})).toBeNull();
    const status = judge({ character: { known: Uint32Array.of(1) }, world: { known: Uint32Array.of(2, 3) } })!;
    expect(list.map(status)).toEqual(["done", "found", "missing", "open", "done", "found"]);
    expect(tally(list, status)).toEqual({ have: 2, of: 5 });
    const places = list.map((one, i) => ({ ...one, layer: { id: i === 3 ? "chestwood" : "lore" } }) as unknown as Spot);
    expect(places.map((one) => isLeft(one, status))).toEqual([false, true, true, false, false, true]);
    expect(isLeft({ ...places[3], layer: { id: "altar" } } as Spot, status)).toBe(true);
    expect(inOrder(list, status, world).map(status)).toEqual(["missing", "found", "found", "open", "done", "done"]);
  });
});
