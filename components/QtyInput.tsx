"use client";
import { useState } from "react";

/**
 * Bags: type a number (number keypad on phones) or tap − / +.
 * The field may be empty while typing, so "1" can become "15" or "50" without the line disappearing.
 * Controlled: pass value + onChange. In a plain form: pass name (and defaultValue) and it posts the number.
 */
export function QtyInput({ value, onChange, name, defaultValue = 0, min = 0, max = 5000, label = "Bags", small, quick }: {
  value?: number; onChange?: (n: number) => void; name?: string; defaultValue?: number;
  min?: number; max?: number; label?: string; small?: boolean; quick?: boolean;
}) {
  const [own, setOwn] = useState(defaultValue);
  const n = value ?? own;
  const [text, setText] = useState<string | null>(null); // what is typed while the field has focus
  const clamp = (x: number) => Math.max(min, Math.min(max, Math.floor(x) || 0));
  const set = (x: number) => { const v = clamp(x); if (value === undefined) setOwn(v); onChange?.(v); };

  return (
    <span className={`qty-wrap${small ? " small-qty" : ""}`}>
      <span className="qty">
        <button type="button" onClick={() => { setText(null); set(n - 1); }} aria-label={`${label}: one less`} disabled={n <= min}>−</button>
        <input
          type="text" inputMode="numeric" pattern="[0-9]*" enterKeyHint="done" autoComplete="off"
          aria-label={label} value={text ?? String(n)}
          onFocus={(e) => { setText(String(n)); e.currentTarget.select(); }}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, "").slice(0, 6);
            setText(digits);
            if (digits !== "") set(Number(digits));
          }}
          onBlur={() => { if (text === "" ) set(min); setText(null); }}
        />
        <button type="button" onClick={() => { setText(null); set(n + 1); }} aria-label={`${label}: one more`} disabled={n >= max}>+</button>
      </span>
      {quick && (
        <span className="qty-quick">
          {[10, 20, 50].map((q) => <button key={q} type="button" className="chip" onClick={() => { setText(null); set(n + q); }}>+{q}</button>)}
        </span>
      )}
      {name && <input type="hidden" name={name} value={n > 0 ? String(n) : ""} />}
    </span>
  );
}
