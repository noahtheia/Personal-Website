"use client";

// Legend keys that double as series switches, shared by the analytics charts.
// Click a key to hide or show its series; double-click to show only that one.

import { useCallback, useEffect, useRef, useState } from "react";

export type SwatchShape = "box" | "line" | "dashed" | "dotted" | "triangle";

export function Swatch({ color, shape = "box", off = false }: { color: string; shape?: SwatchShape; off?: boolean }) {
  if (shape === "line" || shape === "dashed" || shape === "dotted") {
    return (
      <span
        aria-hidden
        className="inline-block w-3.5 shrink-0"
        style={{
          borderTopWidth: 2,
          borderTopStyle: shape === "line" ? "solid" : shape,
          borderTopColor: color,
          opacity: off ? 0.35 : 1,
        }}
      />
    );
  }
  if (shape === "triangle") {
    return (
      <span
        aria-hidden
        className="inline-block h-0 w-0 shrink-0 border-x-4 border-b-[6px] border-x-transparent"
        style={{ borderBottomColor: color, opacity: off ? 0.35 : 1 }}
      />
    );
  }
  return (
    <span
      aria-hidden
      className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm"
      style={off ? { boxShadow: `inset 0 0 0 1.5px ${color}`, opacity: 0.6 } : { background: color }}
    />
  );
}

export function LegendChip({
  on,
  onToggle,
  onOnly,
  color,
  shape,
  label,
  detail,
  children,
  plain = false,
}: {
  on: boolean;
  onToggle: () => void;
  onOnly?: () => void;
  color: string;
  shape?: SwatchShape;
  label: string;
  detail?: string;
  children?: React.ReactNode;
  /** No title tooltip (phones cannot show one; the Signals pages avoid them). The button keeps an aria-label. */
  plain?: boolean;
}) {
  return (
    <span
      className={`inline-flex items-stretch overflow-hidden rounded-sm border text-[11px] transition-colors ${
        on ? "border-rule bg-surface" : "border-dashed border-rule-strong bg-transparent"
      }`}
    >
      <button
        type="button"
        aria-pressed={on}
        title={plain ? undefined : `${on ? "Hide" : "Show"} ${label}${onOnly ? " · double-click to show only this" : ""}`}
        aria-label={plain ? `${on ? "Hide" : "Show"} ${label}` : undefined}
        onClick={onToggle}
        onDoubleClick={onOnly}
        className={`inline-flex items-center gap-1.5 px-2 py-1 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
          on ? "text-fg-soft hover:text-fg" : "text-muted hover:text-fg-soft"
        }`}
      >
        <Swatch color={color} shape={shape} off={!on} />
        <span>{label}</span>
        {detail ? <span className="tabular-nums text-muted">{detail}</span> : null}
      </button>
      {children}
    </span>
  );
}

/** Hidden-series state with toggle, show-only, and reset. */
export function useHiddenSet(initial: string[] = []) {
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(initial));
  const toggle = useCallback(
    (key: string) =>
      setHidden((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      }),
    [],
  );
  // Show `key` alone among `all`; keys outside `all` (an overlay such as a net
  // line or headline marker) keep whatever state they had.
  const only = useCallback(
    (key: string, all: string[]) =>
      setHidden((prev) => new Set([...[...prev].filter((k) => !all.includes(k)), ...all.filter((k) => k !== key)])),
    [],
  );
  const show = useCallback(
    (key: string) =>
      setHidden((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      }),
    [],
  );
  const reset = useCallback((keys: string[] = []) => setHidden(new Set(keys)), []);
  return { hidden, toggle, only, show, reset, isOn: (key: string) => !hidden.has(key) };
}

export function LegendHint({ plain = false }: { plain?: boolean }) {
  if (plain) return <span className="text-[10px] text-muted">Tap or click a key to show or hide its line</span>;
  return <span className="text-[10px] text-muted">Click a key to show or hide it · double-click to show only that one</span>;
}

/** Width of an element, tracked with ResizeObserver; null until mounted. */
export function useElementWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver((entries) => setWidth(Math.floor(entries[0].contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}
