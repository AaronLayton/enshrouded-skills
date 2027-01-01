// The tree as the renderer sees it: where every node and link sits (app units
// around the tree's centre) and which art it uses. Nothing here changes while
// the app runs.
import { SkillNodes, getBaseLinesToDraw, getLinesToDraw, resolveBaseAnchor, resolveNodePosition } from "../core";
import nodeArt from "./nodeArt.json";
import { APP_TO_UI, NODES, type NodeClass, type NodeKind } from "./config";

export type SceneNode = {
  id: string;
  type: string;
  x: number;
  y: number;
  kind: NodeKind;
  cls: NodeClass;
  icon?: string;
  iconOff?: string;
  /** Radius of the drawn disc, app units. */
  radius: number;
  maxLevel: number;
};
export type SceneRoot = { id: string; x: number; y: number };
export type SceneLink = {
  a: string;
  /** The other node, or null when the link ends on the centre ring. */
  b: string | null;
  ax: number;
  ay: number;
  bx: number;
  by: number;
};

const art = nodeArt as Record<string, { kind: NodeKind; cls: NodeClass; icon?: string; iconOff?: string }>;

// The disc fills this much of its texture.
export const DISC_FRACTION: Record<NodeKind, number> = { ActiveSkill: 112 / 128, PassiveSkill: 66 / 88, Attribute: 66 / 88 };

export const nodes: SceneNode[] = Object.values(SkillNodes.nodes).map((node) => {
  const { x, y } = resolveNodePosition(node);
  const look = art[node.id] ?? { kind: "Attribute" as const, cls: "Neutral" as const };
  return {
    id: node.id,
    type: node.type,
    x,
    y,
    kind: look.kind,
    cls: look.cls,
    icon: look.icon,
    iconOff: look.iconOff,
    radius: (NODES[look.kind].width / APP_TO_UI / 2) * DISC_FRACTION[look.kind],
    maxLevel: SkillNodes.types[node.type]?.maxLevel ?? 1,
  };
});

export const nodeById = new Map(nodes.map((node) => [node.id, node]));

export const roots: SceneRoot[] = [];
const rootKeys = new Set<string>();

export const links: SceneLink[] = [
  ...getBaseLinesToDraw().map(([id]) => {
    const node = nodeById.get(id)!;
    const anchor = resolveBaseAnchor(SkillNodes.nodes[id]);
    const key = `${anchor.x.toFixed(1)},${anchor.y.toFixed(1)}`;
    if (!rootKeys.has(key)) {
      rootKeys.add(key);
      roots.push({ id: `root-${id}`, x: anchor.x, y: anchor.y });
    }
    return { a: id, b: null, ax: node.x, ay: node.y, bx: anchor.x, by: anchor.y };
  }),
  ...getLinesToDraw().map(([a, b]) => {
    const from = nodeById.get(a)!;
    const to = nodeById.get(b)!;
    return { a, b, ax: from.x, ay: from.y, bx: to.x, by: to.y };
  }),
];

const xs = nodes.map((n) => n.x);
const ys = nodes.map((n) => n.y);
export const bounds = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
