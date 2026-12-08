"use client";
import { useFormStatus } from "react-dom";
import { setBranch } from "@/app/actions/common";

type B = { id: string; title: string; short: string; kind: string };

function Btn({ b, on }: { b: B; on: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={`bs-btn ${on ? "on" : ""} ${b.kind}`} disabled={on || pending} aria-pressed={on} title={b.title}>
      {pending ? <span className="bs-spin" aria-hidden /> : <i className="bs-dot" aria-hidden />}
      {b.short}
    </button>
  );
}

/** One tap switches branch: each branch is its own button, the active one is filled. */
export function BranchSwitch({ branches, current, className = "" }: { branches: B[]; current: string; className?: string }) {
  return (
    <div className={`bswitch ${className}`} role="group" aria-label="Branch">
      {branches.map((b) => (
        <form key={b.id} action={setBranch}>
          <input type="hidden" name="branch" value={b.id} />
          <Btn b={b} on={b.id === current} />
        </form>
      ))}
    </div>
  );
}
