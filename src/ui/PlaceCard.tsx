// What a place on the map has to tell, in the black card the game's items use:
// its items, what a chest can hold, the pages to read there, and what is near.
import type { ReactNode } from "react";
import type { Items } from "../gear/data";
import type { Detail, Spot } from "../map/data";
import type { T } from "./Hud";
import { ItemInfo, Picture } from "./ItemInfo";

const BRIEF_GOODS = 5, BRIEF_GEAR = 10;
const NO_LEVELS: Readonly<Record<string, number>> = {};

export const PlaceCard = ({ spot, detail, items, full, opened, near, locale, t, onItem }: {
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
}) => {
  const info = (id: number) => <ItemInfo items={items!} item={{ ...items!.finest(id), up: 0, level: items!.found(id)?.[1] }} worn={false} levels={NO_LEVELS} t={t} />;
  if (opened !== null && items) {
    return (
      <>
        <button type="button" className="text-button place-back" onClick={() => onItem(null)}>‹ {t("back")}</button>
        {info(opened)}
      </>
    );
  }
  const { loot, lock, pages = [], fish = [], about = [], carried } = detail ?? {};
  const times = (least: number, most = least) => (most > 1 ? <small>×{least === most ? least : `${least}–${most}`}</small> : null);
  const row = (id: number, end?: ReactNode) => {
    const inside = <><span><Picture items={items!} id={id} /></span><span data-rarity={items!.rarity({ id })}>{items!.name(id)}</span>{end}</>;
    return <li key={id}>{full ? <button type="button" onClick={() => onItem(id)}>{inside}</button> : <div>{inside}</div>}</li>;
  };
  const draws = loot && (loot.draws[0] === loot.draws[1] ? String(loot.draws[0]) : `${loot.draws[0]}–${loot.draws[1]}`);
  const more = (shown: number, all: number) => all > shown && <p className="quiet">{t("infoMore", { count: all - shown })}</p>;
  const goods = loot?.goods.slice(0, full ? undefined : BRIEF_GOODS) ?? [];
  const gear = loot?.gear.slice(0, full ? undefined : BRIEF_GEAR) ?? [];
  const grid = (ids: readonly number[]) => (
    <ul className="place-gear">
      {ids.map((id) => <li key={id}>{full ? <button type="button" title={items!.name(id)} aria-label={items!.name(id)} onClick={() => onItem(id)}><Picture items={items!} id={id} /></button> : <Picture items={items!} id={id} />}</li>)}
    </ul>
  );
  // Somebody to bring home is an item in the game too, but hardly one to look at as such.
  const person = (spot.layer.id === "npc" || spot.layer.id === "folk") && spot.items.length === 1;
  const nothing = !spot.items.length && !loot && !pages.length && !fish.length;
  return (
    <>
      {carried && <p className="quiet">{t("infoCarried")}</p>}
      {items && lock && <p className="place-lock"><span><Picture items={items} id={lock.item} /></span>{t("infoNeeds", { item: `${items.name(lock.item)}${lock.amount > 1 ? ` ×${lock.amount}` : ""}` })}</p>}
      {items && person && <div className="place-person"><p>{items.about(spot.items[0])}</p><Picture items={items} id={spot.items[0]} /></div>}
      {items && !person && spot.items.length === 1 && <div className="place-item">{info(spot.items[0])}</div>}
      {items && spot.items.length > 1 && (
        <section>
          <h3>{t("infoHolds")}</h3>
          <ul className="place-items">{spot.items.slice(0, full ? undefined : 8).map((id) => row(id, times(detail?.amount(id) ?? 1)))}</ul>
        </section>
      )}
      {items && loot && (
        <section>
          <h3>{t("infoRandom", { count: draws! })}</h3>
          {loot.rarities.length > 0 && <p className="place-rarities">{loot.rarities.map((chance, i) => chance > 0 && <span key={i} data-rarity={i}>{items.say(`rarity${i}` as "rarity0")} {(chance / 100).toLocaleString(locale, { style: "percent" })}</span>)}</p>}
          {gear.length > 0 && <>{grid(gear)}{more(gear.length, loot.gear.length)}</>}
          {goods.length > 0 && (
            <>
              <ul className="place-items">{goods.map(({ item, chance, min, max }) => row(item, <>{times(min, max)}<b>{(chance / 100).toLocaleString(locale, { style: "percent", maximumFractionDigits: 1 })}</b></>))}</ul>
              {more(goods.length, loot.goods.length)}
            </>
          )}
        </section>
      )}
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
