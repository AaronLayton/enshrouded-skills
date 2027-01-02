import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { zstdCompressSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { SkillNodes } from "../core";
import { compactLink, readPasted } from "../share/links";
import { Items, bonusLevels, skillBoosts } from "./data";
import { COUNTS_ON_TREE, WORN, decodeGear, encodeGear, gearFromSave, kindsFor, place, readGear, type Gear } from "./gear";
import { armorTotals, suggest, totals } from "./plan";
import { readCharacter } from "./save";

const folder = join(__dirname, "../../public/items");
const json = (name: string) => JSON.parse(readFileSync(join(folder, name), "utf8"));
const data = json("data.json");
const items = new Items(data, json("en.json"), "en");
const idOf = (name: string) => Number(Object.keys(data.items).find((id) => items.name(Number(id)) === name));

// A made-up character, written the way the game writes one.
type Row = { slot: number; id: number; count?: number; level?: number; max?: number; up?: number; extras?: boolean };
const bytes = (...parts: (number[] | Uint8Array)[]) => Uint8Array.from(parts.flatMap((p) => [...p]));
const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const u16 = (n: number) => [n & 255, n >> 8];
const row = ({ slot, id, count = 1, level, max, up = 0, extras }: Row) => [
  slot, ...u32(id), ...u16(count),
  (level !== undefined ? 1 : 0) | (extras ? 2 | 4 | 8 | 32 : 0) | (max !== undefined ? 16 : 0),
  ...(level !== undefined ? [level] : []),
  ...(extras ? Array(20).fill(7) : []),
  ...(max !== undefined ? [max, up] : []),
  ...(extras ? Array(5).fill(9) : []),
];
const look = [901, 902, 903, 11, 12, 13, 14, 15];
const save = ({ skills = [] as [number, number][], worn = [] as Row[], held = [] as [number, number][], main = [] as Row[], extra = [] as Row[], packed = true } = {}) => {
  const mask = worn.reduce((m, w) => m | (1 << w.slot), 0) | held.reduce((m, [bit]) => m | (1 << bit), 0);
  const body = bytes(
    Array(5).fill(0), look.flatMap(u32), Array(0x3a - 5 - look.length * 4).fill(0), u32(21), u32(500), u32(skills.length), skills.flatMap(([id, level]) => [...u32(id), level]),
    // Two active effects, one of them with every optional part.
    u32(2), [...Array(20).fill(1), ...u16(0)], [...Array(20).fill(1), ...u16(0x1e), ...Array(17).fill(3)],
    u32(mask), worn.flatMap(row), held.flatMap(([, index]) => u16(index)),
    [5, main.length, 0, extra.length], main.flatMap(row), extra.flatMap(row), Array(30).fill(0),
  );
  const head = Array(14).fill(0);
  head[9] = packed ? 1 : 0;
  const block = bytes(head, packed ? zstdCompressSync(body) : body);
  const name = new TextEncoder().encode("player_character");
  const table = 0x30;
  const start = table + 20 + name.length;
  return bytes([...new TextEncoder().encode("SV2C")], Array(0x24).fill(0), u32(table - 0x28), u32(1), u32(20), u32(name.length), u32(start), u32(block.length), u32(0), name, block);
};
const gameId = (node: string) => Number(SkillNodes.nodes[node].gameNodeId);

describe("reading a save", () => {
  const ring = idOf("Ring of Thundersnow");
  const staff = idOf("Crystalwater Staff");
  const spell = idOf("Eternal Fireball III");
  const wand = idOf("Blizzard Wand");
  const file = {
    skills: [[gameId("190"), 3], [gameId("184"), 0], [12345, 2]] as [number, number][],
    worn: [{ slot: 11, id: ring, level: 45, max: 5, up: 5, extras: true }],
    held: [[16, 24]] as [number, number][],
    main: [{ slot: 0, id: spell, level: 50, max: 5, up: 5 }, { slot: 1, id: spell, count: 0 }, { slot: 17, id: wand, level: 55, max: 5, up: 5 }],
    extra: [{ slot: 0, id: staff, level: 50, max: 5, up: 5 }],
  };
  it("reads skills, leaving out refunded and unknown ones", () => {
    const character = readCharacter(save(file));
    expect(character).toMatchObject({ playerLevel: 21, skills: { "190": 3 }, unknownSkills: 1 });
  });
  it("reads the face, hair and colours", () => {
    expect(readCharacter(save(file)).look).toEqual({ face: 901, hair: 902, beard: 903, colors: [11, 12, 13, 14, 15] });
  });
  it("finds every item, and what is in hand", () => {
    for (const packed of [true, false]) {
      const { items: found } = readCharacter(save({ ...file, packed }));
      expect(found.map(({ id, place, slot, held }) => [id, place, slot, !!held])).toEqual([
        [ring, "worn", 11, false], [spell, "bag", 0, false], [wand, "bar", 17, false], [staff, "bag", 40, true],
      ]);
      const gear = gearFromSave(found, items.kind);
      expect(Object.fromEntries(Object.entries(gear).map(([slot, item]) => [slot, item.id]))).toEqual({ 11: ring, 16: staff, 20: wand, 30: spell });
    }
  });
  it("says what is wrong with other files", () => {
    const reason = (file: Uint8Array) => {
      try {
        readCharacter(file);
      } catch (error) {
        return (error as { reason?: string }).reason;
      }
    };
    expect(reason(new Uint8Array(0))).toBe("not-a-save");
    expect(reason(new TextEncoder().encode("{}".repeat(100)))).toBe("not-a-save");
    const whole = save(file);
    for (let cut = 0x30; cut < whole.length; cut += 7) expect(reason(whole.slice(0, cut)), String(cut)).toBeTruthy();
    expect(reason(save({ worn: [{ slot: 5, id: ring }], held: [[20, 1]] }))).toBe("unreadable");
  });
});

describe("gear in links", () => {
  const gear: Gear = { 11: { id: idOf("Ring of Thundersnow"), level: 45, max: 5, up: 3 }, 14: { id: 4294967295 }, 30: { id: 7, level: 0, max: 0, up: 0 } };
  it("round-trips", () => {
    expect(decodeGear(encodeGear(gear))).toEqual(gear);
    expect(encodeGear({})).toBe("");
    const source = readPasted(compactLink("https://x.test", { "190": 3 }, {}, { gear, name: "Ünïcode & Co?" }));
    expect(source).toMatchObject({ kind: "build", gear, name: "Ünïcode & Co?" });
  });
  it("still opens the skills when the gear is damaged", () => {
    expect(readPasted(`${compactLink("https://x.test", { "190": 3 }, {})}&g=AAAA`)).toMatchObject({ kind: "build", gear: {} });
    for (const text of ["", "!", "AQ", "AQE"]) expect(decodeGear(text) ?? {}).toEqual({});
  });
  it("drops anything odd from storage", () => {
    expect(readGear({ 5: { id: 1 }, 6: { id: "x" }, 7: null, 99: { id: 1 } })).toEqual({ 5: { id: 1 } });
    for (const value of [null, 3, "x", []]) expect(readGear(value)).toEqual({});
  });
  it("fills the second ring finger before swapping the first", () => {
    const [a, b, c] = [1, 2, 3].map((id) => ({ id }));
    const two = place(place({}, a, "ring"), b, "ring");
    expect(two).toEqual({ 10: a, 11: b });
    expect(place(two, c, "ring")).toEqual({ 10: c, 11: b });
  });
});

describe("item data", () => {
  // Read off the game's own tooltips.
  it("gives the numbers the game shows", () => {
    expect(items.armor({ id: idOf("Flame Arcanist Boots"), level: 45 })).toEqual([28, 56]);
    expect(items.damage({ id: idOf("Eternal Fireball III"), level: 50 })).toEqual({ total: 321, types: [["fire", 321]] });
    const staff = items.perks({ id: idOf("Crystalwater Staff"), level: 50, max: 5, up: 5 }).map((p) => p.text);
    expect(staff).toEqual(["+3 Mana Currents", "+4.2 Fire Magic Damage", "+2 Healer", "+2% Mana Leech", "+6% Critical Strike Chance"]);
    expect(items.values(idOf("Flame Arcanist Boots"))).toContainEqual({ name: "Wet Duration Reduction", value: "1:30 min" });
  });
  it("adds per level what the game lists beside each enhancement", () => {
    const gains = (name: string, level: number) => items.perks({ id: idOf(name), level, max: 5, up: 5 }).map((p) => p.gain);
    expect(gains("Flame Arcanist Hat", 50)).toEqual(["+1/+2", "+1/+2", "+1/+3", "+2/+2", "+1/+3"]);
    expect(gains("Crystalwater Staff", 50)).toEqual(["+1", "+1", "+1", "+0", "+1"]);
    expect(gains("Eternal Light Burst II", 50)).toEqual(["+1", "+0", "+0", "+0", "+1"]);
    expect(items.block({ id: idOf("Golden Bulwark Shield"), level: 42 })).toBe(41);
  });
  it("adds up what is worn, and leaves out what is carried", () => {
    const boots = { id: idOf("Flame Arcanist Boots"), level: 45, max: 5, up: 0 };
    const staff = { id: idOf("Crystalwater Staff"), level: 50, max: 5, up: 5 };
    expect(totals({ 9: boots, 16: staff }, items)).toEqual(totals({ 9: boots }, items));
    expect(totals({ 9: boots }, items).length).toBeGreaterThan(0);
    const node = (type: string) => Object.keys(SkillNodes.nodes).find((id) => SkillNodes.nodes[id].type === type)!;
    expect(armorTotals({ 9: boots }, items, {})).toEqual([28, 56]);
    expect(armorTotals({ 9: boots }, items, { [node("HEAVY_PLATES")]: 3, [node("SHINY_PLATES")]: 1 })).toEqual([31, 58]);
  });
  it("suggests a full set of the class, or only what is owned", () => {
    for (const cls of ["Warrior", "Ranger", "Mage"] as const) {
      const gear = suggest({}, cls, items, null);
      for (const slot of [5, 6, 7, 8, 9]) expect(items.class(gear[slot].id), `${cls} ${slot}`).toBe(cls);
      expect(gear[10].id).not.toBe(gear[11].id);
    }
    expect(suggest({ 16: { id: idOf("Crystalwater Staff"), level: 50 } }, "Warrior", items, null)[16]).toBeUndefined();
    const hat = { id: idOf("Flame Arcanist Hat"), level: 45, max: 5, up: 0 };
    expect(suggest({}, "Mage", items, [{ ...hat, level: 40 }, hat])).toEqual({ 5: hat });
  });
  it("counts worn gear on the tree, and nothing else", () => {
    const ring = { id: idOf("Ring of Thundersnow"), level: 45, max: 5, up: 5 };
    const staff = { id: idOf("Crystalwater Staff"), level: 50, max: 5, up: 5 };
    expect(bonusLevels(skillBoosts({ 11: ring, 16: staff }, items))).toEqual({ "162": 1, "184": 1, "190": 1 });
    expect(bonusLevels(skillBoosts({ 11: { ...ring, up: 3 } }, items))).toEqual({ "162": 1 });
  });
  it("only points at things that exist", () => {
    const texts = json("en.json").text.length;
    const icons = new Set(readdirSync(join(folder, "icon")));
    const glyphs = new Set(readdirSync(folder));
    for (const id of Object.keys(data.items).map(Number)) {
      const { src } = items.picture(id);
      expect(src.includes("/icon/") ? icons.has(src.split("/").at(-1)!) : glyphs.has(src.split("/").at(-1)!), src).toBe(true);
      expect(data.items[id].n).toBeLessThan(texts);
      for (const perk of data.items[id].p ?? []) expect(perk).toBeLessThan(data.perks.length);
    }
    for (const perk of data.perks) if (perk.s) expect(SkillNodes.nodes[perk.s[0]], String(perk.s[0])).toBeTruthy();
    for (const { slot, kind } of WORN) expect(items.choices([kind]).length, `${slot}`).toBeGreaterThan(0);
    expect([...COUNTS_ON_TREE].flatMap(kindsFor)).not.toContain("ranged");
  });
  it("has the same texts in every language", () => {
    const english = json("en.json");
    for (const file of readdirSync(folder).filter((f) => f.endsWith(".json") && !["data.json", "storage.json"].includes(f))) {
      const other = json(file);
      expect(other.text.length, file).toBe(english.text.length);
      expect(Object.keys(other.ui), file).toEqual(Object.keys(english.ui));
      expect(Object.values(other.ui).every(Boolean), file).toBe(true);
    }
  });
});
