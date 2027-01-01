import type { ReactNode } from "react";

export const Key = ({ children }: { children?: ReactNode }) => <kbd className={children ? "key" : "key is-blank"}>{children}</kbd>;
export const Medallion = () => <img className="medallion" src="/game/token_skillpoint_icon.webp" alt="" />;
