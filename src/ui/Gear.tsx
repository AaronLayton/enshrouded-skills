// The Character and Backpack pages: what the build wears and carries, and
// everything a loaded save owns.
import { useId, useMemo, useState, type ReactNode } from "react";
import { getNodeName } from "../core";
import { skillBoosts, type Items, type SkillBoost } from "../gear/data";
import { COUNTS_ON_TREE, SPELL_SLOTS, WEAPON_SLOTS, WORN, kindsFor, place, put, sameItem, type Gear, type GearItem } from "../gear/gear";
import type { SavedItem } from "../gear/save";
import { setGear, setName, useStore } from "../state/store";
import { play } from "../audio/sounds";
import { CardArt } from "./CardArt";
import type { T } from "./Hud";
import { Modal } from "./Modal";
import { Key } from "./bits";

export type GearPageName = "character" | "backpack";
/** The item the side card describes, and the worn slot it came from. */
type Shown = { item: GearItem; slot?: number } | null;

const kindsOnTree = new Set([...COUNTS_ON_TREE].flatMap(kindsFor));
const SAVE_PATH = "Steam\\userdata\\<your number>\\1203620\\remote\\character0.ksd";

const Slot = ({ items, item, glyph, label, count, mark, active, onShow, onClick, onRemove }: {
  items: Items;
  item?: GearItem | null;
  glyph?: string;
  label: string;
  count?: number;
  mark?: boolean;
  active?: boolean;
  onShow: () => void;
  onClick: () => void;
  onRemove?: () => void;
}) => {
  const picture = item ? items.picture(item.id) : null;
  const name = item ? items.name(item.id) : label;
  return (
    <button
      type="button"
      className="slot"
      data-rarity={item ? items.rarity(item) : undefined}
      data-active={active || undefined}
      aria-label={item ? `${label ? `${label}: ` : ""}${name}${item.level ? `, ${items.say("level")} ${item.level}` : ""}${count && count > 1 ? ` ×${count}` : ""}` : `${label}: ${items.say("emptySlot")}`}
      onPointerEnter={onShow}
      onFocus={onShow}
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
    >
      {picture ? <img src={picture.src} alt="" data-glyph={picture.glyph || undefined} loading="lazy" /> : glyph && <img src={glyph} alt="" data-glyph data-empty />}
      {item?.level !== undefined && item.max !== undefined && <i>{item.level}</i>}
      {count !== undefined && count > 1 && <b>{count}</b>}
      {mark && <span className="icon icon-checkmark" />}
    </button>
  );
};

