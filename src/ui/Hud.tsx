import { getTotalStats } from "../core";
import { useStore, summary } from "../state/store";
import { play } from "../audio/sounds";
import type { TextKey } from "../i18n";
import { Key, Medallion } from "./bits";

export type T = (key: TextKey, values?: Record<string, string | number>) => string;

const TABS = [
  ["social", "O", 580],
  ["world", "M", 784],
  ["journal", "J", 1000],
  ["crafting", "V", 1235],
  ["backpack", "B", 1484],
  // Not one of the game's own.
  ["chests", "K", 1620],
  ["character", "N", 1749],
  ["skills", "H", 1983],
] as const;
export type Page = "skills" | "character" | "backpack" | "chests" | "world";
const PAGES = new Set<string>(["skills", "character", "backpack", "chests", "world"] satisfies Page[]);
export const PAGE_KEYS = new Map<string, Page>(TABS.filter(([name]) => PAGES.has(name)).map(([name, key]) => [key, name as Page]));
export const OTHER_TAB_KEYS = new Set<string>(TABS.filter(([name]) => !PAGES.has(name)).map(([, key]) => key));

export const TopBar = ({ t, page, keysHidden, onPage, onOtherTab }: { t: T; page: Page; keysHidden: boolean; onPage: (page: Page) => void; onOtherTab: () => void }) => (
  <nav className="top-bar" data-keys={keysHidden ? "off" : undefined}>
    <ul>
      <li className="tab-end"><Key>Q</Key></li>
      {TABS.map(([name, key]) => (
        <li key={name}>
          <button type="button" className="tab" data-page={PAGES.has(name) || undefined} aria-current={name === page ? "page" : undefined} tabIndex={PAGES.has(name) ? undefined : -1} onClick={PAGES.has(name) ? () => onPage(name as Page) : onOtherTab}>
            <Key>{key}</Key>
            {t(name)}
          </button>
        </li>
      ))}
      <li className="tab-end"><Key>E</Key></li>
    </ul>
  </nav>
);

export const Points = ({ t }: { t: T }) => {
  const state = useStore((s) => s);
  const { used, left } = summary(state);
  return (
    <section className="points" aria-live="polite">
      <Medallion />
      <dl>
        <div><dt>{t("inUse")}</dt> <dd>{used}</dd></div>
        <div className="available"><dt>{t("available")}</dt> <dd data-over={left < 0 || undefined}>{left}</dd></div>
      </dl>
    </section>
  );
};

// In the game's order.
const STATS = [
  ["CONS", "constitution"],
  ["SPIRIT", "spirit"],
  ["ENDURANCE", "endurance"],
  ["STR", "strength"],
  ["DEX", "dexterity"],
  ["INT", "intelligence"],
] as const;
export const Stats = ({ t }: { t: T }) => {
  const levels = useStore((s) => s.levels);
  const flame = useStore((s) => s.flameLevel);
  const totals = getTotalStats(levels, flame);
  return (
    <dl className="stats">
      {STATS.map(([stat, name]) => (
        <div key={stat}><dt>{t(name)}</dt><dd>{totals[stat]}</dd></div>
      ))}
    </dl>
  );
};

type Tool = { key: string; label: string; onClick: () => void; id: string };
export const Tools = ({ tools }: { tools: Tool[] }) => (
  <div className="tools">
    {tools.map(({ key, label, onClick, id }) => (
      <button key={id} type="button" className="hint" data-tool={id} onClick={() => { void play("click"); onClick(); }}>
        <Key>{key}</Key> <span>{label}</span>
      </button>
    ))}
  </div>
);

export const Legend = ({ t, onZoom, onClose }: { t: T; onZoom: (direction: 1 | -1) => void; onClose: () => void }) => (
  <div className="legend">
    <span className="hint">
      <button type="button" aria-label={`${t("zoom")} −`} onClick={() => onZoom(-1)}><img src="/game/mouse_hint_wheel_down.webp" alt="" /></button>
      <button type="button" aria-label={`${t("zoom")} +`} onClick={() => onZoom(1)}><img src="/game/mouse_hint_wheel_up.webp" alt="" /></button>
      {t("zoom")}
    </span>
    <button type="button" className="hint" onClick={onClose}><Key>ESC</Key> {t("close")}</button>
  </div>
);
