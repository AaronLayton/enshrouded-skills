// The Character and Backpack pages, laid out like the game's. The gold-framed
// panel on the right is the planner: totals, the list to choose from, and the
// piece being changed.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { getNodeName, getTotalStats } from "../core";
import { bonusLevels, skillBoosts, type ItemClass, type Items, type SkillBoost } from "../gear/data";
import { SPELL_SLOTS, WEAPON_SLOTS, WORN, kindsFor, place, put, sameItem, type Gear, type GearItem } from "../gear/gear";
import { GOAL_NAMES, armorTotals, powerOf, strength, suggest, totals, type Goal } from "../gear/plan";
import type { SavedItem } from "../gear/save";
import { compactLink, readPasted, type BuildSource } from "../share/links";
import { dropBuild, keepBuild, useBuilds } from "../state/builds";
import { getState, setGear, setName, sharedBudget, summary, useStore } from "../state/store";
import { play } from "../audio/sounds";
import { FigureView } from "./FigureView";
import type { T } from "./Hud";
import { ItemInfo, Picture } from "./ItemInfo";
import { LoadSave } from "./LoadSave";
import { Key } from "./bits";

export type GearPageName = "character" | "backpack";
type View = { kind: "home" } | { kind: "item" | "list"; slot: number };
const HOME: View = { kind: "home" };
/** The hover card: an item, and the box it belongs to. */
export type Tip = { item: GearItem; worn: boolean; box: DOMRect } | null;

const LEFT: readonly (readonly number[])[] = [[16], [12], [15], [13, 14], [10, 11]];
const RIGHT = [5, 6, 7, 8, 9];
const ARMOUR = RIGHT;
const ROW = 8;
/** The action bars sit in the middle of the save's slots. */
const BAR = Array.from({ length: 16 }, (_, i) => 16 + i);
/** What can be carried without a backpack. */
const BARE_BAG = 24;
const CLASSES = ["Warrior", "Ranger", "Mage"] as const;
const classText = (cls: ItemClass) => cls.toLowerCase() as "warrior" | "ranger" | "mage";

export const Slot = ({ items, item, glyph, label, count, number, mark, active, onTip, onClick, onRemove, more }: {
  items: Items;
  item?: GearItem | null;
  glyph?: string;
  label: string;
  count?: number;
  number?: number | string;
  mark?: boolean;
  active?: boolean;
  onTip: (box: DOMRect | null) => void;
  onClick: (event: ReactMouseEvent) => void;
  onRemove?: () => void;
  /** Anything else the button should carry. */
  more?: ButtonHTMLAttributes<HTMLButtonElement> & Partial<Record<`data-${string}`, string | number | boolean | undefined>>;
}) => (
  <button
    type="button"
    className="slot"
    data-rarity={item ? items.rarity(item) : undefined}
    data-active={active || undefined}
    aria-label={item ? `${label ? `${label}: ` : ""}${items.name(item.id)}${item.level ? `, ${items.say("level")} ${item.level}` : ""}${count && count > 1 ? ` ×${count}` : ""}` : `${label}: ${items.say("emptySlot")}`}
    onPointerEnter={(e) => e.pointerType === "mouse" && onTip(e.currentTarget.getBoundingClientRect())}
    onPointerLeave={() => onTip(null)}
    onFocus={(e) => e.currentTarget.matches(":focus-visible") && onTip(e.currentTarget.getBoundingClientRect())}
    onBlur={() => onTip(null)}
    onClick={onClick}
    onContextMenu={(e) => {
      e.preventDefault();
      onRemove?.();
    }}
    onKeyDown={(e) => {
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      e.preventDefault();
      onRemove?.();
    }}
    {...more}
  >
    {item ? <Picture items={items} id={item.id} /> : glyph && <img src={`/items/glyph-${glyph}.webp`} alt="" data-glyph data-empty />}
    {number !== undefined && <kbd>{number}</kbd>}
    {count !== undefined && count > 1 && <b>{count}</b>}
    {mark && <span className="icon icon-checkmark" />}
  </button>
);

