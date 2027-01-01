// The game writes the player's own key into skill text. The imported text has
// the action's name instead, so this puts back the game's default keys.
import { SkillNodes } from "../core";

const DEFAULT_KEYS: Record<string, string> = {
  "[Use Item]": "[LMB]",
  "[Block and Parry]": "[RMB]",
  "[Ready ranged weapon]": "[Q]",
  "[Special Ability]": "[R]",
  "[Contextual Action]": "[E]",
  "[Jump]": "[SPACE]",
};

export const withKeys = (html: string, type: string, locale: string): string => {
  const metadata = SkillNodes.types[type];
  const values: Record<string, unknown> = metadata?.gameValues ?? {};
  const local: Record<string, unknown> = (metadata?.gameLocaleValues as Record<string, { gameValues?: Record<string, unknown> }> | undefined)?.[locale]?.gameValues ?? {};
  for (const [name, action] of Object.entries(values)) {
    const key = typeof action === "string" ? DEFAULT_KEYS[action] : undefined;
    if (key) html = html.replaceAll(String(local[name] ?? action), key);
  }
  return html;
};
