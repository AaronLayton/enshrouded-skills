import { describe, expect, it } from "vitest";
import { SaveError } from "../gear/save";
import { add, difference, gather, move, plain, send, split, tidyAll, tidyChest, used, type Know } from "./tidy";
import { PLAIN, capacityOf, gearOf, readWorld, tailFor, writeWorld, zstdFrame, type Slots, type Stack } from "./world";
import { xxh3low } from "./xxh3";

// ---- a small world, written the way the game writes one
const TINY = { item: 49320306, template: "d1ac9f669adcab418fa56b9f98c6a382", slots: 16 };
const MAGIC = { item: 4044650321, template: "2fa35b95ea084d41bd98ac75990aef04", slots: 24 };
const OTHER = "00112233445566778899aabbccddeeff";
const bytes = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (b) => parseInt(b, 16));
const u = (size: 2 | 4, n: number) => Array.from({ length: size }, (_, i) => (n >>> (i * 8)) & 255);
const place = (x: number, y: number, z: number, turn = 0xc0000000) => {
  const v = BigInt(x * 16384) | (BigInt(y * 16384) << 21n) | (BigInt(z * 16384) << 42n);
  return [...Array.from({ length: 8 }, (_, i) => Number((v >> BigInt(i * 8)) & 255n)), ...u(4, turn), ...u(2, 8192)];
};
const itemBytes = (slot: number, s: Stack) => [slot, ...u(4, s.id), ...u(2, s.count), ...bytes(s.tail)];
const chest = (template: number, kind: typeof TINY, at: number[], items: [number, Stack][], name = "") => [
  ...at, ...u(2, template), name ? 9 : 1, ...u(4, kind.item), ...bytes(name), kind.slots / 8, items.length, ...items.flatMap(([slot, s]) => itemBytes(slot, s)),
];
const block = (body: number[] | Uint8Array, version: number, packed = false) => Uint8Array.from([...new TextEncoder().encode("S2BH"), ...u(4, 2), 3, packed ? 1 : 0, ...u(4, version), ...(packed ? zstdFrame(Uint8Array.from(body)) : body)]);
const worldFile = (entities: number[], version = 24) => {
  const blocks: [string, Uint8Array][] = [
    ["base00", block([...Array(16).fill(7), ...[7000, 1600, 2800, 7080, 1680, 2880].flatMap((n) => u(4, n)), ...Array(300).fill(1)], 2)],
    ["entity_chunk00", block(entities, version, true)],
    ["custom_strings", block([...u(4, 1), ...bytes("0102030405060708"), ...u(4, 4), ...new TextEncoder().encode("Loot")], 2)],
  ];
  const head = [...new TextEncoder().encode("SV2C"), ...u(2, 2), ...u(2, 0x30), ...Array(40).fill(0)];
  const out = [...head];
  const starts = blocks.map(([, b]) => { const at = out.length; out.push(...b); return at; });
  while (out.length % 16) out.push(0);
  const table = out.length;
  let name = blocks.length * 20;
  blocks.forEach(([n, b], i) => { out.push(...u(4, name - i * 20), ...u(4, n.length), ...u(4, starts[i]), ...u(4, b.length), ...u(4, b.length > 240 ? xxh3low(b) : 0)); name += n.length; });
  out.push(...blocks.flatMap(([n]) => [...new TextEncoder().encode(n)]));
  const file = Uint8Array.from(out), view = new DataView(file.buffer);
  view.setUint32(8, file.length, true);
  view.setUint32(0x28, table - 0x28, true);
  view.setUint32(0x2c, blocks.length, true);
  return file;
};
const SWORD: Stack = { id: 900, count: 1, tail: `33${"23"}b2010000b20100000300${"0000000000"}` };
const head = [...u(2, 3), ...bytes(TINY.template), ...bytes(OTHER), ...bytes(MAGIC.template)];
const entities = [
  ...head,
  ...[28, 6, 11, ...u(4, 2)],
  ...chest(0, TINY, place(10, 75, 20.5), [[0, plain(1, 30)], [3, SWORD], [5, plain(2, 0)]]),
  ...place(11, 75, 20), ...u(2, 1), 0, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9,
  ...[29, 5, 3, ...u(4, 1)],
  ...chest(2, MAGIC, place(1, 2, 3), [[1, plain(1, 80)]], "0102030405060708"),
  ...place(64, 64, 64), ...u(2, 1), 0, ...Array(300).fill(5),
];

