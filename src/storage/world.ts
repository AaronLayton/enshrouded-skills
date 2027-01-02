// The chests of a world save (world0.ksd): where each stands and what is in it,
// and the same save again with their contents changed.
//
// Everything built or placed lies in the block "entity_chunk00": a list of
// template ids, then the objects in groups, one for each 128 m cube of the world:
//
//   u8 x, y, z · u32 objects        which cube, and how many
//   u64 place · u32 turn · u16 size · u16 template · the object's own data
//
// A place is three 21-bit numbers, x y z from the low end, in 1/16384 m from the
// cube's corner. A chest's own data is a flag byte, the item it was built from,
// a name key if it has a name, its rows, and its items. No length is kept
// anywhere, so a chest may grow or shrink and the rest just moves along.
import { decompress } from "fzstd";
import { SaveError } from "../gear/save";
import { SHORTEST, xxh3low } from "./xxh3";

/** What a slot holds. `tail` is the rest of its record as hex, kept as it is. */
export type Stack = { id: number; count: number; tail: string };
/** A count of 0 is a slot that still remembers what was in it. */
export type Slots = readonly (Stack | null)[];
export type Place = { x: number; y: number; z: number; /** Turned about the vertical, in radians. */ yaw: number };
export type Chest = { /** Where its record lies in the block. */ at: number; /** The item it was built from. */ type: number; magic: boolean; name?: string; place: Place | null; slots: Slots };
export type FlameAltar = { x: number; y: number; z: number };
export type WorldSave = { chests: Chest[]; altars: FlameAltar[] };

/** Every chest there is: its item, its template, how much it holds, and if crafting can take from it. */
const KINDS: readonly [item: number, template: string, slots: number, magic: boolean][] = [
  [49320306, "669facd1-dc9a-41ab-8fa5-6b9f98c6a382", 16, false],
  [213939880, "65baa890-022a-454b-9cb7-b92cb8c06cd4", 24, false],
  [3642338342, "b0dd7d8a-1e69-4518-b52f-e94cfa769ebc", 32, false],
  [4204849649, "bdebd6a9-9e59-4c65-b056-ad0070db97dc", 40, false],
  [2834235854, "fae7a62e-bc70-4d64-b55a-8d222c152f3a", 56, false],
  [4044650321, "955ba32f-08ea-414d-bd98-ac75990aef04", 24, true],
  [2463706463, "35258d2b-393e-4d04-9392-bd990be5ae61", 32, true],
  [3681207826, "439225f1-191d-415c-a335-013419b202e7", 40, true],
  [4157937420, "bc9da485-1665-46fa-aa45-c40911719925", 56, true],
  [30818586, "bc834cbd-58f1-494a-97fb-0dc0248eb738", 72, true],
  [1302084846, "d47db835-fe54-44fd-b5b3-d6c340673c41", 24, false],
  [1788793277, "0c667e7e-0fbd-4cb9-b58d-c3a20df7eaec", 40, false],
];
const ROW = 8;
const ENTITIES = "entity_chunk00";
/** The one version of that block whose records are known. */
const VERSION = 24;
const MAX_BLOCK = 64 * 1024 * 1024;

const TABLE = 0x28, ENTRY = 20, BLOCK_HEAD = 14, PAD = 16;
const CUBE = 128, STEP = 16384, MASK = (1n << 21n) - 1n;
const CUBES = { across: 80, up: 20 }, MOST_IN_CUBE = 5000;
/** From an object's start to its size, its template and its own data. */
const SIZE_AT = 12, TEMPLATE_AT = 14, DATA_AT = 16, GROUP_HEAD = 7;
const HAS_ITEMS = 1, HAS_NAME = 8;
/** Bytes that follow an item's flags, for each flag in turn. */
const TAIL = [1, 8, 8, 4, 2, 5];
const ITEM_HEAD = 7;

const viewOf = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const hex = (b: Uint8Array) => Array.from(b, (n) => n.toString(16).padStart(2, "0")).join("");
const unhex = (text: string) => Uint8Array.from(text.match(/../g) ?? [], (pair) => parseInt(pair, 16));
// The first three parts of an id are written low byte first.
const guidKey = (guid: string) => {
  const [a, b, c, ...rest] = guid.split("-");
  const turn = (part: string) => part.match(/../g)!.reverse().join("");
  return turn(a) + turn(b) + turn(c) + rest.join("");
};
const KIND_OF = new Map(KINDS.map(([item, template, slots, magic]) => [guidKey(template), { item, slots, magic }]));
export const capacityOf = (type: number) => KINDS.find(([item]) => item === type)?.[2] ?? 0;