/** Beside its slot, on whichever side has room, and never off the screen. */
export const TipCard = ({ tip, small, children }: { tip: { box: DOMRect }; small?: boolean; children: ReactNode }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<CSSProperties>({ visibility: "hidden" });
  useLayoutEffect(() => {
    const { width, height } = ref.current!.getBoundingClientRect();
    const { box } = tip, gap = 8;
    const right = box.right + gap + width <= innerWidth - gap;
    const top = Math.max(gap, Math.min(box.top, innerHeight - height - gap));
    setAt({ left: right ? box.right + gap : Math.max(gap, box.left - gap - width), top });
  }, [tip]);
  return <div ref={ref} className={small ? "item-tip is-small" : "item-tip"} role="tooltip" style={at}>{children}</div>;
};

const Boosts = ({ boosts, items, levels, locale, t, onShow }: { boosts: SkillBoost[]; items: Items; levels: Readonly<Record<string, number>>; locale: string; t: T; onShow: (slot: number) => void }) => {
  // A skill that is not bought gains nothing, so those come last.
  const order = [...boosts].sort((a, b) => Number(b.on) - Number(a.on) || Number(!levels[a.node]) - Number(!levels[b.node]) || a.need - b.need);
  if (!order.length) return null;
  return (
    <section>
      <h3>{t("boostsOn")}</h3>
      <ul className="boosts">
        {order.map((b, i) => (
          <li key={i} data-off={!levels[b.node] || !b.on || undefined}>
            <button type="button" onClick={() => onShow(b.slot)}>
              <b>+{b.levels}</b> {getNodeName(b.node, locale)}
              <small>{[items.name(b.from), !b.on && t("boostNeeds", { need: b.need, max: b.max }), !levels[b.node] && t("skillNotBought")].filter(Boolean).join(" · ")}</small>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
};

const PAGE = 80;
const Choices = ({ slot, items, owned, gear, t, onPick, onTip }: { slot: number; items: Items; owned: readonly SavedItem[]; gear: Gear; t: T; onPick: (item: GearItem) => void; onTip: (item: GearItem, box: DOMRect | null) => void }) => {
  const kinds = kindsFor(slot);
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState("");
  const [shown, setShown] = useState(PAGE);
  const searchId = useId();
  const all = useMemo(() => {
    // The game keeps several copies of many items; one that reads the same is the same here.
    const seen = new Set<string>();
    return items
      .choices(kinds)
      .map(items.finest)
      .filter((item) => {
        const face = JSON.stringify([items.name(item.id), item.level, items.armor(item), items.damage(item), items.values(item.id), items.perks(item)]);
        return !seen.has(face) && seen.add(face);
      })
      .sort((a, b) => strength(b, items) - strength(a, items) || (b.level ?? 0) - (a.level ?? 0) || items.name(a.id).localeCompare(items.name(b.id)));
  }, [items, slot]);
  const yours = useMemo(() => owned.filter((item) => kinds.includes(items.kind(item.id)!)).sort((a, b) => strength(b, items) - strength(a, items)), [items, owned, slot]);

  // Weapons are told apart by what they are, the rest by who wears them.
  const weapons = kinds.includes("melee") || kinds.includes("ranged");
  const groupOf = (item: GearItem) => (weapons ? items.type(item.id) : items.class(item.id)) ?? "";
  const groups = weapons ? [...new Set(all.map(groupOf))].sort() : CLASSES.filter((cls) => all.some((item) => groupOf(item) === cls));
  const wanted = query.trim().toLocaleLowerCase();
  const fits = (item: GearItem) => {
    if (only && groupOf(item) !== only) return false;
    if (!wanted) return true;
    return [items.name(item.id), items.type(item.id), ...items.perks(item).map((p) => p.name), ...items.values(item.id).map((v) => v.name)].some((text) => text.toLocaleLowerCase().includes(wanted));
  };
  const others = all.filter(fits), mine = yours.filter(fits);
  const row = (item: GearItem, key: string) => {
    const armor = items.armor(item);
    const main = armor ? `${armor[0]} / ${armor[1]}` : (items.block(item) ?? items.damage(item)?.total);
    const cls = items.class(item.id);
    const skills = items.perks(item).filter((p) => p.skill).map((p) => p.text);
    return (
      <li key={key}>
        <button
          type="button"
          data-rarity={items.rarity(item)}
          aria-pressed={!!gear[slot] && sameItem(gear[slot], item)}
          onClick={() => { onTip(item, null); onPick(item); }}
          onPointerEnter={(e) => e.pointerType === "mouse" && onTip(item, e.currentTarget.getBoundingClientRect())}
          onPointerLeave={() => onTip(item, null)}
        >
          <span className="tile"><Picture items={items} id={item.id} /></span>
          <span>{items.name(item.id)}<small>{[!!item.level && `${items.say("level")} ${item.level}`, weapons ? items.type(item.id) : cls && items.say(classText(cls)), ...skills].filter(Boolean).join(" · ")}</small></span>
          {main !== undefined && <b>{main}</b>}
        </button>
      </li>
    );
  };
  return (
    <div className="choices">
      <label className="sr-only" htmlFor={searchId}>{t("search")}</label>
      <input id={searchId} value={query} placeholder={t("searchItems")} onChange={(e) => { setQuery(e.target.value); setShown(PAGE); }} autoComplete="off" spellCheck={false} />
      {groups.length > 1 && (
        <div className="chips">
          {groups.map((group) => (
            <button key={group} type="button" aria-pressed={only === group} onClick={() => { setOnly(only === group ? "" : group); setShown(PAGE); }}>{weapons ? group : items.say(classText(group as ItemClass))}</button>
          ))}
        </div>
      )}
      {mine.length > 0 && <><h3>{t("yours")}</h3><ul>{mine.map((item) => row(item, `own-${item.place}-${item.slot}`))}</ul></>}
      <h3>{t("allItems")}</h3>
      <ul>{others.slice(0, shown).map((item) => row(item, `all-${item.id}`))}</ul>
      {others.length === 0 && <p className="quiet">{t("noMatches")}</p>}
      {others.length > shown && <button type="button" className="text-button" onClick={() => setShown(shown + PAGE)}>{t("moreItems", { count: others.length - shown })}</button>}
    </div>
  );
};

/** Rarity and level of a piece, as far as the game would allow them. */
const Tune = ({ items, item, t, onChange }: { items: Items; item: GearItem; t: T; onChange: (item: GearItem) => void }) => {
  const count = items.perkCount(item.id);
  const found = items.found(item.id);
  const levelId = useId(), rarityId = useId();
  if (!count || !found || item.level === undefined) return null;
  const up = item.up ?? 0;
  const base = item.level - up;
  const low = Math.min(found[0], base), high = Math.max(found[1], base);
  return (
    <div className="tune">
      <label htmlFor={rarityId}>{t("rarity")}</label>
      <select id={rarityId} value={item.max ?? 0} onChange={(e) => { const max = Number(e.target.value), now = Math.min(up, max); onChange({ ...item, max, up: now, level: base + now }); }}>
        {Array.from({ length: count }, (_, i) => i + 1).map((max) => <option key={max} value={max}>{items.say(`rarity${max - 1}` as "rarity0")}</option>)}
        {!item.max && <option value={0}>{items.say("rarity0")}</option>}
      </select>
      {low < high && (
        <>
          <label htmlFor={levelId}>{t("foundAt", { level: base })}</label>
          <input id={levelId} type="range" min={low} max={high} value={base} onChange={(e) => onChange({ ...item, level: Number(e.target.value) + up })} />
        </>
      )}
    </div>
  );
};

const Builds = ({ t, toast, onSource }: { t: T; toast: (text: string) => void; onSource: (source: BuildSource) => void }) => {
  const builds = useBuilds();
  const keep = () => {
    const state = getState();
    const name = state.name.trim() || t("unnamedBuild");
    const done = keepBuild({ name, link: compactLink("", state.levels, sharedBudget(state), { gear: state.gear, name }) });
    if (done && !state.name.trim()) setName(name);
    void play(done ? "select" : "failed");
    toast(t(done ? "buildKept" : "buildNotKept", { name }));
  };
  return (
    <section>
      <h3>{t("myBuilds")}</h3>
      <button type="button" className="text-button" onClick={keep}>{t("keepBuild")}</button>
      {builds.length > 0 && (
        <ul className="builds">
          {builds.map(({ name, link }) => (
            <li key={name}>
              <button type="button" onClick={() => { void play("click"); onSource(readPasted(link)); }}>{name}</button>
              <button type="button" className="drop" aria-label={t("dropBuild", { name })} onClick={() => { void play("back"); dropBuild(name); }}>×</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

type Props = {
  page: GearPageName;
  items: Items | null;
  t: T;
  locale: string;
  onFile: (file: File) => void;
  onClose: () => void;
  onShare: () => void;
  onSource: (source: BuildSource) => void;
  toast: (text: string) => void;
};

export const GearPage = ({ page, items, t, locale, onFile, onClose, onShare, onSource, toast }: Props) => {
  const state = useStore((s) => s);
  const { gear, owned, look, name, levels, playerLevel, flameLevel } = state;
  const [view, setView] = useState<View>(HOME);
  const [tip, setTip] = useState<Tip>(null);
  const [mine, setMine] = useState(true);
  const [goal, setGoal] = useState<Goal>("balanced");
  const nameId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const whole = useRef<HTMLElement>(null);

  useEffect(() => {
    setView(HOME);
    setTip(null);
    whole.current?.scrollTo(0, 0);
  }, [page]);
  useEffect(() => void panel.current?.scrollTo(0, 0), [view]);
  // Escape first leaves the list or the piece, and only then the page.
  const back = () => {
    void play("back");
    setView(HOME);
  };
  useEffect(() => {
    if (view.kind === "home") return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector("dialog[open]")) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      back();
    };
    addEventListener("keydown", key, true);
    return () => removeEventListener("keydown", key, true);
  }, [view.kind]);

  const boosts = useMemo(() => (items ? skillBoosts(gear, items) : []), [gear, items]);
  const sums = useMemo(() => (items ? totals(gear, items) : []), [gear, items]);
  const now = useMemo(() => {
    const bonus = bonusLevels(boosts);
    return Object.fromEntries(Object.entries(levels).map(([id, level]) => [id, level + (bonus[id] ?? 0)]));
  }, [levels, boosts]);
  if (!items) return <section className="gear"><p className="gear-wait">{t("loadingItems")}</p></section>;

  const labelOf = (slot: number) => items.say(kindsFor(slot)[0]).split(" | ")[0];
  const change = (next: Gear) => {
    void play("select");
    setGear(next);
  };
  const openSlot = (slot: number) => {
    void play("click");
    setTip(null);
    setView({ kind: gear[slot] ? "item" : "list", slot });
  };
  const gearSlot = (slot: number, glyph: string, number?: number) => {
    const item = gear[slot];
    return (
      <Slot
        key={slot}
        items={items}
        item={item}
        glyph={glyph}
        label={labelOf(slot)}
        number={number}
        active={view.kind !== "home" && view.slot === slot}
        onTip={(box) => setTip(item && box ? { item, worn: true, box } : null)}
        onClick={() => openSlot(slot)}
        onRemove={item && (() => { setTip(null); change(put(gear, slot, null)); })}
      />
    );
  };
  const wornSlot = (slot: number) => gearSlot(slot, WORN.find((w) => w.slot === slot)!.kind);

  const armor = armorTotals(gear, items, now);
  const ranged = gear[16] && items.damage(gear[16])?.total;
  const block = gear[12] && items.block(gear[12]);
  const space = gear[15] && items.stats(gear[15])[0]?.value;
  const LABELS: Record<number, readonly [string, number | null | undefined]> = { 16: [items.say("rangedPower"), ranged], 12: [items.say("block"), block], 15: [items.say("backpackExtension"), space] };

  const inBuild = (item: GearItem) => Object.entries(gear).find(([, g]) => sameItem(g, item));
  const toggle = (item: SavedItem) => {
    const kind = items.kind(item.id);
    if (!kind || kind === "consumable") return void play("click");
    const worn = inBuild(item);
    change(worn ? put(gear, Number(worn[0]), null) : place(gear, item, kind));
  };
  // The save knows where everything lies, so it lies here as it does in the game.
  const grid = (slots: readonly number[], numbered = false) => (
    <div className="bag">
      {slots.map((slot, i) => {
        const item = owned.find((o) => o.place !== "worn" && o.slot === slot);
        const number = numbered && i < ROW ? i + 1 : undefined;
        if (!item) return <span key={slot} className="slot is-gap">{number && <kbd>{number}</kbd>}</span>;
        return <Slot key={slot} items={items} item={item} label="" count={item.count} number={number} mark={!!inBuild(item)} onTip={(box) => setTip(box && { item, worn: !!inBuild(item), box })} onClick={() => toggle(item)} />;
      })}
    </div>
  );
  const carried = owned.find((item) => item.place === "worn" && item.slot === 15);
  const last = Math.max(BARE_BAG + (carried ? (items.stats(carried)[0]?.value ?? 0) : 0), ...owned.map((item) => (item.place === "bag" ? item.slot + 1 - BAR.length : 0)));
  const pockets = Array.from({ length: Math.ceil(last / ROW) * ROW }, (_, i) => (i < BAR[0] ? i : i + BAR.length));
  const spells = SPELL_SLOTS.slice(0, Math.max(ROW * 2, Math.ceil((Math.max(-1, ...SPELL_SLOTS.map((slot, i) => (gear[slot] ? i : -1))) + 2) / ROW) * ROW));

  const { used, max } = summary(state);
  const current = view.kind === "home" ? null : gear[view.slot];
  const load = <LoadSave t={t} onFile={onFile} again={owned.length > 0} onCopied={() => toast(t("saveCopied"))} />;
  const fill = (cls: ItemClass) => {
    const person = { levels, points: getTotalStats(levels, flameLevel) };
    const next = suggest(gear, cls, items, owned.length && mine ? owned : null, goal, person);
    const before = powerOf(gear, cls, items, person), after = powerOf(next, cls, items, person);
    const differs = (a: number, b: number) => (b / a - 1).toLocaleString(locale, { style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 0 });
    const comparable = [5, 6, 7, 8, 9].every((slot) => gear[slot]) && !!(gear[16] || gear[20]);
    change(next);
    toast(comparable ? t("suggestChange", { damage: differs(before.damage, after.damage), toughness: differs(before.toughness, after.toughness) }) : t("suggestDone"));
  };
  const starters = (
    <section>
      <h3>{t("suggestTitle")}</h3>
      <fieldset className="chips"><legend>{t("goal")}</legend>
        {GOAL_NAMES.map((one) => <button key={one} type="button" aria-pressed={goal === one} onClick={() => { void play("click"); setGoal(one); }}>{t(`goal_${one}`)}</button>)}
      </fieldset>
      <div className="chips">
        {CLASSES.map((cls) => <button key={cls} type="button" onClick={() => fill(cls)}>{items.say(classText(cls))}</button>)}
      </div>
      {owned.length > 0 && <label className="check"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> {t("suggestMine")}</label>}
      <p className="quiet">{t("suggestHint")}</p>
    </section>
  );

  return (
    <section ref={whole} className="gear" data-page={page} data-view={view.kind} aria-label={t(page)}>
      {page === "character" ? (
        <>
          <div className="worn-left">
            {LEFT.map((slots) => (
              <div key={slots[0]} className="worn-row">
                {LABELS[slots[0]] && <p className="big-value"><span>{LABELS[slots[0]][0]}</span><b>{LABELS[slots[0]][1] ?? "–"}</b></p>}
                {slots.map(wornSlot)}
              </div>
            ))}
          </div>
          <div className="figure-space"><FigureView ids={ARMOUR.flatMap((slot) => (gear[slot] ? [gear[slot].id] : []))} person={look} label={t("figure")} /></div>
          <div className="worn-right">{RIGHT.map(wornSlot)}</div>
        </>
      ) : (
        <div className="bags">
          {owned.length > 0 ? (
            <>
              <h3>{t("backpack")} <small>{t("backpackHint")}</small></h3>
              <div className="bag-scroll">{grid(pockets)}</div>
              <div className="action-bar">
                <h3>{items.say("currentActionBar")}</h3>
                {grid(BAR, true)}
              </div>
            </>
          ) : load}
        </div>
      )}
      <aside className="gear-side">
        {page === "character" && (
          <div className="armor-totals">
            <p className="big-value"><span>{items.say("physicalArmor")}</span><b>{armor[0]}</b></p>
            <p className="big-value"><span>{items.say("magicalArmor")}</span><b>{armor[1]}</b></p>
          </div>
        )}
        <div className="gold-panel">
          <div className="gold-scroll" ref={panel} tabIndex={-1}>
            {view.kind === "home" ? (
              <>
                <div className="build-head">
                  <label className="sr-only" htmlFor={nameId}>{t("buildName")}</label>
                  <input id={nameId} value={name} placeholder={t("buildNameHint")} maxLength={48} autoComplete="off" spellCheck={false} onChange={(e) => setName(e.target.value)} />
                  <p>{items.say("level")} {playerLevel} <meter min={0} max={Math.max(1, max)} value={Math.min(used, max)} aria-label={t("inUse")} /> <small>{used}/{max}</small></p>
                </div>
                {page === "character" && owned.length === 0 && load}
                {page === "character" ? starters : (
                  <>
                    <section><h3>{t("buildWeapons")}</h3><div className="bag">{WEAPON_SLOTS.map((slot, i) => gearSlot(slot, "melee", i + 1))}</div></section>
                    <section><h3>{t("spells")}</h3><div className="bag">{spells.map((slot) => gearSlot(slot, "spell"))}</div></section>
                  </>
                )}
                {sums.length > 0 && <section><h3>{t("totals")}</h3><dl className="item-values">{sums.map((stat) => <div key={`${stat.name}${stat.format}`}><dd>{items.show(stat)}</dd><dt>{stat.name}</dt></div>)}</dl></section>}
                <Boosts boosts={boosts} items={items} levels={levels} locale={locale} t={t} onShow={(slot) => setView({ kind: "item", slot })} />
                <Builds t={t} toast={toast} onSource={onSource} />
                {owned.length > 0 && load}
              </>
            ) : (
              <>
                <div className="panel-head">
                  <button type="button" className="text-button" onClick={back}>‹ {t("back")}</button>
                  <h3>{labelOf(view.slot)}</h3>
                  {view.kind === "list" && current && <button type="button" className="text-button" onClick={() => setView({ kind: "item", slot: view.slot })}>{t("tunePiece")}</button>}
                </div>
                {view.kind === "item" && current ? (
                  <>
                    <div className="chips">
                      <button type="button" onClick={() => setView({ kind: "list", slot: view.slot })}>{t("changePiece")}</button>
                      <button type="button" onClick={() => { change(put(gear, view.slot, null)); setView(HOME); }}>{t("takeOff")}</button>
                    </div>
                    <Tune items={items} item={current} t={t} onChange={(item) => setGear(put(gear, view.slot, item))} />
                    <ItemInfo items={items} item={current} worn levels={now} t={t} onEnhance={(up) => change(put(gear, view.slot, { ...current, up, level: current.level === undefined ? undefined : current.level - (current.up ?? 0) + up }))} />
                  </>
                ) : (
                  <Choices key={view.slot} slot={view.slot} items={items} owned={owned} gear={gear} t={t} onPick={(item) => change(put(gear, view.slot, item))} onTip={(item, box) => setTip(box && { item, worn: false, box })} />
                )}
              </>
            )}
          </div>
        </div>
      </aside>
      <div className="legend">
        <button type="button" className="hint" onClick={onShare}><Key>C</Key> {t("share")}</button>
        <button type="button" className="hint" onClick={onClose}><Key>ESC</Key> {t("back")}</button>
      </div>
      {tip && <TipCard tip={tip}><ItemInfo items={items} item={tip.item} worn={tip.worn} levels={now} t={t} /></TipCard>}
    </section>
  );
};
