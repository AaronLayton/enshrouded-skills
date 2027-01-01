import { describe, expect, it } from "vitest";
import { BIOMES, SkillNodes, buildToSelection, encodeSkillBuild, selectionToBuild, type SkillSelection } from "../core";
import { decodeCompact, encodeCompact } from "./compact";
import { LEGACY_SITE, legacyLink, readParams, readPasted } from "./links";
import { nodes } from "../render/scene";

const everything: SkillSelection = Object.fromEntries(nodes.map((n) => [n.id, n.maxLevel]));
const ID = "0123456789abcdef01234567";

describe("compact links", () => {
  it("has room for every node and level in the tree", () => {
    for (const node of nodes) {
      expect(node.maxLevel, node.id).toBeLessThanOrEqual(3);
      expect(Number(node.id) > 0 && Number.isInteger(Number(node.id)), node.id).toBe(true);
    }
  });
  it("round-trips a full build and stays short", () => {
    const text = encodeCompact(everything);
    expect(text).toMatch(/^[\w-]+$/);
    expect(text.length).toBeLessThan(110);
    expect(decodeCompact(text)!.skillLevels).toEqual(everything);
  });
  it("round-trips the budget", () => {
    const unlockedBiomes = [BIOMES[0].id, BIOMES[2].id];
    const build = decodeCompact(encodeCompact({ "1": 1 }, { playerLevel: 17, unlockedBiomes }))!;
    expect(build.playerLevel).toBe(17);
    expect(build.unlockedBiomes).toEqual(unlockedBiomes);
  });
  it("refuses anything else", () => {
    for (const text of ["", "!!!", "AA", "hello", ID]) expect(decodeCompact(text), text).toBeNull();
  });
});

describe("links from enshrouded-skill-tree.com", () => {
  const levels: SkillSelection = Object.fromEntries(Object.keys(everything).slice(0, 12).map((id) => [id, 1]));
  const code = encodeSkillBuild(selectionToBuild(levels, {}));

  it("reads a build code, also when its + signs became spaces", () => {
    for (const query of [`code=${encodeURIComponent(code)}`, `code=${code}`]) {
      const source = readParams(new URLSearchParams(query));
      expect(source.kind === "build" && buildToSelection(source.build)).toEqual(levels);
    }
  });
  it("recognises short codes", () => {
    expect(readParams(new URLSearchParams(`shortCode=${ID}`))).toEqual({ kind: "shortCode", id: ID });
    expect(readParams(new URLSearchParams("shortCode=nope"))).toEqual({ kind: "invalid" });
  });
  it("accepts whatever is pasted", () => {
    expect(readPasted(`${LEGACY_SITE}/de/?shortCode=${ID}`)).toEqual({ kind: "shortCode", id: ID });
    expect(readPasted(ID)).toEqual({ kind: "shortCode", id: ID });
    expect(readPasted(code).kind).toBe("build");
    expect(readPasted(encodeCompact(levels)).kind).toBe("build");
    expect(readPasted(legacyLink(levels, {})).kind).toBe("build");
    expect(readPasted("   ").kind).toBe("none");
    expect(readPasted("https://example.com/?x=1").kind).toBe("invalid");
  });
  it("writes links their site can read", () => {
    const url = new URL(legacyLink(levels, {}));
    expect(url.origin).toBe(LEGACY_SITE);
    const build = JSON.parse(atob(url.searchParams.get("code")!));
    expect([...build.skills].sort()).toEqual(Object.keys(levels).sort());
    expect(build.skills.every((id: string) => SkillNodes.nodes[id])).toBe(true);
  });
});
