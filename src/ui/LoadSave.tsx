// Asks for a save file, and says where Windows keeps them.
import type { T } from "./Hud";

const SAVE_FOLDER = "C:\\Program Files (x86)\\Steam\\userdata";
const pathOf = (file: string) => [SAVE_FOLDER, "<number>", "1203620", "remote", file];

type Props = { t: T; onFile: (file: File) => void; again: boolean; onCopied: () => void; /** For the map, which reads the world's save as well. */ map?: boolean; /** For the chests, which are only in the world's. */ chests?: boolean };
export const LoadSave = ({ t, onFile, again, onCopied, map = false, chests = false }: Props) => {
  const copy = () => void navigator.clipboard.writeText(SAVE_FOLDER).then(onCopied, () => {});
  return (
    <section className="load-save">
      {!again && <h3>{t(chests ? "chestsTitle" : map ? "mapSaveTitle" : "saveTitle")}</h3>}
      {!again && map && <p>{t("mapSaveWhy")}</p>}
      {!again && chests && <p>{t("chestsWhy")}</p>}
      <label className="fancy-button">
        <span>{t(again ? "saveAgain" : map ? "mapSaveLoad" : "saveLoad")}</span>
        <input type="file" accept=".ksd" multiple={map} className="sr-only" onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; files.forEach(onFile); }} />
      </label>
      <p>{t(chests ? "chestsPath" : map ? "mapSavePath" : "savePath")}</p>
      <p className="path"><code>{pathOf(chests ? "world0.ksd" : map ? "character0.ksd, world0.ksd" : "character0.ksd").flatMap((part, i) => [i ? <wbr key={i} /> : null, i ? `\\${part}` : part])}</code></p>
      <ol>
        <li>{t("saveStep1")} <button type="button" className="text-button" onClick={copy}>{t("saveCopy")}</button></li>
        <li>{t("saveStep2")}</li>
        <li>{t(chests ? "chestsStep3" : map ? "mapSaveStep3" : "saveStep3")}</li>
      </ol>
      <p className="quiet">{t(chests ? "chestsPrivate" : "savePrivate")}</p>
    </section>
  );
};
