import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SkillNodes, getNodeName, type SkillBuild } from "./core";
import { bonusLevels, loadItems, skillBoosts, useItems } from "./gear/data";
import { gearFromSave, type Gear } from "./gear/gear";
import { CLASS_HINTS, type NodeState } from "./render/config";
import { nodeById } from "./render/scene";
import { detectLocale, loadLocale, translate, type TextKey } from "./i18n";
import { readParams, resolveShortCode, type BuildSource } from "./share/links";
import { commit, getState, loadBuild, loadCharacter, previewAction, resetBuild, savedLocale, summary, updateSettings, useStore } from "./state/store";
import { play, setSoundEnabled, wakeAudio } from "./audio/sounds";
import { preloadCardArt } from "./ui/CardArt";
import { ConfirmDialog, SettingsDialog, ShareDialog } from "./ui/Dialogs";
import { GearPage } from "./ui/Gear";
import { Legend, OTHER_TAB_KEYS, PAGE_KEYS, Points, Stats, Tools, TopBar, type Page } from "./ui/Hud";
import { Modal } from "./ui/Modal";
import { Search } from "./ui/Search";
import { SkillCard } from "./ui/SkillCard";
import { StoragePage } from "./ui/Storage";
import { TreeStage, type StageHandle } from "./ui/TreeStage";
import { Key } from "./ui/bits";
import { WorldMap, readMapLink, type MapHandle } from "./ui/WorldMap";

type Open =
  | { kind: "skill"; id: string }
  | { kind: "share" }
  | { kind: "settings" }
  | { kind: "reset" }
  | { kind: "refund"; id: string; also: number }
  | { kind: "cap" };

const BASE_TITLE = document.title;
const NO_BONUS: Record<string, number> = {};
const CAP_HINT_KEY = "capMessage" satisfies TextKey;

