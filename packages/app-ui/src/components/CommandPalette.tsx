import { useEffect, useMemo, useRef, useState } from "react";
import type { Messages } from "../i18n/messages.js";

export interface CommandPaletteAction {
  id: string;
  label: string;
  category: string;
  subtitle?: string;
  shortcut?: string;
  keywords?: readonly string[];
  disabled?: boolean;
  run: () => void;
}

export interface CommandPaletteProps {
  open: boolean;
  actions: readonly CommandPaletteAction[];
  onClose: () => void;
  messages: Messages;
}

function scoreAction(action: CommandPaletteAction, rawQuery: string): number {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return 1;
  const tokens = q.split(/\s+/).filter(Boolean);
  const haystack = [
    action.label,
    action.category,
    action.subtitle ?? "",
    ...(action.keywords ?? []),
  ]
    .join(" ")
    .toLowerCase();

  let score = 0;
  for (const token of tokens) {
    const idx = haystack.indexOf(token);
    if (idx === -1) {
      return 0;
    }
    if (action.label.toLowerCase().startsWith(token)) {
      score += 4;
    } else if (action.label.toLowerCase().includes(token)) {
      score += 2;
    } else {
      score += 1;
    }
  }
  return score;
}

export function CommandPalette({ open, actions, onClose, messages }: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => {
    const scored: Array<{ action: CommandPaletteAction; score: number }> = [];
    for (const action of actions) {
      if (action.disabled) continue;
      const score = scoreAction(action, query);
      if (score > 0) {
        scored.push({ action, score });
      }
    }
    if (query.trim().length > 0) {
      scored.sort((a, b) => b.score - a.score);
    }
    return scored.map((entry) => entry.action);
  }, [actions, query]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setSelectedIndex(0);
      return;
    }
    setSelectedIndex(0);
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [open]);

  useEffect(() => {
    setSelectedIndex((prev) => {
      if (filtered.length === 0) return 0;
      return Math.min(prev, filtered.length - 1);
    });
  }, [filtered.length]);

  if (!open) {
    return null;
  }

  const t = messages.commandPalette;

  function execute(action: CommandPaletteAction | undefined): void {
    if (!action || action.disabled) return;
    onClose();
    action.run();
  }

  return (
    <dialog
      open
      className="gaolda-palette-backdrop"
      aria-modal="true"
      aria-label={t.dialogLabel}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="gaolda-palette-card"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onClose();
          } else if (event.key === "ArrowDown") {
            event.preventDefault();
            setSelectedIndex((prev) => (filtered.length === 0 ? 0 : (prev + 1) % filtered.length));
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setSelectedIndex((prev) =>
              filtered.length === 0 ? 0 : (prev - 1 + filtered.length) % filtered.length,
            );
          } else if (event.key === "Enter") {
            event.preventDefault();
            execute(filtered[selectedIndex]);
          }
        }}
      >
        <div className="gaolda-palette-input-row">
          <input
            ref={inputRef}
            type="search"
            className="gaolda-palette-input"
            aria-label={t.placeholder}
            placeholder={t.placeholder}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelectedIndex(0);
            }}
          />
          <button
            type="button"
            className="gaolda-icon-btn"
            aria-label={t.closeBtn}
            title={t.closeBtn}
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <ul className="gaolda-palette-list" aria-label={t.dialogLabel}>
          {filtered.length === 0 ? (
            <li className="gaolda-palette-empty">{t.noResults}</li>
          ) : (
            filtered.map((action, idx) => {
              const active = idx === selectedIndex;
              return (
                <li key={action.id} className="gaolda-palette-row">
                  <button
                    type="button"
                    aria-current={active ? "true" : undefined}
                    className={`gaolda-palette-item ${active ? "gaolda-palette-item--active" : ""}`}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => execute(action)}
                  >
                    <span className="gaolda-palette-item-main">
                      <span className="gaolda-palette-item-category">{action.category}</span>
                      <span className="gaolda-palette-item-label">{action.label}</span>
                      {action.subtitle && (
                        <span className="gaolda-palette-item-subtitle">{action.subtitle}</span>
                      )}
                    </span>
                    {action.shortcut && <kbd className="gaolda-kbd">{action.shortcut}</kbd>}
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </dialog>
  );
}
