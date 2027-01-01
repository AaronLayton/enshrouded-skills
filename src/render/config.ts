// The skill tree's own look, as the game configures it (menu.skilltree in
// Enshrouded's UI bundle). Lengths are in the game's UI units unless noted.
// Colours are straight RGBA (0..1); `intensity` can push them past white.

export type Rgba = readonly [number, number, number, number];
export type NodeClass = "Mage" | "Warrior" | "Ranger" | "Neutral";
export type NodeKind = "ActiveSkill" | "PassiveSkill" | "Attribute";
export type NodeState = "outofreach" | "inreach" | "activated";

const rgba = (r: number, g: number, b: number, a = 255, intensity = 1): Rgba => [
  (r / 255) * intensity,
  (g / 255) * intensity,
  (b / 255) * intensity,
  a / 255,
];

// One app layout unit (src/core positions) is this many game units.
export const APP_TO_UI = 1 / 0.33809;
// Screen pixels per app unit, per zoom step, on a 1440 px tall screen.
export const PX_PER_ZOOM = 1.009;
export const REFERENCE_HEIGHT = 1440;

export const ZOOM_STEPS = [2.3, 1.5] as const;
// The view opens slightly further out and settles into the first step.
export const ZOOM_ON_OPEN = 1.975;

export const PULSE_PERIOD = 3;

// The game's own tints, (27, 24, 73) and (118, 37, 103), less what its tone
// mapping takes off them on screen.
// A layer moves by (1 - parallax) of the tree's own movement.
export const BACKGROUND = [
  { size: 10000, parallax: 0.7, tint: rgba(26, 19, 70, 255) },
  { size: 7000, parallax: 0.3, tint: rgba(97, 25, 90, 201) },
] as const;

export const CENTER_RING_RADIUS = 837;

export const GLOW: Record<NodeClass, { idle: Rgba; activated: Rgba }> = {
  Mage: { idle: rgba(62, 91, 121, 128), activated: rgba(64, 136, 213, 255, 1.3) },
  Warrior: { idle: rgba(136, 56, 56, 128), activated: rgba(229, 31, 31, 255, 1.4) },
  Ranger: { idle: rgba(109, 153, 77, 110), activated: rgba(103, 182, 44, 255, 1.5) },
  Neutral: { idle: rgba(141, 109, 39, 128), activated: rgba(255, 177, 0, 255) },
};

export const NODES: Record<
  NodeKind | "Root",
  { width: number; glowScale: number; focusScale: number; linkTrim: number; texture: string }
> = {
  Root: { width: 160, glowScale: 1, focusScale: 1.1, linkTrim: 0, texture: "skillnode_starting" },
  Attribute: { width: 50, glowScale: 1.4, focusScale: 1.3, linkTrim: 0, texture: "skillnode_attribute" },
  PassiveSkill: { width: 90, glowScale: 1.4, focusScale: 1.3, linkTrim: 0.2, texture: "skillnode_passiveskill" },
  ActiveSkill: { width: 155, glowScale: 1.5, focusScale: 1.2, linkTrim: 0.2, texture: "skillnode_activeskill" },
};
export const SKILL_ICON_SCALE = 0.75;
export const SKILL_ICON_REFERENCE_HEIGHT = 128;

export type LinkState = "active" | "toCandidate" | "inactive";
type Range = readonly [low: number, high: number];
type Strand = { texture: string; tint: Rgba; thickness: Range; alpha: Range };
// Ranges run from the pulse's low point to its high point.
export const LINKS: Record<LinkState, { core: Strand; glow?: Strand }> = {
  active: {
    core: { texture: "skillnode_connection", tint: rgba(255, 164, 220, 184), thickness: [18, 20], alpha: [0.5, 1] },
    glow: { texture: "skillnode_connection_glow", tint: rgba(145, 29, 78, 255, 1.2), thickness: [60, 80], alpha: [0.6, 0.7] },
  },
  toCandidate: {
    core: { texture: "skillnode_connection_inactive", tint: rgba(246, 96, 171, 227), thickness: [15, 20], alpha: [0.2, 0.7] },
    glow: { texture: "skillnode_connection", tint: rgba(237, 59, 148, 227), thickness: [20, 20], alpha: [0.3, 0.5] },
  },
  inactive: {
    core: { texture: "skillnode_connection_inactive", tint: rgba(86, 79, 132, 240), thickness: [10, 15], alpha: [1, 1] },
  },
};

// The pill behind a class name and the name itself, as they end up on screen
// after the game's own brightening.
type Rgb = readonly [number, number, number];
type HintColors = { pill: string; ink: Rgb };
export type ClassHint = { nameKey: string; degrees: number; distance: number } & HintColors;
const RANGER: HintColors = { pill: "80,122,50", ink: [150, 250, 92] };
const MAGE: HintColors = { pill: "62,92,158", ink: [120, 205, 254] };
const MAGE_DIM: HintColors = { pill: "42,66,114", ink: [100, 190, 250] };
const WARRIOR: HintColors = { pill: "106,30,52", ink: [246, 92, 108] };
const hint = (nameKey: string, degrees: number, distance: number, colors: HintColors): ClassHint => ({
  nameKey,
  degrees,
  distance,
  ...colors,
});
// Clockwise from the upper left, the order they fade in. Distances are from
// the centre ring.
export const CLASS_HINTS: readonly ClassHint[] = [
  hint("survivor", 225, 1800, RANGER),
  hint("beastmaster", 255, 1700, RANGER),
  hint("ranger", 285, 1850, RANGER),
  hint("assassin", 315, 1900, RANGER),
  hint("trickster", 345, 1650, MAGE_DIM),
  hint("wizard", 15, 1900, MAGE),
  hint("healer", 45, 1600, MAGE),
  hint("battlemage", 75, 1500, MAGE_DIM),
  hint("tank", 105, 1750, WARRIOR),
  hint("warrior", 135, 1850, WARRIOR),
  hint("barbarian", 165, 2100, WARRIOR),
  hint("athlete", 195, 1800, WARRIOR),
];
