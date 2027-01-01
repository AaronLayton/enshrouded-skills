// What a place on the map has to tell, in the black card the game's items use:
// its items, what a chest can hold, the pages to read there, and what is near.
import type { ReactNode } from "react";
import type { Items } from "../gear/data";
import type { Detail, Spot } from "../map/data";
import type { T } from "./Hud";
import { ItemInfo, Picture } from "./ItemInfo";

const BRIEF_GOODS = 5, BRIEF_GEAR = 10;
const NO_LEVELS: Readonly<Record<string, number>> = {};

export const PlaceCard = ({ spot, detail, items, full, opened, near, locale, t, onItem, onHunt }: {
  spot: Spot;
  detail: Detail | null;
  items: Items | null;
  /** Clicked, so there is room for everything and things can be opened. */
  full: boolean;
  /** One of its items, looked at closely. */
  opened: number | null;
  near: ReactNode;
  locale: string;
  t: T;
  onItem: (id: number | null) => void;
  /** To see where else an item can be found. */
  onHunt: (id: number) => void;
}) => {
  const info = (id: number) => <ItemInfo items={items!} item={{ ...items!.finest(id), up: 0, level: items!.found(id)?.[1] }} worn={false} levels={NO_LEVELS} t={t} />;
  if (opened !== null && items) {
    return (
      <>
        <button type="button" className="text-button place-back" onClick={() => onItem(null)}>‹ {t("back")}</button>
        {info(opened)}
        <button type="button" className="text-button place-hunt" onClick={() => onHunt(opened)}>{t("huntStart")}</button>
      </>
    );
  }
  const { own = [], loot = [], lock, pages = [], fish = [], about = [], carried, here = 0, night } = detail ?? {};
  const times = (least: number, most = least) => (most > 1 ? <small>×{least === most ? least : `${least}–${most}`}</small> : null);
  const row = (id: number, end?: ReactNode) => {
    const inside = <><span><Picture items={items!} id={id} /></span><span data-rarity={items!.rarity({ id })}>{items!.name(id)}</span>{end}</>;
    return <li key={id}>{full ? <button type="button" onClick={() => onItem(id)}>{inside}</button> : <div>{inside}</div>}</li>;
  };
  const percent = (chance: number) => (chance / 100).toLocaleString(locale, { style: "percent", maximumFractionDigits: chance < 10 ? 1 : 0 });
  const more = (shown: number, all: number) => all > shown && <p className="quiet">{t("infoMore", { count: all - shown })}</p>;
  const grid = (ids: readonly number[]) => (
    <ul className="place-gear">
      {ids.map((id) => <li key={id}>{full ? <button type="button" title={items!.name(id)} aria-label={items!.name(id)} onClick={() => onItem(id)}><Picture items={items!} id={id} /></button> : <Picture items={items!} id={id} />}</li>)}
    </ul>
  );
  // Somebody to bring home is an item in the game too, but hardly one to look at as such.
  const person = (spot.layer.id === "npc" || spot.layer.id === "folk") && spot.items.length === 1;
  // One thing gets its own card; the rest, and what comes with it, is a list.
  const alone = spot.items.length === 1 && !person;
  // What falls from an enemy is one list; a chest has things that are always in it.
  const falls = here > 0 || spot.layer.id === "boss";
  const sure = falls ? [] : own.filter((one) => one.chance >= 100), maybe = falls ? own.slice(0, full ? undefined : BRIEF_GEAR) : own.filter((one) => one.chance < 100);
  const fixed = alone || person ? [] : spot.items.slice(0, full ? undefined : 8);
  const nothing = !spot.items.length && !loot.length && !own.length && !pages.length && !fish.length;
  return (
    <>
      {night && <p className="quiet">{t("infoNight")}</p>}
      {carried && <p className="quiet">{t("infoCarried")}</p>}
      {items && lock && <p className="place-lock"><span><Picture items={items} id={lock.item} /></span>{t("infoNeeds", { item: `${items.name(lock.item)}${lock.amount > 1 ? ` ×${lock.amount}` : ""}` })}</p>}
      {items && person && <div className="place-person"><p>{items.about(spot.items[0])}</p><Picture items={items} id={spot.items[0]} /></div>}
      {items && alone && <div className="place-item">{info(spot.items[0])}</div>}
      {items && fixed.length + sure.length > 0 && (
        <section>
          <h3>{t("infoHolds")}</h3>
          <ul className="place-items">{fixed.map((id) => row(id, times(detail?.amount(id) ?? 1)))}{sure.map(({ item, min, max }) => row(item, times(min, max)))}</ul>
        </section>
      )}
      {items && maybe.length > 0 && (
        <section>
          <h3>{t(here > 1 ? "infoEach" : falls ? "infoDrops" : "infoMaybe")}</h3>
          <ul className="place-items">{maybe.map(({ item, chance, min, max }) => row(item, <>{times(min, max)}<b>{percent(chance)}</b></>))}</ul>
          {falls && more(maybe.length, own.length)}
        </section>
      )}
      {items && loot.map(({ draws, chance, rarities, gear, rarer, goods }, i) => {
        const count = draws[0] === draws[1] ? String(draws[0]) : `${draws[0]}–${draws[1]}`;
        const total = gear.length + rarer.length + goods.length;
        const some = goods.slice(0, full ? undefined : BRIEF_GOODS), best = gear.slice(0, full ? undefined : BRIEF_GEAR);
        return (
          <section key={i}>
            <h3>{chance < 100 ? t("infoExtra", { chance: percent(chance), count, total }) : t("infoRandom", { count, total })}</h3>
            {rarities.length > 0 && <p className="place-rarities">{rarities.map((share, rarity) => share > 0 && <span key={rarity} data-rarity={rarity}>{items.say(`rarity${rarity}` as "rarity0")} {percent(share)}</span>)}</p>}
            {(full || i === 0) && best.length > 0 && grid(best)}
            {(full || i === 0) && some.length > 0 && <ul className="place-items">{some.map(({ item, chance: share, min, max }) => row(item, <>{times(min, max)}<b>{percent(share)}</b></>))}</ul>}
            {full && rarer.length > 0 && <details className="place-rarer"><summary>{t("infoRarer", { count: rarer.length })}</summary>{grid(rarer)}</details>}
            {!full && i === 0 && more(some.length + best.length, total)}
          </section>
        );
      })}
      {items && fish.length > 0 && (
        <section>
          <h3>{t("infoFish")}</h3>
          {full ? <ul className="place-items">{fish.map((id) => row(id))}</ul> : <>{grid(fish.slice(0, BRIEF_GEAR))}{more(BRIEF_GEAR, fish.length)}</>}
        </section>
      )}
      {(full ? pages : pages.slice(0, 1)).map((page, i) => (
        <article key={i} className="place-page">
          <h3>{page.book && page.book !== page.title && <small>{page.book}</small>}{page.title !== spot.name && page.title}</h3>
          <p>{page.text}</p>
        </article>
      ))}
      {(full || nothing) && about.map((line, i) => <p key={i} className="place-about">{line}</p>)}
      {full && near}
    </>
  );
};
