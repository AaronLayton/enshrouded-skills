// The Chests page: where every chest of a world stands, what is in it, and
// moving things between them. The save itself is never touched; "Save a copy"
// makes a new file.
import { useEffect, useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { loadStackFacts, type Items, type StackFacts } from "../gear/data";
import { play } from "../audio/sounds";
import { change, redo, undo, useStorage, type Storage } from "../storage/store";
import { GROUPS, add, at, difference, gather, isFull, move, plain, send, setSlot, split, tidyAll, tidyChest, used, type Group, type Know, type Spot } from "../storage/tidy";
import { gearOf, tailFor, writeWorld, type Chest, type FlameAltar, type Slots, type Stack } from "../storage/world";
import type { T } from "./Hud";
import { ItemInfo, Picture } from "./ItemInfo";
import { LoadSave } from "./LoadSave";
import { Modal } from "./Modal";
import { Room, type Box } from "./Room";
import { Panel } from "./Dialogs";
import { Slot, TipCard, type Tip } from "./Gear";
import { Key } from "./bits";

const AT_ONCE = 2;
const SHOWN = 120;
/** Chests this near each other on the ground stand on one spot. */
const ONE_SPOT = 0.6;
const WEARABLE = new Set(["head", "chest", "arms", "legs", "feet", "ring"]);

const flatAway = (a: Chest, b: Chest) => (a.place && b.place ? Math.hypot(a.place.x - b.place.x, a.place.z - b.place.z) : Infinity);
/** Numbers the chests from neighbour to neighbour; of a stack, "A" is the lowest. */
const nameChests = (chests: readonly Chest[]): string[] => {
  const spots: number[][] = [];
  chests.forEach((chest, i) => {
    const spot = spots.find(([first]) => flatAway(chests[first], chest) < ONE_SPOT);
    if (spot) spot.push(i);
    else spots.push([i]);
  });
  const west = (spot: number[]) => (chests[spot[0]].place ? chests[spot[0]].place!.x - chests[spot[0]].place!.z : Infinity);
  const left = [...spots].sort((a, b) => west(a) - west(b)), names: string[] = Array(chests.length).fill("");
  for (let n = 1, here = left.shift(); here; n++) {
    here.sort((a, b) => (chests[a].place?.y ?? 0) - (chests[b].place?.y ?? 0));
    here.forEach((i, level) => (names[i] = here!.length > 1 ? `${n}${String.fromCharCode(65 + level)}` : `${n}`));
    const from = chests[here[0]];
    left.sort((a, b) => flatAway(from, chests[a[0]]) - flatAway(from, chests[b[0]]));
    here = left.shift();
  }
  return names;
};
/** Which Flame Altar each chest is nearest to. */
const homesOf = (chests: readonly Chest[], altars: readonly FlameAltar[]): number[] =>
  chests.map(({ place }) => (place ? altars.reduce((best, a, i) => (Math.hypot(a.x - place.x, a.y - place.y, a.z - place.z) < Math.hypot(altars[best].x - place.x, altars[best].y - place.y, altars[best].z - place.z) ? i : best), 0) : 0));

const mainGroup = (slots: Slots, know: Know): Group | null => {
  const count = new Map<Group, number>();
  for (const s of slots) if (isFull(s)) count.set(know.group(s.id), (count.get(know.group(s.id)) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
};

/** What is being dragged: a slot of a chest, or something new. */
type Dragged = { from: Spot | null; stack: Stack };
type Drag = Dragged & { x: number; y: number; over: { chest: number; slot?: number } | null };
const FAR_ENOUGH = 6;

const SaveDialog = ({ storage, items, t, when, onClose, toast }: { storage: Storage; items: Items; t: T; when: string; onClose: () => void; toast: (text: string) => void }) => {
  const changes = useMemo(() => difference(storage.chests.map((c) => c.slots), storage.contents).sort((a, b) => b.by - a.by), [storage]);
  const original = storage.fileName.replace(/^.*?(world\d+).*$/i, "$1") + ".ksd";
  const save = () => {
    const name = original.replace(".ksd", "-sorted.ksd");
    try {
      const url = URL.createObjectURL(new Blob([writeWorld(storage.file, storage.contents) as Uint8Array<ArrayBuffer>], { type: "application/octet-stream" }));
      const link = Object.assign(document.createElement("a"), { href: url, download: name });
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      void play("select");
      toast(t("chestsSaved", { name }));
      onClose();
    } catch {
      void play("failed");
      toast(t("chestsSaveFailed"));
    }
  };
  return (
    <Modal label={t("chestsSaveTitle")} onClose={onClose} t={t}>
      <Panel title={t("chestsSaveTitle")}>
        {changes.length === 0 ? <p>✓ {t("chestsSame")}</p> : (
          <div>
            <p>{t("chestsChanged")}</p>
            <ul className="save-changes">{changes.map(({ id, by }) => <li key={id} data-less={by < 0 || undefined}><b>{by > 0 ? "+" : "−"}{Math.abs(by)}</b> {items.name(id)}</li>)}</ul>
          </div>
        )}
        <p>{t("chestsSaveOld", { time: when })}</p>
        <ol className="save-steps">{(["chestsSaveStep1", "chestsSaveStep2", "chestsSaveStep3"] as const).map((key) => <li key={key}>{t(key, { file: original })}</li>)}</ol>
        <p className="about">{t("chestsSaveNew")}</p>
        <div className="row"><button type="button" className="game-button" onClick={save}>{t("chestsDownload")}</button></div>
      </Panel>
    </Modal>
  );
};

type Props = { items: Items | null; t: T; locale: string; onFile: (file: File) => void; onClose: () => void; toast: (text: string) => void };

export const StoragePage = ({ items, t, locale, onFile, onClose, toast }: Props) => {
  const storage = useStorage();
  const [facts, setFacts] = useState<StackFacts | null>(null);
  useEffect(() => {
    let current = true;
    loadStackFacts().then((loaded) => current && setFacts(loaded), () => current && toast(t("itemsError")));
    return () => void (current = false);
  }, []);
  if (!items || !facts) return <section className="gear"><p className="gear-wait">{t("loadingItems")}</p></section>;
  if (!storage)
    return (
      <section className="gear" data-page="chests" data-empty aria-label={t("chests")}>
        <div className="bags"><LoadSave t={t} onFile={onFile} again={false} chests onCopied={() => toast(t("saveCopied"))} /></div>
      </section>
    );
  // A new save starts with nothing chosen.
  return <Chests key={storage.date + storage.fileName} storage={storage} items={items} facts={facts} t={t} locale={locale} onFile={onFile} onClose={onClose} toast={toast} />;
};

const Chests = ({ storage, items, facts, t, locale, onFile, onClose, toast }: Omit<Props, "items"> & { storage: Storage; items: Items; facts: StackFacts }) => {
  const { chests, contents, altars } = storage;
  const know = useMemo<Know>(
    () => ({
      // A thing this site has not heard of is never put on a pile.
      stack: (id) => facts.items[id]?.[0] ?? 1,
      group: (id) => GROUPS[facts.items[id]?.[1] ?? GROUPS.length - 1],
      name: items.name,
      level: (stack) => gearOf(stack).level ?? 0,
    }),
    [facts, items],
  );
  const names = useMemo(() => nameChests(chests), [chests]);
  const homes = useMemo(() => homesOf(chests, altars), [chests, altars]);
  const homeList = useMemo(() => [...new Set(homes)].sort((a, b) => homes.filter((h) => h === b).length - homes.filter((h) => h === a).length), [homes]);
  const [home, setHome] = useState(homeList[0] ?? 0);
  const [making, setMaking] = useState(false);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<readonly number[]>([]);
  const [picked, setPicked] = useState<Spot | null>(null);
  const [keep, setKeep] = useState<ReadonlySet<number>>(new Set());
  const [drag, setDrag] = useState<Drag | null>(null);
  const [tip, setTip] = useState<Tip>(null);
  /** The chest the pointer is on, in the plan or the list. */
  const [near, setNear] = useState<{ index: number; box: DOMRect; listed: boolean } | null>(null);
  const [only, setOnly] = useState<Group | null>(null);
  const [saving, setSaving] = useState(false);
  const findId = useId(), amountId = useId(), sendId = useId();
  const find = useRef<HTMLInputElement>(null), panel = useRef<HTMLDivElement>(null);

  const here = useMemo(() => chests.map((_, i) => i).filter((i) => homes[i] === home).sort((a, b) => names[a].localeCompare(names[b], "en", { numeric: true })), [chests, homes, home, names]);
  const when = new Date(storage.date).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  const typeName = (i: number) => chests[i].name || items.name(chests[i].type);

  const wanted = query.trim().toLocaleLowerCase();
  const searching = !making && (wanted !== "" || only !== null);
  const fits = useMemo(() => {
    const named = (id: number) => items.name(id).toLocaleLowerCase().includes(wanted);
    const among = making ? items.all() : contents.flatMap((slots) => slots.filter(isFull).map((s) => s.id));
    // "Wood" is for wood. Only a word that is in no name is looked for among the kinds.
    if (only && !making) return (id: number) => know.group(id) === only && named(id);
    return among.some(named) ? named : (id: number) => [items.type(id), t(`group_${know.group(id)}`)].some((text) => text.toLocaleLowerCase().includes(wanted));
  }, [items, know, t, wanted, making, contents, only]);
  /** Everything that matches, by name, and how much of it each chest has. */
  const found = useMemo(() => {
    if (!searching) return [];
    const byName = new Map<string, { id: number; total: number; chests: Map<number, number> }>();
    contents.forEach((slots, chest) =>
      slots.forEach((s) => {
        if (!isFull(s) || !fits(s.id)) return;
        const row = byName.get(items.name(s.id)) ?? { id: s.id, total: 0, chests: new Map() };
        row.total += s.count;
        row.chests.set(chest, (row.chests.get(chest) ?? 0) + s.count);
        byName.set(items.name(s.id), row);
      }),
    );
    const starts = (name: string) => Number(!name.toLocaleLowerCase().startsWith(wanted));
    return [...byName].map(([name, row]) => ({ name, ...row, chests: [...row.chests].sort((a, b) => b[1] - a[1]) })).sort((a, b) => starts(a.name) - starts(b.name) || a.name.localeCompare(b.name));
  }, [searching, contents, fits, items, wanted]);
  const makeable = useMemo(() => {
    if (!making) return [];
    const seen = new Set<string>();
    return items.all().filter((id) => facts.items[id] && (know.stack(id) > 1 || (WEARABLE.has(items.kind(id) ?? "") && items.found(id))) && fits(id))
      .sort((a, b) => items.name(a).localeCompare(items.name(b)))
      // Of several that look the same, one is enough.
      .filter((id) => { const face = `${items.name(id)}/${items.picture(id).src}/${items.found(id)}`; return !seen.has(face) && seen.add(face); });
  }, [making, items, facts, know, fits]);
  const made = (id: number): Stack => {
    const levels = items.found(id);
    return know.stack(id) > 1 || !levels ? plain(id, Math.max(1, know.stack(id))) : { id, count: 1, tail: tailFor(levels[1], items.perkCount(id)) };
  };

  const hits = useMemo(() => {
    const sum = new Map<number, number>();
    for (const row of found) for (const [chest, count] of row.chests) sum.set(chest, (sum.get(chest) ?? 0) + count);
    return sum;
  }, [found]);
  const boxes = useMemo<Box[]>(
    () =>
      here.map((index) => {
        const slots = contents[index], group = mainGroup(slots, know);
        const shown = slots.filter(isFull).filter((s) => (searching ? fits(s.id) : know.group(s.id) === group)).sort((a, b) => b.count - a.count)[0];
        return {
          index, label: names[index], chest: chests[index], share: used(slots) / slots.length, open: open.includes(index),
          title: `${names[index]} · ${typeName(index)} · ${t("chestsUsed", { used: used(slots), all: slots.length })}${group ? ` · ${t(`group_${group}`)}` : ""}`,
          picture: shown && items.picture(shown.id).src, count: searching ? hits.get(index) : undefined, dim: searching && !hits.has(index),
        };
      }),
    [here, contents, know, searching, fits, names, chests, open, hits, items, t],
  );

  const show = (index: number) => {
    void play("click");
    setNear(null);
    setHome(homes[index]);
    setOpen((now) => (now.includes(index) ? now : [index, ...now].slice(0, AT_ONCE)));
  };
  const toggle = (index: number) => {
    if (!open.includes(index)) return show(index);
    void play("back");
    setOpen(open.filter((i) => i !== index));
    if (picked?.chest === index) setPicked(null);
  };
  /** Takes the change if there is one, and says so when there is not. */
  const apply = (next: Slots[] | null, failure = t("chestsFull")) => {
    setTip(null);
    if (change(next)) return void play("select"), true;
    void play("failed");
    toast(failure);
    return false;
  };
  const drop = ({ from, stack }: Dragged, to: { chest: number; slot?: number }) => {
    if (from) {
      if (to.slot === undefined) return to.chest !== from.chest && void apply(send(contents, from, to.chest, know));
      const spot = { chest: to.chest, slot: to.slot };
      if (spot.chest === from.chest && spot.slot === from.slot) return;
      if (apply(move(contents, from, spot, know))) setPicked(spot);
      return;
    }
    // Something new never replaces what is there.
    if (to.slot !== undefined && !at(contents, { chest: to.chest, slot: to.slot })) return void apply(setSlot(contents, { chest: to.chest, slot: to.slot }, stack));
    const { slots, left } = add(contents[to.chest], stack, know);
    apply(left < stack.count ? contents.map((s, i) => (i === to.chest ? slots : s)) : null);
  };

  // Dragging is done by hand, so that a chest on the plan can be a target too.
  const grab = (e: ReactPointerEvent, what: Dragged) => {
    if (e.button !== 0 || e.pointerType === "touch") return;
    e.preventDefault();
    const start = { x: e.clientX, y: e.clientY };
    let on = false;
    const under = (x: number, y: number): Drag["over"] => {
      const el = document.elementFromPoint(x, y)?.closest<HTMLElement | SVGElement>("[data-drop-chest]");
      return el ? { chest: Number(el.dataset.dropChest), ...(el.dataset.dropSlot ? { slot: Number(el.dataset.dropSlot) } : {}) } : null;
    };
    const moved = (ev: PointerEvent) => {
      if (!on && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < FAR_ENOUGH) return;
      if (!on) setTip(null);
      on = true;
      setDrag({ ...what, x: ev.clientX, y: ev.clientY, over: under(ev.clientX, ev.clientY) });
    };
    const end = (ev: PointerEvent) => {
      removeEventListener("pointermove", moved);
      removeEventListener("pointerup", end);
      removeEventListener("pointercancel", end);
      if (!on) return;
      setDrag(null);
      // The click that follows is part of the drag.
      const swallow = (c: MouseEvent) => c.stopPropagation();
      addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => removeEventListener("click", swallow, true), 0);
      const to = ev.type === "pointerup" && under(ev.clientX, ev.clientY);
      if (to) latest.current.drop(what, to);
    };
    addEventListener("pointermove", moved);
    addEventListener("pointerup", end);
    addEventListener("pointercancel", end);
  };
  const latest = useRef({ drop });
  latest.current = { drop };

  const sortAll = () => {
    const chosen = here.filter((i) => !keep.has(i));
    const count = (all: readonly Slots[]) => chosen.reduce((sum, i) => sum + used(all[i]), 0);
    const next = tidyAll(chests, contents, chosen, know);
    if (JSON.stringify(next.map((s) => s.map((x) => (isFull(x) ? x : null)))) === JSON.stringify(contents.map((s) => s.map((x) => (isFull(x) ? x : null))))) return toast(t("chestsSortedSame"));
    if (apply(next)) {
      setPicked(null);
      toast(t("chestsSortedAll", { before: count(contents), after: count(next) }));
    }
  };

  /** One step back: out of the piece, the list, the search, and then the chests. */
  const leave = () => {
    void play("back");
    if (picked) setPicked(null);
    else if (making) [setMaking(false), setQuery("")];
    else if (query || only) [setQuery(""), setOnly(null)];
    else setOpen([]);
  };
  const search = () => {
    setPicked(null);
    // The field is not there yet when a piece is open.
    if (find.current) find.current.focus();
    else setTimeout(() => find.current?.focus());
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      const typing = (e.target as HTMLElement).closest("input, select, textarea");
      const letter = e.key.toLowerCase(), held = e.ctrlKey || e.metaKey;
      if ((letter === "z" || letter === "y") && !e.altKey && (!typing || (held && !(typing as HTMLInputElement).value))) (letter === "y" || e.shiftKey ? redo : undo)();
      else if (e.key === "Escape" && (picked || making || query || only || open.length)) leave();
      else if (letter === "f" && !typing && !held && !e.altKey) search();
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    addEventListener("keydown", key, true);
    return () => removeEventListener("keydown", key, true);
  }, [picked, making, query, only, open.length]);

  const stack = picked && at(contents, picked);
  useEffect(() => void panel.current?.scrollTo(0, 0), [!stack, making]);
  const kinds = useMemo(() => {
    const count = new Map<Group, number>();
    for (const i of here) for (const s of contents[i]) if (isFull(s)) count.set(know.group(s.id), (count.get(know.group(s.id)) ?? 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1]);
  }, [here, contents, know]);
  const filled = here.reduce((sum, i) => sum + used(contents[i]), 0), room = here.reduce((sum, i) => sum + contents[i].length, 0);
  const number = (n: number) => n.toLocaleString(locale);

  const openChest = (index: number) => {
    const slots = contents[index], { place, magic } = chests[index];
    const other = open.find((i) => i !== index);
    return (
      <section key={index} className="open-chest" aria-label={`${names[index]} ${typeName(index)}`} data-drop-chest={index} data-over={(drag?.over?.chest === index && drag.over.slot === undefined) || undefined}>
        <div className="panel-head">
          <h3>{names[index]} <small>{typeName(index)}{magic && <abbr title={t("chestsMagic")}> ✦</abbr>} · {t("chestsUsed", { used: used(slots), all: slots.length })}</small></h3>
          <button type="button" className="drop" aria-label={t("close")} onClick={() => toggle(index)}>×</button>
        </div>
        <div className="bag">
          {slots.map((s, slot) => {
            const over = drag?.over?.chest === index && drag.over.slot === slot, spot = { chest: index, slot }, target = { "data-drop-chest": index, "data-drop-slot": slot };
            if (!isFull(s)) return <span key={slot} className="slot is-gap" {...target} data-active={over || undefined} />;
            const gear = gearOf(s), chosen = picked?.chest === index && picked.slot === slot;
            return (
              <Slot
                key={slot}
                items={items}
                item={gear}
                label=""
                count={s.count}
                active={chosen || over}
                onTip={(box) => setTip(box && !drag ? { item: gear, worn: false, box } : null)}
                onClick={(e) => {
                  setTip(null);
                  if (e.shiftKey && other !== undefined) return void apply(send(contents, spot, other, know));
                  void play("click");
                  setPicked(chosen ? null : spot);
                }}
                more={{
                  ...target,
                  "aria-pressed": chosen,
                  "data-dim": (searching && !fits(s.id)) || undefined,
                  "data-held": (drag?.from?.chest === index && drag.from.slot === slot) || undefined,
                  onPointerDown: (e) => grab(e, { from: spot, stack: s }),
                }}
              />
            );
          })}
        </div>
        <div className="layer-tools">
          <button type="button" className="text-button" onClick={() => { const next = tidyChest(slots, know); if (apply(contents.map((s, i) => (i === index ? next : s)))) toast(t("chestsSorted", { name: names[index] })); }}>{t("chestsSort")}</button>
          {place && <a className="text-button" href={`/?map=${Math.round(place.x)},${Math.round(place.z)},4&pin`}>{t("chestsShowMap")}</a>}
          <label className="check"><input type="checkbox" checked={keep.has(index)} onChange={() => setKeep((now) => { const next = new Set(now); if (!next.delete(index)) next.add(index); return next; })} /> {t("chestsKeep")}</label>
        </div>
      </section>
    );
  };

  const piece = stack && picked && (
    <>
      <div className="panel-head">
        <button type="button" className="text-button" onClick={leave}>‹ {t("back")}</button>
        <h3>{names[picked.chest]} <small>{typeName(picked.chest)}</small></h3>
      </div>
      <div className="chips">
        <button type="button" onClick={() => apply(gather(contents, stack.id, picked.chest, know))}>{t("chestsGather")}</button>
        {stack.count > 1 && <button type="button" onClick={() => apply(split(contents, picked, Math.floor(stack.count / 2)))}>{t("chestsSplit")}</button>}
        <button type="button" onClick={() => { const slot = contents[picked.chest].findIndex((s) => !isFull(s)); apply(slot < 0 ? null : setSlot(contents, { chest: picked.chest, slot }, stack)); }}>{t("chestsCopy")}</button>
        <button type="button" onClick={() => { if (apply(setSlot(contents, picked, null))) setPicked(null); }}>{t("chestsDelete")}</button>
      </div>
      <div className="tune">
        <label htmlFor={sendId}>{t("chestsSendTo")}</label>
        <select id={sendId} value="" onChange={(e) => { if (apply(send(contents, picked, Number(e.target.value), know))) setPicked(null); }}>
          <option value="" disabled>–</option>
          {here.filter((i) => i !== picked.chest).map((i) => <option key={i} value={i}>{names[i]} · {typeName(i)} ({t("chestsUsed", { used: used(contents[i]), all: contents[i].length })})</option>)}
        </select>
        {know.stack(stack.id) > 1 && (
          <>
            <label htmlFor={amountId}>{t("chestsAmount")}</label>
            <input
              id={amountId}
              key={`${picked.chest}/${picked.slot}/${stack.count}`}
              inputMode="numeric"
              defaultValue={stack.count}
              onBlur={(e) => {
                const count = Math.min(Math.max(know.stack(stack.id), stack.count), Math.max(1, Math.floor(Number(e.target.value)) || stack.count));
                e.target.value = String(count);
                if (count !== stack.count) apply(setSlot(contents, picked, { ...stack, count }));
              }}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            />
          </>
        )}
      </div>
      <ItemInfo items={items} item={gearOf(stack)} worn={false} levels={{}} t={t} />
    </>
  );

  const field = (
    <div className="map-search">
      <label className="sr-only" htmlFor={findId}>{t("search")}</label>
      <input ref={find} id={findId} value={query} placeholder={t(making ? "chestsMakeFind" : "chestsFind")} onChange={(e) => setQuery(e.target.value)} autoComplete="off" spellCheck={false} />
    </div>
  );
  const maker = (
    <>
      <div className="panel-head">
        <button type="button" className="text-button" onClick={leave}>‹ {t("back")}</button>
        <h3>{t("chestsTabMake")}</h3>
      </div>
      {field}
      <p className="quiet">{t("chestsMakeHint")}</p>
      <div className="choices">
        <ul>
          {makeable.slice(0, SHOWN).map((id) => {
            const one = made(id);
            return (
              <li key={id}>
                <button type="button" data-rarity={items.rarity(gearOf(one))} onPointerDown={(e) => grab(e, { from: null, stack: one })} onClick={() => (open.length ? drop({ from: null, stack: one }, { chest: open[0] }) : toast(t("chestsMakeOpen")))}>
                  <span className="tile"><Picture items={items} id={id} /></span>
                  <span>{items.name(id)}<small>{t(`group_${know.group(id)}`)}</small></span>
                  {one.count > 1 && <b>×{one.count}</b>}
                </button>
              </li>
            );
          })}
        </ul>
        {!makeable.length && <p className="quiet">{t("noMatches")}</p>}
      </div>
    </>
  );
  const results = (
    <div className="choices">
      {only && <div className="chips"><button type="button" aria-pressed onClick={() => { void play("back"); setOnly(null); }}>{t(`group_${only}`)} ×</button></div>}
      <ul>
        {found.slice(0, SHOWN).map((row) => (
          <li key={row.name} className="found">
            <button type="button" data-rarity={items.rarity({ id: row.id })} onClick={() => show(row.chests[0][0])}>
              <span className="tile"><Picture items={items} id={row.id} /></span>
              <span>{row.name}<small>{t(row.chests.length === 1 ? "chestsTotalOne" : "chestsTotal", { count: number(row.total), chests: row.chests.length })}</small></span>
            </button>
            <div className="chips">{row.chests.map(([chest, count]) => <button key={chest} type="button" aria-pressed={open.includes(chest)} onPointerEnter={(e) => e.pointerType === "mouse" && setNear({ index: chest, box: e.currentTarget.getBoundingClientRect(), listed: true })} onPointerLeave={() => setNear(null)} onClick={() => show(chest)}>{names[chest]} ×{number(count)}</button>)}</div>
          </li>
        ))}
      </ul>
      {!found.length && <p className="quiet">{t("chestsNothing")}</p>}
    </div>
  );
  const start = (
    <>
      <section>
        <h3>{t("chestsSort")}</h3>
        <button type="button" className="fancy-button" onClick={sortAll}>{t("chestsSortAll")}</button>
        <p className="quiet">{t("chestsSortAllHint")}</p>
      </section>
      <section>
        <h3>{t("chestsSaveTitle")}</h3>
        <button type="button" className="fancy-button" onClick={() => { void play("click"); setSaving(true); }}>{t("chestsSave")}</button>
        <p className="quiet">{t("chestsFrom", { time: when })}</p>
      </section>
      <section>
        <h3>{t("chestsTabMake")}</h3>
        <button type="button" className="fancy-button" onClick={() => { void play("click"); setMaking(true); setQuery(""); setOnly(null); search(); }}>{t("chestsTabMake")}</button>
      </section>
      <section>
        <h3>{t("chestsAll", { count: here.length })}</h3>
        <ul className="regions">
          {kinds.map(([group, count]) => <li key={group}><button type="button" onClick={() => { void play("click"); setOnly(group); }}>{t(`group_${group}`)} <meter min={0} max={kinds[0][1]} value={count} aria-hidden /> <b>{number(count)}</b></button></li>)}
        </ul>
      </section>
      <LoadSave t={t} onFile={onFile} again chests onCopied={() => toast(t("saveCopied"))} />
    </>
  );

  /** What the card says of a chest: what it is, how full, and what is in it. */
  const chestCard = (index: number) => {
    const count = new Map<Group, number>();
    for (const s of contents[index]) if (isFull(s)) count.set(know.group(s.id), (count.get(know.group(s.id)) ?? 0) + 1);
    return (
      <div className="item-info" data-rarity={items.rarity({ id: chests[index].type })}>
        <header>
          <div>
            <h2>{names[index]}</h2>
            <p>{typeName(index)}</p>
            {chests[index].magic && <p className="item-slot">{t("chestsMagic")}</p>}
            <p className="item-level">{t("chestsUsed", { used: used(contents[index]), all: contents[index].length })}</p>
          </div>
          <Picture items={items} id={chests[index].type} />
        </header>
        <dl className="item-values">{[...count].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([group, n]) => <div key={group}><dd>{n}</dd><dt>{t(`group_${group}`)}</dt></div>)}</dl>
      </div>
    );
  };

  if (!chests.length)
    return (
      <section className="gear" data-page="chests" data-empty aria-label={t("chests")}>
        <div className="bags"><p>{t("chestsNone")}</p><LoadSave t={t} onFile={onFile} again chests onCopied={() => toast(t("saveCopied"))} /></div>
      </section>
    );
  return (
    <section className="gear" data-page="chests" data-view={stack ? "item" : making ? "list" : "home"} aria-label={t("chests")} data-dragging={drag ? "" : undefined}>
      <div className="bags">
        {open.length ? <div className="bag-scroll">{open.map(openChest)}</div> : (
          <>
            <h3>{t("chests")} <small>{t("chestsPick")}</small></h3>
            <div className="bag-scroll">
              <div className="bag">
                {here.map((i) => (
                  <Slot
                    key={i}
                    items={items}
                    item={{ id: chests[i].type }}
                    label={names[i]}
                    count={used(contents[i])}
                    number={names[i]}
                    active={near?.index === i || drag?.over?.chest === i}
                    onTip={(box) => setNear(box && { index: i, box, listed: true })}
                    onClick={() => toggle(i)}
                    more={{ "data-drop-chest": i, "data-dim": (searching && !hits.has(i)) || undefined }}
                  />
                ))}
              </div>
            </div>
          </>
        )}
        {open.length > 0 && <p className="quiet">{t("chestsShift")}</p>}
      </div>
      <div className="figure-space">
        {homeList.length > 1 && <div className="chips">{homeList.map((h, i) => <button key={h} type="button" aria-pressed={home === h} onClick={() => { setHome(h); setOpen([]); setPicked(null); }}>{t("chestsHome", { n: i + 1 })}</button>)}</div>}
        <Room key={home} boxes={boxes} altars={altars} over={drag?.over?.chest ?? null} lit={near?.listed ? near.index : null} t={t} onOpen={toggle} onPoint={(index, box) => setNear(index !== null && box && !drag ? { index, box, listed: false } : null)} />
      </div>
      <aside className="gear-side">
        <div className="armor-totals">
          <p className="big-value"><span>{t("chests")}</span><b>{here.length}</b></p>
          <p className="big-value"><span>{t("inUse")}</span><b>{t("chestsUsed", { used: number(filled), all: number(room) })}</b></p>
        </div>
        <div className="gold-panel">
          <div className="gold-scroll" ref={panel} tabIndex={-1}>{piece || (making ? maker : <>{field}{searching ? results : start}</>)}</div>
        </div>
      </aside>
      <div className="legend">
        <button type="button" className="hint" onClick={search}><Key>F</Key> {t("search")}</button>
        <button type="button" className="hint" disabled={!storage.past.length} onClick={() => { void play("back"); undo(); }}><Key>Z</Key> {t("chestsUndo")}</button>
        <button type="button" className="hint" disabled={!storage.future.length} onClick={() => { void play("click"); redo(); }}><Key>Y</Key> {t("chestsRedo")}</button>
        <button type="button" className="hint" onClick={onClose}><Key>ESC</Key> {t("back")}</button>
      </div>
      {drag && <div className="drag-ghost" style={{ left: drag.x, top: drag.y }}><Picture items={items} id={drag.stack.id} />{drag.stack.count > 1 && <b>{drag.stack.count}</b>}</div>}
      {tip && !drag && <TipCard tip={tip}><ItemInfo items={items} item={tip.item} worn={false} levels={{}} t={t} /></TipCard>}
      {near && !tip && !drag && <TipCard tip={near} small>{chestCard(near.index)}</TipCard>}
      {saving && <SaveDialog storage={storage} items={items} t={t} when={when} onClose={() => setSaving(false)} toast={toast} />}
    </section>
  );
};