/** Level and enhancements, for items that have them. */
export const gearOf = ({ id, tail }: Stack): { id: number; level?: number; max?: number; up?: number } => {
  const b = unhex(tail), has = b[0] ?? 0;
  let at = 1;
  const item: { id: number; level?: number; max?: number; up?: number } = { id };
  TAIL.forEach((length, bit) => {
    if (!(has & (1 << bit))) return;
    if (bit === 0) item.level = b[at];
    if (bit === 4) [item.max, item.up] = [b[at], b[at + 1]];
    at += length;
  });
  return item;
};
/** The record of a plain item, and of one with a level and enhancements still to do. */
export const PLAIN = "00";
export const tailFor = (level: number, max: number) => hex(Uint8Array.of(1 | 16, level, max, 0));

type Entry = { name: string; start: number; length: number; hash: number };
type File = { entries: Entry[]; table: number };
const readTable = (file: Uint8Array): File => {
  if (file.length < 0x30 || String.fromCharCode(...file.subarray(0, 4)) !== "SV2C") throw new SaveError("not-a-save");
  const view = viewOf(file);
  const table = TABLE + view.getUint32(TABLE, true), count = view.getUint32(TABLE + 4, true);
  if (view.getUint32(8, true) !== file.length || table + count * ENTRY > file.length) throw new SaveError("unreadable");
  return {
    table,
    entries: Array.from({ length: count }, (_, i) => {
      const at = table + i * ENTRY, name = at + view.getUint32(at, true);
      const entry = { name: new TextDecoder().decode(file.subarray(name, name + view.getUint32(at + 4, true))), start: view.getUint32(at + 8, true), length: view.getUint32(at + 12, true), hash: view.getUint32(at + 16, true) };
      if (entry.start + entry.length > table) throw new SaveError("unreadable");
      return entry;
    }),
  };
};
const bodyOf = (file: Uint8Array, { start, length }: Entry): Uint8Array => {
  const block = file.subarray(start, start + length), body = block.subarray(BLOCK_HEAD);
  if (block[9] !== 1) return body;
  const unpacked = decompress(body);
  if (unpacked.length > MAX_BLOCK) throw new SaveError("unreadable");
  return unpacked;
};

type Record_ = { at: number; end: number; /** Where its number of items stands. */ items: number; chest: Chest; nameKey?: string };
/** The object at `p`, if it is a chest and every item in it reads. */
const readChest = (b: Uint8Array, view: DataView, p: number, kind: { item: number; slots: number; magic: boolean }): Record_ | null => {
  let at = p + DATA_AT;
  const has = b[at];
  if (has & ~(HAS_ITEMS | HAS_NAME) || !(has & HAS_ITEMS) || view.getUint32(at + 1, true) !== kind.item) return null;
  at += 5;
  const nameKey = has & HAS_NAME ? hex(b.subarray(at, (at += 8))) : undefined;
  if (b[at] * ROW !== kind.slots) return null;
  const items = at + 1, count = b[items];
  const slots: (Stack | null)[] = Array(kind.slots).fill(null);
  at = items + 1;
  let last = -1;
  for (let i = 0; i < count; i++) {
    if (at + ITEM_HEAD >= b.length) return null;
    const slot = b[at], flags = b[at + ITEM_HEAD];
    if (slot <= last || slot >= kind.slots || flags >> TAIL.length) return null;
    const end = at + ITEM_HEAD + 1 + TAIL.reduce((sum, length, bit) => sum + (flags & (1 << bit) ? length : 0), 0);
    if (end > b.length) return null;
    slots[slot] = { id: view.getUint32(at + 1, true), count: view.getUint16(at + 5, true), tail: hex(b.subarray(at + ITEM_HEAD, end)) };
    last = slot;
    at = end;
  }
  return { at: p, end: at, items, nameKey, chest: { at: p, type: kind.item, magic: kind.magic, place: null, slots } };
};

