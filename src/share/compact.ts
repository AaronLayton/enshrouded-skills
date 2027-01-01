// Our own short links: the whole build in about 80 characters, with no
// database behind it. Two bits per node id, so a link never expires and can be
// read by anything that has the tree.
//
//   byte 0        format version (1)
//   byte 1        player level, or 0 when the build has no budget
//   byte 2        explored biomes, one bit each, in BIOMES order
//   bytes 3..     node levels (0-3), four per byte, for ids 1, 2, 3, ...
import { BIOMES, SkillNodes, type SkillBuild, type SkillSelection } from "../core";
import { inUnlockOrder } from "./order";

const VERSION = 1;

const toBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromBase64Url = (text: string) =>
  Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

export const encodeCompact = (levels: SkillSelection, budget: { playerLevel?: number; unlockedBiomes?: string[] } = {}): string => {
  const ids = Object.keys(levels).map(Number).filter((id) => Number.isInteger(id) && id > 0);
  const last = Math.max(0, ...ids);
  const bytes = new Uint8Array(3 + Math.ceil(last / 4));
  bytes[0] = VERSION;
  bytes[1] = budget.playerLevel ?? 0;
  BIOMES.forEach((biome, i) => {
    if (budget.unlockedBiomes?.includes(biome.id)) bytes[2] |= 1 << i;
  });
  for (const id of ids) bytes[3 + ((id - 1) >> 2)] |= Math.min(3, levels[id]) << (((id - 1) & 3) * 2);
  return toBase64Url(bytes);
};

/** Null for anything that is not one of our links. */
export const decodeCompact = (text: string): SkillBuild | null => {
  let bytes: Uint8Array;
  try {
    bytes = fromBase64Url(text);
  } catch {
    return null;
  }
  if (bytes.length < 3 || bytes[0] !== VERSION) return null;
  const levels: SkillSelection = {};
  for (let i = 3; i < bytes.length; i++) {
    for (let slot = 0; slot < 4; slot++) {
      const level = (bytes[i] >> (slot * 2)) & 3;
      if (level) levels[String((i - 3) * 4 + slot + 1)] = level;
    }
  }
  const ordered = inUnlockOrder(levels, SkillNodes);
  return {
    skills: Object.keys(levels).length === ordered.length ? ordered : Object.keys(levels),
    skillLevels: levels,
    ...(bytes[1] ? { playerLevel: bytes[1], unlockedBiomes: BIOMES.filter((_, b) => bytes[2] & (1 << b)).map((b) => b.id) } : {}),
  };
};
