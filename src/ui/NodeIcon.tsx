// A skill's medallion as it appears on the tree, cut from the same atlas.
import type { CSSProperties } from "react";
import atlas from "../render/atlas.json";
import { NODES, type NodeState } from "../render/config";
import type { SceneNode } from "../render/scene";

const rects = atlas.rects as unknown as Record<string, [number, number, number, number]>;

const sprite = (name: string, scale: number, filter?: string): CSSProperties => {
  const [x, y, w, h] = rects[name];
  const px = (v: number) => `calc(${(v * scale).toFixed(2)} * var(--px))`;
  return {
    width: px(w),
    height: px(h),
    backgroundImage: "url(/game/atlas.webp)",
    backgroundSize: `${px(atlas.width)} ${px(atlas.height)}`,
    backgroundPosition: `${px(-x)} ${px(-y)}`,
    filter,
  };
};

export const NodeIcon = ({ node, state }: { node: SceneNode; state: NodeState }) => {
  const style = NODES[node.kind];
  const disc = `${style.texture}_${state}`;
  // An active skill's disc is 107 px across on a 1440p screen.
  const scale = (style.width / 155) * (122 / rects[disc][2]);
  const icon = state === "outofreach" ? node.iconOff : node.icon;
  return (
    <span className="node-icon" aria-hidden="true">
      <span style={sprite(disc, scale)} />
      {icon && <span style={sprite(icon, (122 * 0.75) / 128, state === "inreach" ? "brightness(.66)" : undefined)} />}
    </span>
  );
};
