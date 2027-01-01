// Reading and writing build links. The query parameters are the ones
// enshrouded-skill-tree.com uses, so swapping the domain of a link works in
// both directions:
//
//   ?shortCode=<id>   a build stored in their database (read only, see api/code.ts)
//   ?code=<base64>    the whole build, in their format
//   ?focus=<node>     opens one skill
//   ?b=<compact>      our own short form (see compact.ts)
//   &g=<gear>&n=<name>  with ?b=, what the build wears and what it is called
import { decodeSkillBuild, encodeSkillBuild, selectionToBuild, type SkillBuild, type SkillSelection } from "../core";
import { decodeGear, encodeGear, type Gear } from "../gear/gear";
import { decodeCompact, encodeCompact } from "./compact";

export const LEGACY_SITE = "https://www.enshrouded-skill-tree.com";
const SHORT_CODE = /^[0-9a-f]{24}$/i;

export type BuildSource =
  | { kind: "build"; build: SkillBuild; gear?: Gear; name?: string }
  | { kind: "shortCode"; id: string }
  | { kind: "none" }
  | { kind: "invalid" };

const fromCode = (code: string): BuildSource => {
  try {
    // A "+" in an unescaped query string arrives as a space.
    return { kind: "build", build: decodeSkillBuild(code.trim().replace(/ /g, "+")) };
  } catch {
    return { kind: "invalid" };
  }
};

export const readParams = (params: URLSearchParams): BuildSource => {
  const compact = params.get("b");
  if (compact) {
    const build = decodeCompact(compact);
    if (!build) return { kind: "invalid" };
    // Skills still load when the gear part of a link was cut short.
    return { kind: "build", build, gear: decodeGear(params.get("g") ?? "") ?? {}, name: params.get("n") ?? "" };
  }
  const shortCode = params.get("shortCode");
  if (shortCode) return SHORT_CODE.test(shortCode) ? { kind: "shortCode", id: shortCode.toLowerCase() } : { kind: "invalid" };
  const code = params.get("code");
  return code ? fromCode(code) : { kind: "none" };
};

/** Anything a person might paste: a link to either site, a short code or a build code. */
export const readPasted = (text: string): BuildSource => {
  const value = text.trim();
  if (!value) return { kind: "none" };
  if (SHORT_CODE.test(value)) return { kind: "shortCode", id: value.toLowerCase() };
  const query = value.indexOf("?");
  if (query >= 0) {
    const source = readParams(new URLSearchParams(value.slice(query + 1).split("#")[0]));
    return source.kind === "none" ? { kind: "invalid" } : source;
  }
  const build = decodeCompact(value);
  return build ? { kind: "build", build } : fromCode(value);
};

export const resolveShortCode = async (id: string, signal?: AbortSignal): Promise<SkillBuild> => {
  const response = await fetch(`/api/code?id=${id}`, { signal });
  if (!response.ok) throw new Error(response.status === 404 ? "not-found" : "unavailable");
  const { code } = (await response.json()) as { code: string };
  return decodeSkillBuild(code);
};

type Budget = { playerLevel?: number; unlockedBiomes?: string[] };
export const compactLink = (origin: string, levels: SkillSelection, budget: Budget, { gear = {}, name = "" }: { gear?: Gear; name?: string } = {}) => {
  const params = new URLSearchParams({ b: encodeCompact(levels, budget) });
  const worn = encodeGear(gear);
  if (worn) params.set("g", worn);
  if (name.trim()) params.set("n", name.trim());
  return `${origin}/?${params}`;
};
export const legacyLink = (levels: SkillSelection, budget: Budget) =>
  `${LEGACY_SITE}/?code=${encodeURIComponent(encodeSkillBuild(selectionToBuild(levels, budget)))}`;