export const App = () => {
  const state = useStore((s) => s);
  const [locale, setLocale] = useState("en");
  const [ready, setReady] = useState(false);
  const [failure, setFailure] = useState<null | "gl" | "load">(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [searching, setSearching] = useState(false);
  const [matches, setMatches] = useState<ReadonlySet<string> | null>(null);
  const [closed, setClosed] = useState(false);
  const [mapLink] = useState(() => readMapLink(new URLSearchParams(location.search)));
  const [page, setPage] = useState<Page>(mapLink ? "world" : "skills");
  const [toast, setToast] = useState<{ text: string; n: number } | null>(null);
  const stage = useRef<StageHandle>(null);
  const tip = useRef<HTMLDivElement>(null);
  const map = useRef<MapHandle>(null);

  const t = useCallback((key: TextKey, values?: Record<string, string | number>) => translate(locale, key, values), [locale]);
  const say = useCallback((text: string) => setToast((last) => ({ text, n: (last?.n ?? 0) + 1 })), []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2600 + toast.text.length * 35);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => updateSettings({ locale: detectLocale(savedLocale) }), []);
  useEffect(() => {
    let current = true;
    loadLocale(state.locale)
      .then((code) => current && setLocale(code))
      .catch(() => {});
    return () => void (current = false);
  }, [state.locale]);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  useEffect(() => setSoundEnabled(state.sound), [state.sound]);

  const items = useItems(locale, page !== "skills" || Object.keys(state.gear).length > 0, () => say(t("itemsError")));
  const bonus = useMemo(() => (items ? bonusLevels(skillBoosts(state.gear, items)) : NO_BONUS), [items, state.gear]);

  const showBuild = useCallback(
    (build: SkillBuild, shared: boolean, extras: { gear?: Gear; name?: string } = {}) => {
      stage.current?.snap();
      const report = loadBuild(build, { shared, ...extras });
      const names = (ids: string[]) => [...new Set(ids.map((id) => getNodeName(id, getState().locale)))].join(", ");
      if (report.removed.length) say(t("skillsRemoved", { names: names(report.removed) }));
      else if (report.disconnected.length) say(t("skillsDisconnected", { names: names(report.disconnected) }));
      else if (report.differentTree) say(t("differentTree"));
    },
    [say, t],
  );

  const openSource = useCallback(
    async (source: BuildSource, shared = false): Promise<boolean> => {
      if (source.kind === "none") return false;
      if (source.kind === "invalid") {
        say(t("invalidCode"));
        void play("failed");
        return false;
      }
      if (source.kind === "build") {
        showBuild(source.build, shared, source);
        return true;
      }
      say(t("loadingBuild"));
      try {
        showBuild(await resolveShortCode(source.id), shared);
        setToast(null);
        return true;
      } catch (error) {
        say(t(error instanceof Error && error.message === "not-found" ? "shortCodeMissing" : "shortCodeDown"));
        return false;
      }
    },
    [say, showBuild, t],
  );

  const openSave = useCallback(
    async (file: File) => {
      try {
        const [{ readCharacter }, { addSave }, buffer, known] = await Promise.all([import("./gear/save"), import("./map/progress"), file.arrayBuffer(), loadItems(getState().locale)]);
        const bytes = new Uint8Array(buffer);
        const { kind, flame } = addSave(bytes);
        // The same file tells the map what was done and the Chests page what is in store.
        if (kind === "world") {
          try {
            const count = (await import("./storage/store")).openWorld(bytes, file.name, file.lastModified);
            if (page === "chests") {
              say(t("chestsLoaded", { count }));
              void play("select");
              return;
            }
          } catch (error) {
            // The map can do without the chests.
            if (page === "chests") throw error;
          }
        }
        if (flame) updateSettings({ flameLevel: flame });
        const { levels, gear } = getState();
        // On the map a save is there for its progress, so a build being planned stays as it is.
        if (kind === "world" || (page === "world" && Object.keys(levels).length + Object.keys(gear).length > 0)) {
          say(t(kind === "world" ? "mapWorldLoaded" : "mapCharacterLoaded"));
          void play("select");
          if (kind === "world" && page !== "world") setPage("world");
          return;
        }
        const character = readCharacter(bytes);
        stage.current?.snap();
        loadCharacter(character, gearFromSave(character.items, known.kind));
        say(t("saveLoaded", { level: character.playerLevel, skills: Object.keys(character.skills).length, items: character.items.length }));
        void play("select");
      } catch (error) {
        const reason = error instanceof Error && error.name === "SaveError" ? (error as Error & { reason: string }).reason : "";
        say(t(reason === "old-world" ? "chestsOld" : reason === "unreadable" ? "saveUnreadable" : reason ? "saveWrong" : "itemsError"));
        void play("failed");
      }
    },
    [page, say, t],
  );
  // A save can be dropped anywhere on the page.
  useEffect(() => {
    const over = (e: DragEvent) => e.dataTransfer?.types.includes("Files") && e.preventDefault();
    const drop = (e: DragEvent) => {
      const files = [...(e.dataTransfer?.files ?? [])];
      if (!files.length) return;
      e.preventDefault();
      void (async () => {
        for (const file of files) await openSave(file);
      })();
    };
    addEventListener("dragover", over);
    addEventListener("drop", drop);
    return () => {
      removeEventListener("dragover", over);
      removeEventListener("drop", drop);
    };
  }, [openSave]);
  useEffect(() => {
    document.title = state.name ? `${state.name} · Enshrouded Skill Tree` : BASE_TITLE;
  }, [state.name]);

  // The link this page was opened with.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = new URLSearchParams(location.search);
    void openSource(readParams(params), true);
    const focus = params.get("focus");
    if (focus && nodeById.has(focus)) setOpen({ kind: "skill", id: focus });
    preloadCardArt();
  }, []);
  useEffect(() => {
    const focus = new URLSearchParams(location.search).get("focus");
    if (ready && focus) stage.current?.show(focus);
  }, [ready]);

  const unlock = (id: string) => {
    const level = getState().levels[id] ?? 0;
    const node = nodeById.get(id)!;
    // At full level the game's key does nothing; refunding is its own action.
    if (level >= node.maxLevel) return;
    const result = previewAction(id, "primary");
    if (result.type === "hard-cap") {
      void play("failed");
      setOpen({ kind: "cap" });
      return;
    }
    if (result.type !== "unlock" && result.type !== "level-up") {
      void play("failed");
      return;
    }
    commit(result);
    stage.current?.burst(id);
    void play(node.kind === "ActiveSkill" ? "activeSkill" : node.kind === "PassiveSkill" ? "passiveSkill" : "attribute");
  };

  const refund = (id: string, sure = false) => {
    const result = previewAction(id, "secondary");
    if (result.type !== "refund" && result.type !== "level-down") return;
    if (result.type === "refund" && result.removed.length > 1 && !sure) {
      setOpen({ kind: "refund", id, also: result.removed.length - 1 });
      return;
    }
    commit(result);
    void play("refund");
  };

  const openSkill = (id: string) => {
    void play("click");
    setOpen({ kind: "skill", id });
  };
  const closeTree = () => {
    void play("back");
    stage.current?.clearHover();
    setSearching(false);
    setClosed(true);
  };
  const openTree = () => {
    wakeAudio();
    setClosed(false);
    stage.current?.reopen();
    // The first wake-up is still starting the audio clock.
    setTimeout(() => void play("open"), 60);
  };

  const goTo = (next: Page) => {
    if (next === page) return;
    void play(next === "skills" ? "back" : "click");
    stage.current?.clearHover();
    setSearching(false);
    setPage(next);
  };

  const actions = useRef({ closeTree, openTree, unlock, refund, goTo });
  actions.current = { closeTree, openTree, unlock, refund, goTo };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (open || e.ctrlKey || e.metaKey || e.altKey || e.repeat || (e.target as HTMLElement).closest("input:not([type=range]), select, textarea")) return;
      const letter = e.key.toUpperCase();
      if (closed) {
        if (letter === "H" || e.key === "Enter" || e.key === "Escape") actions.current.openTree();
        return;
      }
      const tab = PAGE_KEYS.get(letter);
      if (tab) actions.current.goTo(tab);
      else if (page === "world") {
        if (e.key === "Escape") map.current?.back() || actions.current.goTo("skills");
        else if (letter === "F") map.current?.search();
        else if (letter === "C") map.current?.recenter();
        else if (letter === "L") map.current?.locate();
        else if (letter === "1") map.current?.people();
        else if (letter === "2") map.current?.panel();
        else if (letter === "3") map.current?.relief();
        else if (letter === "4") map.current?.voxels();
        else if (letter === "G") map.current?.walk();
        else if (letter === "+" || letter === "=") map.current?.zoom(1);
        else if (letter === "-") map.current?.zoom(-1);
        else if (OTHER_TAB_KEYS.has(letter)) say(t("notHere"));
        else return;
      }
      else if (letter === "C") setOpen({ kind: "share" });
      else if (page !== "skills") {
        if (e.key === "Escape") actions.current.goTo("skills");
        else if (OTHER_TAB_KEYS.has(letter)) say(t("notHere"));
        else return;
      }
      else if (e.key === "Escape") {
        if (searching) setSearching(false);
        else actions.current.closeTree();
      }
      else if (letter === "F") setSearching((on) => !on);
      else if (letter === "T") stage.current?.overview();
      else if (letter === "R") setOpen({ kind: "reset" });
      else if (letter === "P") setOpen({ kind: "settings" });
      else if (OTHER_TAB_KEYS.has(letter)) say(t("notHere"));
      else if (letter === "+" || letter === "=") stage.current?.zoom(1);
      else if (letter === "-") stage.current?.zoom(-1);
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [open, closed, searching, page, say, t]);

  const labels = useMemo(() => Object.fromEntries(CLASS_HINTS.map(({ nameKey }) => [nameKey, t(`class_${nameKey}` as TextKey)])), [t]);
  const nodeState = (id: string): NodeState => (state.levels[id] ? "activated" : state.selectable.has(id) ? "inreach" : "outofreach");
  const available = summary(state).left;
  const close = () => setOpen(null);

  const card = (id: string, opened: boolean) => (
    <SkillCard
      id={id}
      level={state.levels[id] ?? 0}
      bonus={bonus[id]}
      state={nodeState(id)}
      locale={locale}
      available={available}
      t={t}
      open={opened}
      titleId={opened ? "skill-title" : undefined}
      onUnlock={() => unlock(id)}
      onRefund={() => refund(id)}
    />
  );

  if (failure) {
    return (
      <main className="failure">
        <p>{t(failure === "gl" ? "glError" : "loadError")}</p>
      </main>
    );
  }
  return (
    <main className="screen" data-ready={ready || undefined} data-closed={closed || undefined} data-modal={open ? "" : undefined} data-page={page}>
      <h1 className="sr-only">Enshrouded {t("skills")}</h1>
      <div className="world" inert={closed || page !== "skills"}>
        <TreeStage
          ref={stage}
          labels={labels}
          locale={locale}
          help={t("treeHelp")}
          matches={matches}
          bonus={bonus}
          paused={!!open || closed || page !== "skills"}
          tip={tip}
          onHover={setHovered}
          onOpen={openSkill}
          onUnlock={unlock}
          onRefund={refund}
          onReady={() => setReady(true)}
          onError={setFailure}
        />
        <Points t={t} />
        <Stats t={t} />
        <Legend t={t} onZoom={(d) => stage.current?.zoom(d)} onClose={closeTree} />
        <Tools
          tools={[
            { id: "search", key: "F", label: t("search"), onClick: () => setSearching(!searching) },
            { id: "overview", key: "T", label: t("fit"), onClick: () => stage.current?.overview() },
            { id: "share", key: "C", label: t("share"), onClick: () => setOpen({ kind: "share" }) },
            { id: "reset", key: "R", label: t("reset"), onClick: () => setOpen({ kind: "reset" }) },
            { id: "settings", key: "P", label: t("settings"), onClick: () => setOpen({ kind: "settings" }) },
          ]}
        />
        {searching && (
          <Search
            t={t}
            locale={locale}
            onMatches={setMatches}
            onPick={(id) => {
              stage.current?.show(id);
              openSkill(id);
            }}
            onClose={() => setSearching(false)}
          />
        )}
        <div className="veil" />
      </div>
      {page === "world" && !closed && <WorldMap ref={map} t={t} locale={locale} items={items} paused={!!open} link={mapLink} onFile={(file) => void openSave(file)} onClose={() => goTo("skills")} toast={say} />}
      {page === "chests" && !closed && <StoragePage items={items} t={t} locale={locale} onFile={(file) => void openSave(file)} onClose={() => goTo("skills")} toast={say} />}
      {(page === "character" || page === "backpack") && !closed && (
        <GearPage page={page} items={items} t={t} locale={locale} onFile={(file) => void openSave(file)} onClose={() => goTo("skills")} onShare={() => setOpen({ kind: "share" })} onSource={(source) => void openSource(source)} toast={say} />
      )}
      <TopBar t={t} page={page} onPage={goTo} keysHidden={!!open} onOtherTab={() => say(t("notHere"))} />
      {hovered && !open && !closed && SkillNodes.nodes[hovered] && (
        <div ref={tip} key={hovered} className="tip" role="tooltip">
          {card(hovered, false)}
        </div>
      )}
      {open?.kind === "skill" && (
        <Modal labelledBy="skill-title" onClose={close} t={t}>
          {card(open.id, true)}
        </Modal>
      )}
      {open?.kind === "share" && <ShareDialog t={t} onClose={close} onSource={openSource} onBuild={(build) => showBuild(build, false)} onSave={(file) => void openSave(file)} toast={say} />}
      {open?.kind === "settings" && <SettingsDialog t={t} onClose={close} />}
      {open?.kind === "reset" && (
        <ConfirmDialog t={t} title={t("resetTitle")} message={t("resetMessage")} confirm={t("reset")} onClose={close} onConfirm={() => { resetBuild(); void play("refund"); }} />
      )}
      {open?.kind === "refund" && (
        <ConfirmDialog t={t} title={t("refundTitle")} message={t("refundMessage", { count: open.also })} confirm={t("refund")} onClose={close} onConfirm={() => refund(open.id, true)} />
      )}
      {open?.kind === "cap" && (
        <ConfirmDialog t={t} title={t("capTitle")} message={t(CAP_HINT_KEY)} confirm={t("settings")} onClose={close} onConfirm={() => setOpen({ kind: "settings" })} />
      )}
      {closed && (
        <button type="button" className="closed" onClick={openTree} autoFocus>
          <Key>H</Key> {t("opensTree")}
        </button>
      )}
      <p className="toast" role="status" data-on={toast ? "" : undefined}>{toast?.text}</p>
    </main>
  );
};
