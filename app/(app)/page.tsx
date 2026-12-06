import Link from "next/link";
import { Shell } from "@/components/Shell";
import { menuFor } from "@/lib/menu";
import { ctx } from "@/lib/session";

export default async function Home() {
  const c = await ctx();
  const items = menuFor(c.me);
  return (
    <Shell ctx={c} title={c.t("common.home")}>
      {c.me.role === "accountant" && <div className="notice info">{c.t("common.read_only")}</div>}
      <div className="tiles">
        {items.map((m) => (
          <Link key={m.href + m.key} href={m.href} className="tile">
            <span>{c.t(m.key)}</span>
            <small>→</small>
          </Link>
        ))}
      </div>
    </Shell>
  );
}