// A turn is the three smallest parts of a quaternion, ten bits each with a sign,
// and which one was left out.
const yawOf = (packed: number): number => {
  const part = (shift: number) => (((packed >>> shift) & 1023) << 22 >> 22) * (Math.SQRT1_2 / 512);
  const rest = [part(20), part(10), part(0)], left = packed >>> 30;
  rest.splice(left, 0, Math.sqrt(Math.max(0, 1 - rest.reduce((sum, n) => sum + n * n, 0))));
  const [x, y, z, w] = rest;
  return Math.atan2(2 * (w * y + x * z), 1 - 2 * (y * y + x * x));
};

const readRecords = (b: Uint8Array): Record_[] => {
  const view = viewOf(b), found: Record_[] = [];
  const templates = view.getUint16(0, true), from = 2 + templates * 16;
  if (from > b.length) throw new SaveError("unreadable");
  const kinds = new Map<number, { item: number; slots: number; magic: boolean }>();
  for (let i = 0; i < templates; i++) {
    const kind = KIND_OF.get(hex(b.subarray(2 + i * 16, 18 + i * 16)));
    if (kind) kinds.set(i, kind);
  }
  // Not every object's data is known, so the chests and the group heads are found by their shape.
  const full = (p: number) => view.getUint16(p + SIZE_AT, true) >= 8191 && view.getUint16(p + SIZE_AT, true) <= 8192;
  let cube: [number, number, number] | null = null;
  for (let p = from; p + DATA_AT + 8 <= b.length; p++) {
    const first = p + GROUP_HEAD;
    if (b[p] < CUBES.across && b[p + 1] < CUBES.up && b[p + 2] < CUBES.across && first + DATA_AT <= b.length && full(first) && view.getUint16(first + TEMPLATE_AT, true) < templates) {
      const objects = view.getUint32(p + 3, true);
      if (objects > 0 && objects < MOST_IN_CUBE && !(b[first + 7] >> 7)) cube = [b[p], b[p + 1], b[p + 2]];
    }
    const kind = full(p) && kinds.get(view.getUint16(p + TEMPLATE_AT, true));
    const record = kind && readChest(b, view, p, kind);
    if (!record) continue;
    if (cube) {
      const packed = view.getBigUint64(p, true);
      const [x, y, z] = cube.map((n, i) => n * CUBE + Number((packed >> BigInt(21 * i)) & MASK) / STEP);
      record.chest.place = { x, y, z, yaw: yawOf(view.getUint32(p + 8, true)) };
    }
    found.push(record);
    p = record.end - 1;
  }
  return found;
};

const readNames = (b: Uint8Array): Map<string, string> => {
  const view = viewOf(b), names = new Map<string, string>();
  for (let i = 0, at = 4, count = view.getUint32(0, true); i < count && at + 12 <= b.length; i++) {
    const end = at + 12 + view.getUint32(at + 8, true);
    names.set(hex(b.subarray(at, at + 8)), new TextDecoder().decode(b.subarray(at + 12, end)));
    at = end;
  }
  return names;
};
const readAltar = (b: Uint8Array): FlameAltar => {
  const view = viewOf(b), middle = (i: number) => (view.getUint32(16 + i * 4, true) + view.getUint32(28 + i * 4, true)) / 4;
  return { x: middle(0), y: middle(1), z: middle(2) };
};

const entitiesOf = (file: Uint8Array): { all: File; entry: Entry; body: Uint8Array } => {
  const all = readTable(file), entry = all.entries.find((e) => e.name === ENTITIES);
  if (!entry) throw new SaveError("no-world");
  if (viewOf(file).getUint32(entry.start + 10, true) !== VERSION) throw new SaveError("old-world");
  return { all, entry, body: bodyOf(file, entry) };
};

const guarded = <T,>(read: () => T): T => {
  try {
    return read();
  } catch (error) {
    throw error instanceof SaveError ? error : new SaveError("unreadable");
  }
};

export const readWorld = (file: Uint8Array): WorldSave =>
  guarded(() => {
    const { all, body } = entitiesOf(file);
    const strings = all.entries.find((e) => e.name === "custom_strings");
    const names = strings ? readNames(bodyOf(file, strings)) : new Map<string, string>();
    return {
      chests: readRecords(body).map(({ chest, nameKey }) => ({ ...chest, name: nameKey && names.get(nameKey) })),
      altars: all.entries.filter((e) => /^base\d+$/.test(e.name) && e.length >= BLOCK_HEAD + 40).map((e) => readAltar(bodyOf(file, e))),
    };
  });

