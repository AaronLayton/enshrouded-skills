import { Fragment, useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { SkillNodes, getSkillText } from "../core";
import type { NodeState } from "../render/config";
import { nodeById } from "../render/scene";
import type { TextKey } from "../i18n";
import { CardArt } from "./CardArt";
import { withKeys } from "./keys";
import { NodeIcon } from "./NodeIcon";
import { Key, Medallion } from "./bits";

// Skill text uses <b>, <i> and <br> and nothing else.
const rich = (html: string): ReactNode => {
  const out: ReactNode[] = [];
  let bold = false;
  let italic = false;
  html.split(/(<[^>]+>)/).forEach((part, i) => {
    if (/^<br\s*\/?>$/i.test(part)) out.push(<br key={i} />);
    else if (/^<\/?b>$/i.test(part)) bold = part[1] !== "/";
    else if (/^<\/?i>$/i.test(part)) italic = part[1] !== "/";
    else if (part) {
      const text = italic ? <em>{part}</em> : part;
      out.push(<Fragment key={i}>{bold ? <b>{text}</b> : text}</Fragment>);
    }
  });
  return out;
};

const Cross = () => (
  <svg viewBox="0 0 20 20" aria-hidden="true">
    <path d="M3 3 17 17M17 3 3 17" stroke="currentColor" strokeWidth="2.6" fill="none" />
  </svg>
);

type Props = {
  id: string;
  level: number;
  /** Levels worn gear adds. */
  bonus?: number;
  state: NodeState;
  locale: string;
  available: number;
  t: (key: TextKey, values?: Record<string, string | number>) => string;
  /** An opened card has buttons; a tooltip shows keys. */
  open?: boolean;
  onUnlock?: () => void;
  onRefund?: () => void;
  titleId?: string;
};

// "Unlocked" takes a hint of the class colour.
const STATUS = { Ranger: "#e8ffce", Mage: "#ddfcff", Warrior: "#ffe0da", Neutral: "#fff3cf" };

export const SkillCard = ({ id, level, bonus = 0, state, locale, available, t, open = false, onUnlock, onRefund, titleId }: Props) => {
  const node = nodeById.get(id)!;
  const { name, description, perLevelLabel } = getSkillText(node.type, locale, level > 0 ? level : 1);
  const cost = SkillNodes.types[node.type].cost;
  const unlocked = state === "activated";
  const maxed = level >= node.maxLevel;
  const canUnlock = state !== "outofreach" && !maxed;

  // Space buys from an opened card too, whatever has the focus. It never falls
  // through to a focused button: the press after the last level would refund.
  const act = useRef({ canUnlock, onUnlock });
  act.current = { canUnlock, onUnlock };
  useEffect(() => {
    if (!open) return;
    const press = (e: KeyboardEvent) => {
      if (e.key !== " " || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      if (e.type === "keydown" && !e.repeat && act.current.canUnlock) act.current.onUnlock?.();
    };
    addEventListener("keydown", press, true);
    addEventListener("keyup", press, true);
    return () => {
      removeEventListener("keydown", press, true);
      removeEventListener("keyup", press, true);
    };
  }, [open]);

  return (
    <div className={`card ${open ? "card-open" : "card-tip"}`} style={{ "--status": STATUS[node.cls] } as CSSProperties}>
      <CardArt cls={node.cls} unlocked={unlocked} outlined={open} />
      <header data-card-header>
        <NodeIcon node={node} state={state} />
        <div>
          <h2 id={titleId}>{name}</h2>
          <p className={`card-status is-${state}`}>
            <i>{unlocked ? <span className="icon icon-checkmark" /> : state === "inreach" ? <span className="icon icon-locked" /> : <Cross />}</i>
            {t(unlocked ? "unlocked" : state === "inreach" ? "locked" : "outOfReach")}
            {((unlocked && node.maxLevel > 1) || bonus > 0) && (
              <span>
                {" · "}
                {t("level")} <b>{level}/{node.maxLevel}{bonus > 0 && <em className="bonus">+{bonus}</em>}</b>
                {bonus > 0 && <small> {t("fromGear")}</small>}
              </span>
            )}
          </p>
        </div>
      </header>
      <div className="card-body">
        {description.map((html, i) => (
          <p key={i}>{rich(withKeys(html, node.type, locale))}</p>
        ))}
        {perLevelLabel && (
          <p className="per-level">
            —<br />
            {rich(perLevelLabel)}
          </p>
        )}
      </div>
      {(!maxed || open || unlocked) && (
        <footer>
          <hr />
          <div>
            {open ? (
              <>
                {!maxed && (
                  <button type="button" className="game-button" disabled={!canUnlock} aria-keyshortcuts="Space" onClick={onUnlock} autoFocus>
                    {t("unlock")}
                    {canUnlock && <Key>SPACE</Key>}
                  </button>
                )}
                {unlocked && (
                  <button type="button" className="game-button" onClick={onRefund} autoFocus={maxed}>
                    {t("refund")}
                  </button>
                )}
              </>
            ) : (
              <>
                {!maxed && (
                  <span className={`hint ${canUnlock ? "" : "is-off"}`}>
                    <Key>{canUnlock ? "SPACE" : ""}</Key> {t("unlock")}
                  </span>
                )}
                {unlocked && (
                  <span className="hint">
                    <img src="/game/mouse_hint_rmb.webp" alt="" /> {t("refund")}
                  </span>
                )}
              </>
            )}
            {!maxed && (
              <span className="cost">
                <Medallion />
                <b className={available >= cost ? "enough" : "short"}>{available}</b> / {cost}
              </span>
            )}
          </div>
        </footer>
      )}
    </div>
  );
};
