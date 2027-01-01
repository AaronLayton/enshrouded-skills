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
  ["character", "N", 1749],
  ["skills", "H", 1983],
] as const;
export const OTHER_TAB_KEYS = new Set<string>(TABS.filter(([name]) => name !== "skills").map(([, key]) => key));

export const TopBar = ({ t, keysHidden, onOtherTab }: { t: T; keysHidden: boolean; onOtherTab: () => void }) => (
  <nav className="top-bar" data-keys={keysHidden ? "off" : undefined}>
    <ul>
      <li className="tab-end"><Key>Q</Key></li>
      {TABS.map(([name, key]) => (
        <li key={name}>
          <button type="button" className="tab" aria-current={name === "skills" ? "page" : undefined} tabIndex={name === "skills" ? undefined : -1} onClick={name === "skills" ? undefined : onOtherTab}>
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
