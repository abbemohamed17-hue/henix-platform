import Link from "next/link";
import type { Cell } from "@/lib/demo-mill";

export function MillBanner() {
  return (
    <div className="notice info">
      <b>Demo of the Nairobi mill.</b> Sample data that shows how the mill would work in this system (planned phase 5). Nothing on these screens is saved.
    </div>
  );
}

export function CellView({ c }: { c: Cell }) {
  if (typeof c !== "object") return <>{typeof c === "number" ? c.toLocaleString("en-US") : c}</>;
  if (c.href) return <Link href={c.href}>{c.text}</Link>;
  if (c.badge !== undefined) return <span className={`badge ${c.badge}`}>{c.text}</span>;
  return <>{c.text}</>;
}
