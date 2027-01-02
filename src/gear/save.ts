// Reads a character save (character0.ksd in the Steam or Saved Games folder). It is
// only ever read, and only in this browser.
//
// A save is a small table of named blocks, each zstd-compressed. The
// "player_character" block starts with a fixed head (level, experience, skill
// count), then skills, active effects, worn items and the two bags.
import { decompress } from "fzstd";
import { SkillNodes } from "../core";
import type { Person } from "../figure/Figure";

/** Where an item was: worn, on the action bar, or in a bag. */
export type Place = "worn" | "bar" | "bag";
export type SavedItem = {
  id: number;
  place: Place;
  slot: number;
  count: number;
  level?: number;
  /** Enhancements the item can take, and how many it has. */
  max?: number;
  up?: number;
  /** The bow or staff, arrow or spell in use. */
  held?: boolean;
};
export type Character = {
  playerLevel: number;
  /** Our node ids; only skills that are bought now. */
  skills: Record<string, number>;
  unknownSkills: number;
  items: SavedItem[];
  look: Person;
};

export class SaveError extends Error {
  constructor(readonly reason: "not-a-save" | "no-character" | "no-world" | "old-world" | "unreadable") {
    super(reason);
    this.name = "SaveError";
  }
}

const MAGIC = "SV2C";
const TABLE = 0x28;
const MAX_BLOCK = 64 * 1024 * 1024;

class Reader {
  at = 0;
  private view: DataView;
  constructor(bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  u8 = () => this.view.getUint8(this.at++);
  u16 = () => this.view.getUint16((this.at += 2) - 2, true);
  u32 = () => this.view.getUint32((this.at += 4) - 4, true);
  skip = (bytes: number) => void (this.at += bytes);
}

/** The named blocks of a save, unpacked. */
export const readBlock = (file: Uint8Array, wanted: string): Uint8Array | null => {
  if (file.length < 0x30 || String.fromCharCode(...file.subarray(0, 4)) !== MAGIC) throw new SaveError("not-a-save");
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const table = TABLE + view.getUint32(TABLE, true);
  const count = view.getUint32(TABLE + 4, true);
  for (let i = 0; i < count && table + (i + 1) * 20 <= file.length; i++) {
    const entry = table + i * 20;
    const name = entry + view.getUint32(entry, true);
    if (new TextDecoder().decode(file.subarray(name, name + view.getUint32(entry + 4, true))) !== wanted) continue;
    const start = view.getUint32(entry + 8, true);
    const block = file.subarray(start, start + view.getUint32(entry + 12, true));
    const body = block.subarray(14);
    if (block[9] !== 1) return body;
    const unpacked = decompress(body);
    if (unpacked.length > MAX_BLOCK) throw new SaveError("unreadable");
    return unpacked;
  }
  return null;
};

const nodeByGameId = new Map(Object.entries(SkillNodes.nodes).map(([id, node]) => [Number(node.gameNodeId), id]));

// Worn slots are bits of a mask. Bits above these three groups hold which bag
// slot is in hand, as a number each.
const WORN_BITS = 16;
const MASK_BITS = 19;
const ACTION_BAR = { from: 16, to: 32 };
const BACKPACK_FROM = 40;
// What is in hand is counted in bag slots only, past the action bar's sixteen.
const bagSlot = (index: number) => (index < ACTION_BAR.from ? index : index + ACTION_BAR.to - ACTION_BAR.from);

const readItem = (r: Reader, place: Place): SavedItem => {
  const item: SavedItem = { place, slot: r.u8(), id: r.u32(), count: r.u16() };
  const has = r.u8();
  if (has & ~63) throw new SaveError("unreadable");
  if (has & 1) item.level = r.u8();
  if (has & 2) r.skip(8);
  if (has & 4) r.skip(8);
  if (has & 8) r.skip(4);
  if (has & 16) [item.max, item.up] = [r.u8(), r.u8()];
  if (has & 32) r.skip(5);
  return item;
};

export const readCharacter = (file: Uint8Array): Character => {
  let block: Uint8Array | null;
  try {
    block = readBlock(file, "player_character");
  } catch (error) {
    throw error instanceof SaveError ? error : new SaveError("unreadable");
  }
  if (!block) throw new SaveError("no-character");
  const r = new Reader(block);
  try {
    // Before the level: which body, voice, face and hair, and five colours.
    r.at = 5;
    const look: Person = { face: r.u32(), hair: r.u32(), beard: r.u32(), colors: [r.u32(), r.u32(), r.u32(), r.u32(), r.u32()] };
    r.at = 0x3a;
    const playerLevel = r.u32();
    r.skip(4);
    const skills: Character["skills"] = {};
    let unknownSkills = 0;
    const skillCount = r.u32();
    if (playerLevel > 255 || skillCount > 2000) throw new SaveError("unreadable");
    for (let i = 0; i < skillCount; i++) {
      const id = nodeByGameId.get(r.u32());
      const level = r.u8();
      // Level 0 is a skill that was bought once and refunded.
      if (!level) continue;
      if (id) skills[id] = level;
      else unknownSkills++;
    }

    const effects = r.u32();
    if (effects > 1000) throw new SaveError("unreadable");
    for (let i = 0; i < effects; i++) {
      r.skip(20);
      const has = r.u16();
      if (has & ~0x1e) throw new SaveError("unreadable");
      r.skip((has & 2 ? 4 : 0) + (has & 4 ? 4 : 0) + (has & 8 ? 1 : 0) + (has & 16 ? 8 : 0));
    }

    const items: SavedItem[] = [];
    const worn = r.u32();
    if (worn >>> MASK_BITS) throw new SaveError("unreadable");
    for (let bit = 0; bit < WORN_BITS; bit++) if (worn & (1 << bit)) items.push({ ...readItem(r, "worn"), slot: bit });
    const held = new Set<number>();
    for (let bit = WORN_BITS; bit < MASK_BITS; bit++) if (worn & (1 << bit)) held.add(bagSlot(r.u16()));

    r.skip(1);
    const main = r.u8();
    r.skip(1);
    const extra = r.u8();
    for (let i = 0; i < main + extra; i++) {
      const item = readItem(r, "bag");
      if (i < main && item.slot >= ACTION_BAR.from && item.slot < ACTION_BAR.to) item.place = "bar";
      // A backpack's slots count on from the character's own forty.
      if (i >= main) item.slot += BACKPACK_FROM;
      if (held.has(item.slot)) item.held = true;
      // An emptied slot remembers what was in it.
      if (item.count) items.push(item);
    }
    return { playerLevel, skills, unknownSkills, items, look };
  } catch (error) {
    throw error instanceof SaveError ? error : new SaveError("unreadable");
  }
};
