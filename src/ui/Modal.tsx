// Every card that takes over the screen: a native modal dialog with the
// game's "ESC Back" in the corner.
import { useEffect, useRef, type ReactNode } from "react";
import { play } from "../audio/sounds";
import type { T } from "./Hud";
import { Key } from "./bits";

type Props = { label?: string; labelledBy?: string; onClose: () => void; children: ReactNode; t: T; className?: string };

export const Modal = ({ label, labelledBy, onClose, children, t, className = "" }: Props) => {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    // A skill card opens without a lit button; the next Tab reaches it.
    if (dialog.querySelector(".card-open")) dialog.focus();
    return () => dialog.close();
  }, []);
  const back = () => {
    void play("back");
    onClose();
  };
  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      className={`modal ${className}`}
      aria-label={label}
      aria-labelledby={labelledBy}
      onCancel={(event) => {
        event.preventDefault();
        back();
      }}
      onPointerDown={(event) => event.target === event.currentTarget && back()}
      onContextMenu={(event) => event.target === event.currentTarget && event.preventDefault()}
    >
      {children}
      <div className="legend">
        <button type="button" className="hint" onClick={back}><Key>ESC</Key> {t("back")}</button>
      </div>
    </dialog>
  );
};