describe("world save", () => {
  const file = worldFile(entities);
  it("finds the chests, where they stand, their names and what is in them", () => {
    const { chests, altars } = readWorld(file);
    expect(chests).toHaveLength(2);
    expect(chests[0]).toMatchObject({ type: TINY.item, magic: false, place: { x: 28 * 128 + 10, y: 6 * 128 + 75, z: 11 * 128 + 20.5, yaw: 0 } });
    expect(chests[0].slots).toHaveLength(capacityOf(TINY.item));
    expect(chests[0].slots[3]).toEqual(SWORD);
    expect(gearOf(SWORD)).toEqual({ id: 900, level: 0x23, max: 3, up: 0 });
    expect(chests[1]).toMatchObject({ magic: true, name: "Loot", place: { x: 29 * 128 + 1, y: 5 * 128 + 2, z: 3 * 128 + 3 } });
    expect(altars).toEqual([{ x: 3520, y: 820, z: 1420 }]);
  });
  it("gives back the same file when nothing changed", () => {
    expect(writeWorld(file, readWorld(file).chests.map((c) => c.slots))).toEqual(file);
  });
  it("writes changed chests and leaves everything else alone", () => {
    const [a, b] = readWorld(file).chests.map((c) => c.slots);
    const full: Slots = b.map((_, i) => plain(100 + i, i + 1));
    const out = writeWorld(file, [a.map(() => null), full]);
    const back = readWorld(out);
    expect(back.chests.map((c) => c.slots)).toEqual([a.map(() => null), full]);
    expect(back.chests.map((c) => c.place)).toEqual(readWorld(file).chests.map((c) => c.place));
    expect(writeWorld(out, [a, b]).length).toBeGreaterThan(0);
    expect(readWorld(writeWorld(out, [a, b])).chests.map((c) => c.slots)).toEqual([a, b]);
  });
  it("turns down what it can't be sure of", () => {
    const reason = (act: () => unknown) => { try { act(); } catch (e) { return (e as SaveError).reason; } };
    expect(reason(() => readWorld(new Uint8Array(100)))).toBe("not-a-save");
    expect(reason(() => readWorld(worldFile(entities, 21)))).toBe("old-world");
    expect(reason(() => readWorld(file.slice(0, -5)))).toBe("unreadable");
    const bent = file.slice();
    bent[bent.length - 400] ^= 1;
    expect(reason(() => writeWorld(bent, readWorld(file).chests.map((c) => c.slots.map(() => null))))).toBeDefined();
    expect(reason(() => writeWorld(file, []))).toBe("unreadable");
  });
  it("hashes as xxHash does", () => {
    // From xxHash's own sanity test buffer: lengths either side of a stripe and of a block.
    const P32 = 2654435761n, P64 = 11400714785074694797n;
    let n = P32;
    const buffer = Uint8Array.from({ length: 2400 }, () => { const b = Number(n >> 56n); n = (n * P64) & 0xffffffffffffffffn; return b; });
    expect([403, 512, 2048, 2240, 2367].map((l) => xxh3low(buffer.subarray(0, l)))).toEqual([0xcdeb804d65c6dea4n, 0x617e49599013cb6bn, 0xdd59e2c3a5f038e0n, 0x6e73a90539cf2948n, 0xcb37aeb9e5d361edn].map((h) => Number(h & 0xffffffffn)));
  });
});

