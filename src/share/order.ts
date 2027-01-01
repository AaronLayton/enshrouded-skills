import type { SkillNodesType, SkillSelection } from "../core";

/** Selected ids in an order they could be bought, from the centre outwards. */
export const inUnlockOrder = (levels: SkillSelection, tree: SkillNodesType): string[] => {
  const order = Object.keys(levels).filter((id) => tree.nodes[id]?.base);
  const seen = new Set(order);
  for (const id of order) {
    for (const next of tree.edges[id] ?? []) {
      if (levels[next] && !seen.has(next)) {
        seen.add(next);
        order.push(next);
      }
    }
  }
  return order;
};
