// What the game's item cards say, for the hover card and for the side panel.
import type { Items } from "../gear/data";
import type { GearItem } from "../gear/gear";
import type { T } from "./Hud";

export const Picture = ({ items, id }: { items: Items; id: number }) => {
  const { src, glyph } = items.picture(id);
  return <img src={src} alt="" data-glyph={glyph || undefined} loading="lazy" decoding="async" draggable={false} />;
};

const WEAPONS = new Set(["melee", "mid", "ranged"]);
const ATTACKS = new Set(["melee", "mid", "ranged", "spell", "arrow"]);

export const ItemInfo = ({ items, item, worn, levels, t, onEnhance, titleId }: {
  items: Items;
  item: GearItem;
  worn: boolean;
  levels: Readonly<Record<string, number>>;
  t: T;
  /** Makes the enhancements clickable: how many the item should have. */
  onEnhance?: (up: number) => void;
  titleId?: string;
}) => {
  const kind = items.kind(item.id);
  const rarity = items.rarity(item);
  const armor = items.armor(item);
  const block = items.block(item);
  const damage = items.damage(item);
  const values = items.values(item.id);
  const perks = items.perks(item);
  const about = items.about(item.id);
  const up = item.up ?? 0, max = item.max ?? 0;
  const type = items.type(item.id), slot = kind ? items.say(kind) : "";
  const first = perks[0]?.gain;
  return (
    <div className="item-info" data-rarity={rarity}>
      <header>
        <div>
          <h2 id={titleId}>{items.name(item.id)}</h2>
          {kind && WEAPONS.has(kind) && type !== slot && <p>{type}</p>}
          {kind && <p className="item-slot" data-attack={ATTACKS.has(kind) || undefined}>{kind === "ranged" ? items.say("longRange") : slot.split(" | ")[0]}{kind !== "consumable" && <> · <b>{items.say(worn ? "equipped" : "equippable")}</b></>}</p>}
          {!!item.level && <p className="item-level">{items.say("level")} <b>{item.level}</b>{max > 0 && <> / {item.level - up + max}{up === max && <i className="icon icon-checkmark" />}</>}</p>}
          <p className="item-rarity">{items.say(`rarity${rarity}` as "rarity0")}</p>
        </div>
        <Picture items={items} id={item.id} />
      </header>
      {armor && <dl className="item-main"><div><dt>{items.say("physicalArmor")}</dt><dd>{armor[0]}</dd></div><div><dt>{items.say("magicalArmor")}</dt><dd>{armor[1]}</dd></div></dl>}
      {block !== null && <dl className="item-main"><div><dt>{items.say("block")}</dt><dd>{block}</dd></div></dl>}
      {damage && (
        <dl className="item-main is-damage">
          <div><dt>{items.say(damage.types.length ? "damage" : "power")}</dt><dd>{damage.total}</dd></div>
          {damage.types.map(([name, value]) => <div key={name}><dt>{items.say(name)}</dt><dd>{value}</dd></div>)}
        </dl>
      )}
      {values.length > 0 && <dl className="item-values">{values.map(({ name, value }, i) => <div key={i}><dd>{value}</dd><dt>{name}</dt></div>)}</dl>}
      {perks.length > 0 && (
        <table className="enhancements">
          <thead>
            <tr><th className="sr-only">{items.say("level")}</th><th>{first && (armor ? t("armorGain") : items.say(block !== null ? "block" : "damage"))}</th><th>{items.say("enhancements")}</th></tr>
          </thead>
          <tbody>
            {perks.map((perk, i) => {
              const level = perk.skill && levels[perk.skill.node];
              const mark = <><i className={`icon ${perk.on ? "icon-checkmark" : "icon-locked"}`} /> {items.say("level")} {perk.level}</>;
              return (
                <tr key={i} data-on={perk.on || undefined}>
                  <td>{onEnhance ? <button type="button" aria-pressed={perk.on} aria-label={`${perk.text}, ${items.say("level")} ${perk.level}`} onClick={() => onEnhance(perk.on && up === i + 1 ? i : i + 1)}>{mark}</button> : mark}</td>
                  <td>{perk.gain}</td>
                  <td>
                    <span className="perk">
                      <img src={perk.picture} alt="" />
                      <span>
                        <b>{perk.amount}</b> {perk.name}
                        {perk.skill && !level ? <small>{items.say("perkNeedsSkill")}</small> : perk.note && <small>{perk.note}</small>}
                        {!!level && <small className="level-now">{items.say("currentLevel").replace("%k", String(level))}</small>}
                      </span>
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {about && <p className="item-about">{about}</p>}
    </div>
  );
};
