"use client";

// The model's controls, as the artifact sets them out: the entry valuation (slider and presets), the
// outcome data, the purchase price (input and presets), what RVII does with exit proceeds and the
// year-15 sale price. Toggles are buttons with aria-pressed.

import { useRef, useState, type ReactNode } from "react";
import { ENTRY_MAX, ENTRY_MIN, ENTRY_PRESETS, PAY_OPTIONS, PROF, PROFILE_KEYS, type Pay, type PricePreset, type ProfileKey, type SalePreset } from "@/lib/rvii-returns/data";
import { cents, validPx } from "@/lib/rvii-returns/view";

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`min-h-[40px] rounded-sm border px-3 text-left text-[12px] leading-tight transition-colors sm:min-h-[32px] ${FOCUS} ${
        on ? "border-fg bg-fg font-medium text-bg" : "border-rule bg-surface text-fg-soft hover:border-rule-strong hover:text-fg"
      }`}
    >
      {children}
    </button>
  );
}

/** A row of toggles under a small label (the artifact's .olab). */
export function Group({ label, aria, children, className = "" }: { label?: string; aria: string; children: ReactNode; className?: string }) {
  return (
    <div role="group" aria-label={aria} className={`flex flex-wrap items-center gap-1.5 ${className}`}>
      {label ? <span className="mr-1.5 w-full text-[11px] font-semibold uppercase tracking-wider text-muted sm:w-auto">{label}</span> : null}
      {children}
    </div>
  );
}

const Note = ({ children }: { children: ReactNode }) => <p className="mt-1.5 max-w-3xl text-[12px] leading-relaxed text-muted">{children}</p>;

export function EntryControl({ entry, onEntry, dragNote }: { entry: number; onEntry: (e: number) => void; dragNote: string }) {
  return (
    <div>
      <label htmlFor="rvii-entry" className="block text-[13px] font-semibold leading-snug text-fg">
        {"The one assumption: the post-money valuation RVII pays in today's Demo Day rounds"}
      </label>
      <div className="mt-1 flex items-center gap-3">
        <input
          id="rvii-entry"
          type="range"
          min={ENTRY_MIN}
          max={ENTRY_MAX}
          step={1}
          value={entry}
          aria-valuetext={`$${entry}M`}
          onChange={(e) => onEntry(Number(e.target.value))}
          className={`h-10 w-full min-w-0 cursor-pointer accent-fg ${FOCUS}`}
        />
        <output htmlFor="rvii-entry" className="w-16 shrink-0 text-right text-xl font-semibold tabular-nums text-fg">
          {"$" + entry + "M"}
        </output>
      </div>
      <Group aria="Entry valuation presets">
        {ENTRY_PRESETS.map((p) => (
          <Chip key={p.e} on={p.e === entry} onClick={() => onEntry(p.e)}>
            {p.label}
          </Chip>
        ))}
      </Group>
      <Note>{dragNote}</Note>
    </div>
  );
}

export function OutcomeControl({ pk, onPk }: { pk: ProfileKey; onPk: (pk: ProfileKey) => void }) {
  return (
    <Group label="Outcome data" aria="Outcome data">
      {PROFILE_KEYS.map((k) => (
        <Chip key={k} on={k === pk} onClick={() => onPk(k)}>
          {PROF[k].name}
        </Chip>
      ))}
    </Group>
  );
}

/**
 * The purchase price. Typing is kept here, so a keystroke re-renders only the input; the price is set
 * 250 ms after the last keystroke, or at once on Enter or leaving the field. A price outside $1–100
 * is ignored, and leaving the field puts the current price back.
 */
function PriceInput({ px, onPx }: { px: number; onPx: (px: number) => void }) {
  const [text, setText] = useState(px.toFixed(2));
  const [focused, setFocused] = useState(false);
  const [shown, setShown] = useState(px);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // A price set elsewhere (a preset) replaces the text, unless the reader is typing.
  if (shown !== px) {
    setShown(px);
    if (!focused) setText(px.toFixed(2));
  }
  const parse = (raw: string) => (raw.trim() === "" ? NaN : Number(raw));
  const commitNow = (raw: string) => {
    clearTimeout(timer.current);
    const v = parse(raw);
    if (validPx(v)) {
      onPx(cents(v));
      setText(cents(v).toFixed(2));
    } else setText(px.toFixed(2));
  };
  return (
    <label className="inline-flex min-h-[40px] items-center gap-1 rounded-sm border border-rule-strong bg-surface px-2.5 focus-within:border-fg focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent sm:min-h-[32px]">
      <span aria-hidden className="text-[13px] text-muted">
        $
      </span>
      <input
        type="number"
        min={1}
        max={100}
        step={0.01}
        inputMode="decimal"
        aria-label="Your purchase price per share, dollars"
        value={text}
        onFocus={() => setFocused(true)}
        onChange={(e) => {
          const raw = e.target.value;
          setText(raw);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => {
            const v = parse(raw);
            if (validPx(v)) onPx(cents(v));
          }, 250);
        }}
        onBlur={(e) => {
          setFocused(false);
          commitNow(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") commitNow(e.currentTarget.value);
        }}
        className="w-[4.75rem] bg-transparent py-1 text-[14px] font-semibold tabular-nums text-fg outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
    </label>
  );
}

export function PriceControl({ px, onPx, presets, pxNote }: { px: number; onPx: (px: number) => void; presets: PricePreset[]; pxNote: string }) {
  return (
    <div>
      <Group label="Your purchase price" aria="Your purchase price">
        <PriceInput px={px} onPx={onPx} />
        {presets.map((p) => (
          <Chip key={p.label} on={Math.abs(p.px - px) < 0.001} onClick={() => onPx(p.px)}>
            {p.label}
          </Chip>
        ))}
      </Group>
      <Note>{pxNote}</Note>
    </div>
  );
}

export function PayControl({
  pay,
  xd,
  onPay,
  onXd,
  sales,
  payNote,
}: {
  pay: Pay;
  xd: number;
  onPay: (pay: Pay) => void;
  onXd: (xd: number) => void;
  sales: SalePreset[];
  payNote: string;
}) {
  return (
    <div>
      <Group label="Exit proceeds" aria="What RVII does with exit proceeds">
        {PAY_OPTIONS.map((o) => (
          <Chip key={o.pay} on={o.pay === pay} onClick={() => onPay(o.pay)}>
            {o.label}
          </Chip>
        ))}
      </Group>
      <Group label="You sell in year 15 at" aria="Year-15 sale price" className="mt-2">
        {sales.map((s) => (
          <Chip key={s.label} on={s.xd === xd} onClick={() => onXd(s.xd)}>
            {s.label}
          </Chip>
        ))}
      </Group>
      <Note>{payNote}</Note>
    </div>
  );
}