const CLASS_OF = ["Neutral", "Ranger", "Mage", "Mage", "Neutral"] as const;
const ItemCard = ({ items, shown, levels, locale, t, onEnhance, children }: {
  items: Items;
  shown: NonNullable<Shown>;
  levels: Readonly<Record<string, number>>;
  locale: string;
  t: T;
  onEnhance?: (up: number) => void;
  children?: ReactNode;
}) => {
  const { item } = shown;
  const armor = items.armor(item);
  const damage = items.damage(item);
  const values = items.values(item.id);
  const perks = items.perks(item);
  const rarity = items.rarity(item);
  const up = item.up ?? 0;
  const max = item.max ?? 0;
  const picture = items.picture(item.id);
  return (
    <div className="card item-card" data-rarity={rarity}>
      <CardArt cls={CLASS_OF[rarity] ?? "Neutral"} unlocked outlined={false} />
      <header data-card-header>
        <div>
          <h2>{items.name(item.id)}</h2>
          <p className="item-type"><b>{items.say(`rarity${rarity}` as "rarity0")}</b>{items.type(item.id) && ` · ${items.type(item.id)}`}</p>
          {!!item.level && <p className="item-level">{items.say("level")} <b>{item.level}</b>{max > 0 && <small> / {item.level - up + max}</small>}</p>}
        </div>
        <img src={picture.src} alt="" data-glyph={picture.glyph || undefined} />
      </header>
      <div className="card-body">
        {(armor || damage || values.length > 0) && (
          <dl className="item-values">
            {armor && <><div><dt>{items.say("physicalArmor")}</dt><dd>{armor[0]}</dd></div><div><dt>{items.say("magicalArmor")}</dt><dd>{armor[1]}</dd></div></>}
            {damage && (damage.types.length ? damage.types.map(([type, value]) => <div key={type}><dt>{items.say(type)}</dt><dd>{value}</dd></div>) : <div><dt>{items.say("damage")}</dt><dd>{damage.total}</dd></div>)}
            {values.map(({ name, value }, i) => <div key={i}><dt>{name}</dt><dd>{value}</dd></div>)}
          </dl>
        )}
        {perks.length > 0 && (
          <section>
            <h3>
              {items.say("enhancements")} <b>{up}/{max}</b>
              {onEnhance && (
                <span className="stepper">
                  <button type="button" aria-label={t("enhanceLess")} disabled={up <= 0} onClick={() => onEnhance(up - 1)}>−</button>
                  <button type="button" aria-label={t("enhanceMore")} disabled={up >= max} onClick={() => onEnhance(up + 1)}>+</button>
                </span>
              )}
            </h3>
            <ul className="perks">
              {perks.map((perk, i) => (
                <li key={i} data-on={perk.on || undefined}>
                  <i className={perk.on ? "icon icon-checkmark" : "icon icon-locked"} />
                  <span>
                    {perk.text}
                    {perk.skill && <small>{levels[perk.skill.node] ? kindsOnTree.has(items.kind(item.id)!) && t("perkRaises", { name: getNodeName(perk.skill.node, locale) }) : items.say("perkNeedsSkill")}</small>}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {children}
      </div>
    </div>
  );
};

const LoadSave = ({ t, onFile, primary }: { t: T; onFile: (file: File) => void; primary: boolean }) => (
  <section className="load-save">
    {primary && <h3>{t("saveTitle")}</h3>}
    <label className="game-button">
      {t("saveLoad")}
      <input type="file" accept=".ksd" className="sr-only" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) onFile(file); }} />
    </label>
    <p><small>{t("savePath")} <code>{SAVE_PATH}</code></small></p>
    <p><small>{t("savePrivate")}</small></p>
  </section>
);

const Boosts = ({ boosts, items, levels, locale, t, onShow }: { boosts: SkillBoost[]; items: Items; levels: Readonly<Record<string, number>>; locale: string; t: T; onShow: (slot: number) => void }) => {
  // A skill that is not bought gains nothing, so those come last.
  const order = [...boosts].sort((a, b) => Number(!levels[a.node]) - Number(!levels[b.node]) || a.need - b.need);
  const list = (on: boolean) => order.filter((b) => b.on === on);
  const row = (b: SkillBoost, i: number) => (
    <li key={i} data-off={!levels[b.node] || undefined}>
      <button type="button" onClick={() => onShow(b.slot)}>
        <b>+{b.levels}</b> {getNodeName(b.node, locale)}
        <small>{items.name(b.from)}{!b.on && ` ${b.need}/${b.max}`}{!levels[b.node] && ` · ${t("skillNotBought")}`}</small>
      </button>
    </li>
  );
  return (
    <>
      <h3>{t("boostsOn")}</h3>
      {list(true).length ? <ul className="boosts">{list(true).map(row)}</ul> : <p className="quiet">{t("boostsNone")}</p>}
      {list(false).length > 0 && <><h3>{t("boostsWaiting")}</h3><ul className="boosts is-waiting">{list(false).map(row)}</ul></>}
    </>
  );
};

const PAGE = 60;
const Picker = ({ slot, label, items, owned, gear, t, onPick, onClose }: { slot: number; label: string; items: Items; owned: readonly SavedItem[]; gear: Gear; t: T; onPick: (item: GearItem | null) => void; onClose: () => void }) => {
  const [query, setQuery] = useState("");
  const searchId = useId();
  const kinds = kindsFor(slot);
  const all = useMemo(() => {
    // The game keeps several copies of many items; one that reads the same is the same here.
    const seen = new Set<string>();
    return items
      .choices(kinds)
      .map((id) => items.finest(id))
      .filter((item) => {
        const face = JSON.stringify([items.name(item.id), item.level, items.armor(item), items.damage(item), items.values(item.id), items.perks(item)]);
        return !seen.has(face) && seen.add(face);
      })
      .sort((a, b) => items.name(a.id).localeCompare(items.name(b.id)) || (b.level ?? 0) - (a.level ?? 0));
  }, [items, slot]);
  const wanted = query.trim().toLocaleLowerCase();
  const fits = (item: GearItem) => !wanted || items.name(item.id).toLocaleLowerCase().includes(wanted);
  const yours = owned.filter((item) => kinds.includes(items.kind(item.id)!) && fits(item)).sort((a, b) => (b.level ?? 0) - (a.level ?? 0));
  const others = all.filter(fits);
  const row = (item: GearItem, key: string) => {
    const picture = items.picture(item.id);
    const skills = items.perks(item).filter((p) => p.skill).map((p) => p.text);
    return (
      <li key={key}>
        <button type="button" data-rarity={items.rarity(item)} onClick={() => onPick(item)}>
          <img src={picture.src} alt="" data-glyph={picture.glyph || undefined} loading="lazy" />
          <span>{items.name(item.id)}<small>{[items.type(item.id), ...skills].filter(Boolean).join(" · ")}</small></span>
          {!!item.level && <b>{item.level}</b>}
        </button>
      </li>
    );
  };
  return (
    <Modal label={label} onClose={onClose} t={t}>
      <div className="card card-open panel picker">
        <CardArt cls="Neutral" unlocked outlined />
        <header data-card-header><div><h2>{label}</h2></div></header>
        <div className="card-body">
          <div className="row">
            <label className="sr-only" htmlFor={searchId}>{t("search")}</label>
            <input id={searchId} value={query} placeholder={`${t("search")}…`} onChange={(e) => setQuery(e.target.value)} autoComplete="off" spellCheck={false} />
            {gear[slot] && <button type="button" className="game-button" onClick={() => onPick(null)}>{t("takeOff")}</button>}
          </div>
          <div className="picks">
            {yours.length > 0 && <><h3>{t("yours")}</h3><ul>{yours.map((item) => row(item, `own-${item.place}-${item.slot}`))}</ul></>}
            <h3>{t("allItems")}</h3>
            <ul>{others.slice(0, PAGE).map((item) => row(item, `all-${item.id}`))}</ul>
            {others.length === 0 && <p className="quiet">{t("noMatches")}</p>}
            {others.length > PAGE && <p className="quiet">{t("moreItems", { count: others.length - PAGE })}</p>}
          </div>
        </div>
      </div>
    </Modal>
  );
};

type Props = { page: GearPageName; items: Items | null; t: T; locale: string; onFile: (file: File) => void; onClose: () => void; onShare: () => void; onModal: (open: boolean) => void };

export const GearPage = ({ page, items, t, locale, onFile, onClose, onShare, onModal }: Props) => {
  const { gear, owned, name, levels } = useStore((s) => s);
  const [shown, setShown] = useState<Shown>(null);
  const [picking, setPicking] = useState<number | null>(null);
  const nameId = useId();
  if (!items) return <section className="gear"><p className="gear-wait">{t("loadingItems")}</p></section>;

  const labelOf = (slot: number) => items.say(kindsFor(slot)[0]);
  const pick = (slot: number | null) => {
    setPicking(slot);
    onModal(slot !== null);
  };
  const openSlot = (slot: number) => {
    void play("click");
    pick(slot);
  };
  const change = (next: Gear) => {
    void play("select");
    setGear(next);
  };
  const wornSlot = (slot: number, glyph: string) => {
    const item = gear[slot];
    return (
      <Slot
        key={slot}
        items={items}
        item={item}
        glyph={`/items/glyph-${glyph}.webp`}
        label={labelOf(slot)}
        active={shown?.slot === slot}
        onShow={() => setShown(item ? { item, slot } : null)}
        onClick={() => openSlot(slot)}
        onRemove={item && (() => { change(put(gear, slot, null)); setShown(null); })}
      />
    );
  };
  // Filled slots, and one more to add to.
  const carried = (slots: readonly number[]) => {
    const free = slots.find((slot) => !gear[slot]);
    return slots.filter((slot) => gear[slot] || slot === free).map((slot) => wornSlot(slot, slots === SPELL_SLOTS ? "spell" : "melee"));
  };
  const armor = Object.values(gear).reduce<[number, number]>((sum, item) => {
    const a = items.armor(item);
    return a ? [sum[0] + a[0], sum[1] + a[1]] : sum;
  }, [0, 0]);
  const boosts = skillBoosts(gear, items);
  // The card follows the gear as it is now, not as it was when first shown.
  const current: Shown = shown?.slot !== undefined ? (gear[shown.slot] ? { item: gear[shown.slot], slot: shown.slot } : null) : shown;
  const enhance = current?.slot !== undefined ? (up: number) => {
    const { item, slot } = current;
    change(put(gear, slot!, { ...item, up, level: item.level === undefined ? undefined : item.level - (item.up ?? 0) + up }));
  } : undefined;

  const inBuild = (item: GearItem) => Object.entries(gear).find(([, g]) => sameItem(g, item));
  const toggle = (item: SavedItem) => {
    const kind = items.kind(item.id);
    if (!kind || kind === "consumable") return void play("click");
    const worn = inBuild(item);
    change(worn ? put(gear, Number(worn[0]), null) : place(gear, item, kind));
  };
  const bagSlot = (item: SavedItem) => (
    <Slot key={`${item.place}-${item.slot}`} items={items} item={item} label="" count={item.count} mark={!!inBuild(item)} active={shown?.item === item} onShow={() => setShown({ item })} onClick={() => { setShown({ item }); toggle(item); }} />
  );
  const bag = (from: SavedItem["place"]) => owned.filter((item) => item.place === from).map(bagSlot);

  return (
    <section className="gear" data-page={page} aria-label={t(page)}>
      <div className="gear-main">
        {page === "character" ? (
          <>
            <div className="gear-name">
              <label htmlFor={nameId}>{t("buildName")}</label>
              <input id={nameId} value={name} placeholder={t("buildNameHint")} maxLength={48} autoComplete="off" onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="gear-columns">
              <div>
                <h3>{items.say("equipped")}</h3>
                <div className="slots worn">{WORN.map(({ slot, kind }) => wornSlot(slot, kind))}</div>
                <dl className="armor-totals">
                  <div><dt>{items.say("physicalArmor")}</dt><dd>{armor[0]}</dd></div>
                  <div><dt>{items.say("magicalArmor")}</dt><dd>{armor[1]}</dd></div>
                </dl>
              </div>
              <div>
                <h3>{t("weapons")}</h3>
                <div className="slots">{carried(WEAPON_SLOTS)}</div>
                <h3>{t("spells")}</h3>
                <div className="slots">{carried(SPELL_SLOTS)}</div>
              </div>
              <div className="gear-boosts">
                <Boosts boosts={boosts} items={items} levels={levels} locale={locale} t={t} onShow={(slot) => setShown({ item: gear[slot], slot })} />
              </div>
            </div>
            <LoadSave t={t} onFile={onFile} primary={owned.length === 0} />
          </>
        ) : owned.length === 0 ? (
          <LoadSave t={t} onFile={onFile} primary />
        ) : (
          <>
            <p className="quiet">{t("backpackHint")}</p>
            <h3>{items.say("equipped")}</h3>
            <div className="slots bag">{bag("worn")}</div>
            <h3>{items.say("actionBar")}</h3>
            <div className="slots bag">{bag("bar")}</div>
            <h3>{t("backpack")}</h3>
            <div className="slots bag">{bag("bag")}</div>
            <LoadSave t={t} onFile={onFile} primary={false} />
          </>
        )}
      </div>
      <aside className="gear-side" aria-live="polite">
        {current ? <ItemCard items={items} shown={current} levels={levels} locale={locale} t={t} onEnhance={enhance} /> : <p className="quiet">{t("hoverItem")}</p>}
      </aside>
      <div className="legend">
        <button type="button" className="hint" onClick={onShare}><Key>C</Key> {t("share")}</button>
        <button type="button" className="hint" onClick={onClose}><Key>ESC</Key> {t("back")}</button>
      </div>
      {picking !== null && (
        <Picker slot={picking} label={labelOf(picking)} items={items} owned={owned} gear={gear} t={t} onClose={() => pick(null)} onPick={(item) => { change(put(gear, picking, item)); setShown(item ? { item, slot: picking } : null); pick(null); }} />
      )}
    </section>
  );
};
