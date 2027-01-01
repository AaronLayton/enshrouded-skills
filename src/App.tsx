import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SkillNodes, getNodeName, type SkillBuild } from "./core";
import { CLASS_HINTS, type NodeState } from "./render/config";
import { nodeById } from "./render/scene";
import { detectLocale, loadLocale, translate, type TextKey } from "./i18n";
import { readParams, resolveShortCode, type BuildSource } from "./share/links";
import { commit, getState, loadBuild, previewAction, resetBuild, savedLocale, summary, updateSettings, useStore } from "./state/store";
import { play, setSoundEnabled, wakeAudio } from "./audio/sounds";
import { preloadCardArt } from "./ui/CardArt";
import { ConfirmDialog, SettingsDialog, ShareDialog } from "./ui/Dialogs";
import { Legend, OTHER_TAB_KEYS, Points, Stats, Tools, TopBar } from "./ui/Hud";
import { Modal } from "./ui/Modal";
import { Search } from "./ui/Search";
import { SkillCard } from "./ui/SkillCard";
import { TreeStage, type StageHandle } from "./ui/TreeStage";
import { Key } from "./ui/bits";

type Open =
  | { kind: "skill"; id: string }
  | { kind: "share" }
  | { kind: "settings" }
  | { kind: "reset" }
  | { kind: "refund"; id: string; also: number }
  | { kind: "cap" };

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
  const [toast, setToast] = useState<{ text: string; n: number } | null>(null);
  const stage = useRef<StageHandle>(null);
  const tip = useRef<HTMLDivElement>(null);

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

  const showBuild = useCallback(
    (build: SkillBuild, shared: boolean) => {
      stage.current?.snap();
      const report = loadBuild(build, { shared });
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
        showBuild(source.build, shared);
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

  const actions = useRef({ closeTree, openTree, unlock, refund });
  actions.current = { closeTree, openTree, unlock, refund };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (open || e.ctrlKey || e.metaKey || e.altKey || e.repeat || (e.target as HTMLElement).closest("input, select, textarea")) return;
      const letter = e.key.toUpperCase();
      if (closed) {
        if (letter === "H" || e.key === "Enter" || e.key === "Escape") actions.current.openTree();
        return;
      }
      if (e.key === "Escape") {
        if (searching) setSearching(false);
        else actions.current.closeTree();
      }
      else if (letter === "F") setSearching((on) => !on);
      else if (letter === "T") stage.current?.overview();
      else if (letter === "C") setOpen({ kind: "share" });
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
  }, [open, closed, searching, say, t]);

  const labels = useMemo(() => Object.fromEntries(CLASS_HINTS.map(({ nameKey }) => [nameKey, t(`class_${nameKey}` as TextKey)])), [t]);
  const nodeState = (id: string): NodeState => (state.levels[id] ? "activated" : state.selectable.has(id) ? "inreach" : "outofreach");
  const available = summary(state).left;
  const close = () => setOpen(null);

  const card = (id: string, opened: boolean) => (
    <SkillCard
      id={id}
      level={state.levels[id] ?? 0}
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
    <main className="screen" data-ready={ready || undefined} data-closed={closed || undefined} data-modal={open ? "" : undefined}>
      <h1 className="sr-only">Enshrouded {t("skills")}</h1>
      <div className="world" inert={closed}>
        <TreeStage
          ref={stage}
          labels={labels}
          locale={locale}
          help={t("treeHelp")}
          matches={matches}
          paused={!!open || closed}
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
      <TopBar t={t} keysHidden={!!open} onOtherTab={() => say(t("notHere"))} />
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
      {open?.kind === "share" && <ShareDialog t={t} onClose={close} onSource={openSource} onBuild={(build) => showBuild(build, false)} toast={say} />}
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