describe("sorting", () => {
  const know: Know = {
    stack: (id) => (id >= 900 ? 1 : 50),
    group: (id) => (id >= 900 ? "weapon" : id < 50 ? "mineral" : "potion"),
    name: (id) => `item ${String(id).padStart(3, "0")}`,
    level: (s) => gearOf(s).level ?? 0,
  };
  const slots = (size: number, ...stacks: (Stack | null)[]): Slots => Array.from({ length: size }, (_, i) => stacks[i] ?? null);

  it("fills up stacks of the same, and puts the kinds in order", () => {
    const low = { id: 901, count: 1, tail: tailFor(3, 2) }, high = { id: 900, count: 1, tail: tailFor(30, 2) };
    expect(tidyChest(slots(8, plain(1, 30), null, low, plain(60, 5), plain(1, 40), high), know)).toEqual(slots(8, high, low, plain(60, 5), plain(1, 50), plain(1, 20)));
  });
  it("never joins things that differ, or cuts down a stack over the limit", () => {
    const worn = { id: 1, count: 3, tail: "0207000000ff000000" };
    expect(used(tidyChest(slots(8, plain(1, 3), worn, { ...worn, count: 4, tail: PLAIN }), know))).toBe(2);
    expect(tidyChest(slots(4, plain(1, 999), plain(1, 2)), know).filter(Boolean)).toHaveLength(2);
  });
  it("sorts all the chests without making or losing anything", () => {
    const chests = Array.from({ length: 4 }, (_, i) => ({ magic: i > 1, place: { x: i, y: 0, z: 0, yaw: 0 } }));
    let seed = 7;
    const random = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let round = 0; round < 40; round++) {
      const before = chests.map((_, c) => Array.from({ length: 16 }, () => (random(10) < 2 + round / 5 ? plain([1, 2, 3, 60, 61, 900, 901][random(7)], 1) : null)).map((s) => s && { ...s, count: s.id >= 900 ? 1 : 1 + random(50) }) satisfies Slots as Slots);
      const after = tidyAll(chests, before, [0, 2, 3], know);
      expect(difference(before, after)).toEqual([]);
      expect(after[1]).toBe(before[1]);
      expect(after.map((s) => s.length)).toEqual([16, 16, 16, 16]);
    }
    const apart = tidyAll(chests, [slots(16, plain(1, 9), plain(60, 9)), slots(16, { id: 900, count: 1, tail: PLAIN }), slots(16, plain(60, 9)), slots(16)], [0, 1, 2, 3], know);
    expect([2, 3].some((i) => apart[i].some((s) => s?.id === 1))).toBe(true);
    expect([0, 1].some((i) => apart[i].some((s) => s?.id === 60))).toBe(true);
  });
  it("moves, tops up, swaps, sends, splits and gathers", () => {
    const all = [slots(4, plain(1, 30), plain(2, 5)), slots(4, plain(1, 40), plain(3, 1))];
    const from = { chest: 0, slot: 0 };
    expect(move(all, from, { chest: 1, slot: 0 }, know)).toEqual([slots(4, plain(1, 20), plain(2, 5)), slots(4, plain(1, 50), plain(3, 1))]);
    expect(move(all, from, { chest: 1, slot: 1 }, know)).toEqual([slots(4, plain(3, 1), plain(2, 5)), slots(4, plain(1, 40), plain(1, 30))]);
    expect(move(all, from, from, know)).toBeNull();
    expect(send(all, from, 1, know)).toEqual([slots(4, null, plain(2, 5)), slots(4, plain(1, 50), plain(3, 1), plain(1, 20))]);
    expect(split(all, from, 10)?.[0]).toEqual(slots(4, plain(1, 20), plain(2, 5), plain(1, 10)));
    expect(split(all, from, 30)).toBeNull();
    expect(gather(all, 1, 0, know)).toEqual([slots(4, plain(1, 50), plain(2, 5), plain(1, 20)), slots(4, null, plain(3, 1))]);
    expect(add(slots(1, plain(1, 45)), plain(1, 20), know)).toEqual({ slots: slots(1, plain(1, 50)), left: 15 });
    // An emptied slot that remembers its item is free to use, and no stack at all.
    expect(add(slots(1, plain(1, 0)), plain(2, 20), know).left).toBe(0);
  });
});