const writeItems = (slots: Slots): Uint8Array => {
  const parts = slots.flatMap((stack, slot) => {
    if (!stack) return [];
    const tail = unhex(stack.tail), b = new Uint8Array(ITEM_HEAD + tail.length), view = viewOf(b);
    b[0] = slot;
    view.setUint32(1, stack.id, true);
    view.setUint16(5, stack.count, true);
    b.set(tail, ITEM_HEAD);
    return [b];
  });
  return join([Uint8Array.of(parts.length), ...parts]);
};
const join = (parts: readonly Uint8Array[]): Uint8Array => {
  const whole = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
};

// A zstd frame whose blocks are stored rather than packed: a little larger, and
// every reader of zstd takes it. Its head is the one the game writes: no length,
// and a window of 2 MB.
const FRAME = Uint8Array.of(0x28, 0xb5, 0x2f, 0xfd, 0x00, 0x58), RAW = 128 * 1024 - 1;
export const zstdFrame = (data: Uint8Array): Uint8Array => {
  const parts: Uint8Array[] = [FRAME];
  for (let at = 0; at === 0 || at < data.length; at += RAW) {
    const part = data.subarray(at, at + RAW), size = (part.length << 3) | (at + RAW >= data.length ? 1 : 0);
    parts.push(Uint8Array.of(size & 255, (size >> 8) & 255, size >> 16), part);
  }
  return join(parts);
};

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((n, i) => n === b[i]);
const sameSlots = (a: Slots, b: Slots) => JSON.stringify(a) === JSON.stringify(b);

/** The save with other things in its chests. `contents` is in the order `readWorld` gave them.
 *  Reads its own work back, and throws rather than hand over a file that is not exactly that. */
export const writeWorld = (file: Uint8Array, contents: readonly Slots[]): Uint8Array =>
  guarded(() => {
    const { all, entry, body } = entitiesOf(file);
    if (entry.length >= SHORTEST && xxh3low(file.subarray(entry.start, entry.start + entry.length)) !== entry.hash) throw new SaveError("unreadable");
    const records = readRecords(body);
    if (records.length !== contents.length || records.some((r, i) => r.chest.slots.length !== contents[i].length)) throw new SaveError("unreadable");
    if (records.every((r, i) => sameSlots(r.chest.slots, contents[i]))) return file.slice();

    // Everything that is not a changed chest's items goes over as it is.
    const parts: Uint8Array[] = [];
    let from = 0;
    records.forEach((record, i) => {
      if (sameSlots(record.chest.slots, contents[i])) return;
      parts.push(body.subarray(from, record.items), writeItems(contents[i]));
      from = record.end;
    });
    parts.push(body.subarray(from));
    const entities = join(parts);
    const blocks = all.entries.map((e) => {
      const raw = file.subarray(e.start, e.start + e.length);
      if (e !== entry) return { ...e, raw };
      const next = join([raw.subarray(0, BLOCK_HEAD), raw[9] === 1 ? zstdFrame(entities) : entities]);
      return { ...e, raw: next, hash: xxh3low(next) };
    });

    const head = file.slice(0, 0x30), packed = blocks.reduce((sum, b) => sum + b.raw.length, head.length);
    const table = Math.ceil(packed / PAD) * PAD;
    const rows = new Uint8Array(blocks.length * ENTRY), view = viewOf(rows), names = blocks.map((b) => new TextEncoder().encode(b.name));
    let start = head.length, name = rows.length;
    blocks.forEach((b, i) => {
      [name - i * ENTRY, names[i].length, start, b.raw.length, b.hash].forEach((n, j) => view.setUint32(i * ENTRY + j * 4, n, true));
      start += b.raw.length;
      name += names[i].length;
    });
    const out = join([head, ...blocks.map((b) => b.raw), new Uint8Array(table - packed), rows, ...names]);
    viewOf(out).setUint32(8, out.length, true);
    viewOf(out).setUint32(TABLE, table - TABLE, true);

    const back = entitiesOf(out), read = readRecords(back.body);
    const kept = back.all.entries.length === all.entries.length && back.all.entries.every((e, i) => e.name === all.entries[i].name && (e.name === ENTITIES || same(out.subarray(e.start, e.start + e.length), file.subarray(all.entries[i].start, all.entries[i].start + all.entries[i].length))));
    if (!kept || !same(back.body, entities) || read.length !== contents.length || !read.every((r, i) => sameSlots(r.chest.slots, contents[i]))) throw new SaveError("unreadable");
    return out;
  });
