import { useId, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { BIOMES, MAX_FLAME_LEVEL, MAX_PLAYER_LEVEL, SKILL_TEXT_LOCALES, parseSkillBuild, selectionToBuild, type SkillBuild } from "../core";
import { compactLink, legacyLink, readPasted, type BuildSource } from "../share/links";
import { sharedBudget, summary, updateSettings, useStore } from "../state/store";
import { play } from "../audio/sounds";
import { CardArt } from "./CardArt";
import type { T } from "./Hud";
import { Modal } from "./Modal";

export const Panel = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="card card-open panel">
    <CardArt cls="Neutral" unlocked outlined />
    <header data-card-header><div><h2>{title}</h2></div></header>
    <div className="card-body">{children}</div>
  </div>
);

const LinkField = ({ label, hint, value, t, onCopied }: { label: string; hint: string; value: string; t: T; onCopied: () => void }) => {
  const id = useId();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      void play("select");
      onCopied();
    } catch {
      document.getElementById(id)?.focus();
      (document.getElementById(id) as HTMLInputElement | null)?.select();
    }
  };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="row">
        <input id={id} readOnly value={value} onFocus={(e) => e.currentTarget.select()} aria-describedby={`${id}-hint`} />
        <button type="button" className="game-button" onClick={copy}>{t("copy")}</button>
      </div>
      <small id={`${id}-hint`}>{hint}</small>
    </div>
  );
};

type ShareProps = { t: T; onClose: () => void; onSource: (source: BuildSource) => Promise<boolean>; onBuild: (build: SkillBuild) => void; onSave: (file: File) => void; toast: (text: string) => void };

export const ShareDialog = ({ t, onClose, onSource, onBuild, onSave, toast }: ShareProps) => {
  const state = useStore((s) => s);
  const [pasted, setPasted] = useState("");
  const [busy, setBusy] = useState(false);
  const pasteId = useId();
  const empty = Object.keys(state.levels).length === 0 && Object.keys(state.gear).length === 0;
  const links = useMemo(() => {
    const budget = sharedBudget(state);
    return { own: compactLink(location.origin, state.levels, budget, state), other: legacyLink(state.levels, budget) };
  }, [state]);

  const load = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    if (await onSource(readPasted(pasted))) onClose();
    setBusy(false);
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(selectionToBuild(state.levels, sharedBudget(state)), null, 2)], { type: "application/json" }));
    const link = Object.assign(document.createElement("a"), { href: url, download: "enshrouded-build.json" });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (/\.ksd$/i.test(file.name)) {
      onSave(file);
      onClose();
      return;
    }
    try {
      const build = parseSkillBuild(JSON.parse(await file.text()));
      if (!build) throw new Error();
      onBuild(build);
      onClose();
    } catch {
      toast(t("invalidCode"));
    }
  };

  return (
    <Modal label={t("shareTitle")} onClose={onClose} t={t}>
      <Panel title={t("shareTitle")}>
        {empty ? (
          <p>{t("noSkills")}</p>
        ) : (
          <>
            <LinkField label={t("shareUrl")} hint={t("shareHint")} value={links.own} t={t} onCopied={() => toast(t("copied"))} />
            <LinkField label={t("gameLink")} hint={t("gameLinkHint")} value={links.other} t={t} onCopied={() => toast(t("copied"))} />
          </>
        )}
        <form className="field" onSubmit={load}>
          <label htmlFor={pasteId}>{t("importTitle")}</label>
          <div className="row">
            <input id={pasteId} value={pasted} onChange={(e) => setPasted(e.target.value)} aria-describedby={`${pasteId}-hint`} autoComplete="off" spellCheck={false} />
            <button type="submit" className="game-button" disabled={!pasted.trim() || busy}>{t("load")}</button>
          </div>
          <small id={`${pasteId}-hint`}>{t("pasteHint")}</small>
        </form>
        <div className="row links">
          <button type="button" className="text-button" disabled={empty} onClick={download}>{t("exportJson")}</button>
          <label className="text-button">
            {t("importJson")}
            <input type="file" accept="application/json,.json,.ksd" className="sr-only" onChange={(e) => void upload(e.target.files?.[0])} />
          </label>
        </div>
      </Panel>
    </Modal>
  );
};

const Range = ({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) => {
  const id = useId();
  return (
    <div className="setting">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <output htmlFor={id}>{value}</output>
    </div>
  );
};
const Check = ({ label, checked, onChange, detail }: { label: string; checked: boolean; onChange: (on: boolean) => void; detail?: string }) => (
  <label className="check">
    <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    <span>{label}</span>
    {detail && <small>{detail}</small>}
  </label>
);

export const SettingsDialog = ({ t, onClose }: { t: T; onClose: () => void }) => {
  const state = useStore((s) => s);
  const languageId = useId();
  return (
    <Modal label={t("settings")} onClose={onClose} t={t}>
      <Panel title={t("settings")}>
        <Range label={t("playerLevel")} value={state.playerLevel} min={1} max={MAX_PLAYER_LEVEL} onChange={(playerLevel) => updateSettings({ playerLevel })} />
        <Range label={t("flameLevel")} value={state.flameLevel} min={1} max={MAX_FLAME_LEVEL} onChange={(flameLevel) => updateSettings({ flameLevel })} />
        <fieldset>
          <legend>{t("biomeBudget")} · {summary(state).max}</legend>
          {BIOMES.map((biome) => (
            <Check
              key={biome.id}
              label={t(`biome_${biome.id}` as Parameters<T>[0])}
              detail={`+${biome.explorationPoints}`}
              checked={state.biomes.includes(biome.id)}
              onChange={(on) => updateSettings({ biomes: BIOMES.map((b) => b.id).filter((id) => (id === biome.id ? on : state.biomes.includes(id))) })}
            />
          ))}
        </fieldset>
        <div className="checks">
          <Check label={t("hardcap")} checked={state.hardCap} onChange={(hardCap) => updateSettings({ hardCap })} />
          <Check label={t("sound")} checked={state.sound} onChange={(sound) => updateSettings({ sound })} />
        </div>
        <div className="setting">
          <label htmlFor={languageId}>{t("language")}</label>
          <select id={languageId} value={state.locale} onChange={(e) => updateSettings({ locale: e.target.value })}>
            {SKILL_TEXT_LOCALES.map(({ code, name }) => <option key={code} value={code} lang={code}>{name}</option>)}
          </select>
        </div>
        <p className="about">
          {t("aboutText")} {t("aboutData")} <a href="https://github.com/AaronLayton/enshrouded-skills" target="_blank" rel="noreferrer">{t("source")}</a>
        </p>
      </Panel>
    </Modal>
  );
};

type ConfirmProps = { title: string; message: string; confirm: string; t: T; onConfirm: () => void; onClose: () => void };
export const ConfirmDialog = ({ title, message, confirm, t, onConfirm, onClose }: ConfirmProps) => (
  <Modal label={title} onClose={onClose} t={t} className="is-small">
    <Panel title={title}>
      <p>{message}</p>
      <div className="row actions">
        <button type="button" className="game-button" autoFocus onClick={() => { onClose(); onConfirm(); }}>{confirm}</button>
        <button type="button" className="game-button" onClick={() => { void play("back"); onClose(); }}>{t("cancel")}</button>
      </div>
    </Panel>
  </Modal>
);
