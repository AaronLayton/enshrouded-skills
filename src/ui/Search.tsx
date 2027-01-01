import { useEffect, useMemo, useRef, useState } from "react";
import { getNodesOfType, isSearchableQuery, searchSkills } from "../core";
import type { T } from "./Hud";

type Props = { t: T; locale: string; onMatches: (ids: Set<string> | null) => void; onPick: (id: string) => void; onClose: () => void };

export const Search = ({ t, locale, onMatches, onPick, onClose }: Props) => {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const searching = isSearchableQuery(query);
  const results = useMemo(() => (searching ? searchSkills(query, locale) : []), [query, locale, searching]);

  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    setActive(0);
    onMatches(searching ? new Set(results.flatMap((r) => getNodesOfType(r.key))) : null);
  }, [results, searching]);
  useEffect(() => () => onMatches(null), []);

  const pick = (index: number) => {
    const result = results[index];
    const [id] = result ? getNodesOfType(result.key) : [];
    if (id) onPick(id);
  };
  return (
    <div className="search" role="search">
      <input
        ref={input}
        role="combobox"
        aria-expanded={results.length > 0}
        aria-controls="search-results"
        aria-activedescendant={results.length ? `result-${active}` : undefined}
        aria-label={t("search")}
        placeholder={`${t("search")}…`}
        value={query}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
          else if (e.key === "Enter") pick(active);
          else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            const n = results.length;
            if (n) setActive((active + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
          } else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      />
      {searching && (
        <ul id="search-results" role="listbox" aria-label={t("search")}>
          {results.map((r, i) => (
            <li
              key={r.key}
              id={`result-${i}`}
              role="option"
              aria-selected={i === active}
              ref={i === active ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}
              onPointerEnter={() => setActive(i)}
              onClick={() => pick(i)}
            >
              {r.name}
            </li>
          ))}
          {results.length === 0 && <li className="none">{t("noMatches")}</li>}
        </ul>
      )}
    </div>
  );
};
