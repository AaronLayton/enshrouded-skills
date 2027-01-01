import { DEFAULT_SKILL_TEXT_LOCALE, loadSkillText, resolveSkillTextLocale } from "../core";
import en from "./en.json";
import extra from "./extra.json";

// Most interface text is the game's own wording in each language; the rest
// comes from enshrouded-skill-tree.com's translations. extra.json holds the
// lines only this site has, and extra/ the same in the other languages.
export type TextKey = keyof typeof en | keyof typeof extra;
type Messages = Partial<Record<TextKey, string>>;

const loaders = import.meta.glob<{ default: Messages }>(["./*.json", "!./en.json", "!./extra.json"]);
const extras = import.meta.glob<{ default: Messages }>("./extra/*.json");
const loaded = new Map<string, Messages>([["en", en]]);

export const loadLocale = async (locale: string): Promise<string> => {
  const code = resolveSkillTextLocale(locale);
  if (!loaded.has(code)) {
    const [messages, own] = await Promise.all([loaders[`./${code}.json`](), extras[`./extra/${code}.json`](), loadSkillText(code)]);
    loaded.set(code, { ...messages.default, ...own.default });
  }
  return code;
};

export const translate = (locale: string, key: TextKey, values: Record<string, string | number> = {}): string => {
  const text = loaded.get(locale)?.[key] ?? (en as Messages)[key] ?? (extra as Messages)[key] ?? key;
  return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name] ?? ""));
};

export const detectLocale = (saved: string | undefined): string => {
  const first = location.pathname.split("/")[1];
  if (first && /^[a-z]{2}(-[a-z]{2})?$/i.test(first)) return resolveSkillTextLocale(first);
  return saved ?? resolveSkillTextLocale(navigator.language) ?? DEFAULT_SKILL_TEXT_LOCALE;
};
