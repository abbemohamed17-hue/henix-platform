import Link from "next/link";
import { TZ, todayLocal } from "@/lib/format";
import { dayBefore } from "@/lib/morning";
import type { Ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

const hour = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hour12: false });

/** Owner only: from 07:00 a notice that yesterday's report is ready, until the owner opens it. */
export async function MorningNotice({ c }: { c: Ctx }) {
  if (c.me.role !== "owner") return null;
  if (Number(hour.format(new Date())) < 7) return null;
  const day = dayBefore(todayLocal());
  const sb = await supabaseServer();
  const { count } = await sb.from("morning_report_reads").select("day", { count: "exact", head: true })
    .eq("profile_id", c.me.id).eq("branch_id", c.me.branch.id).eq("day", day);
  if (count) return null;
  return (
    <div className="notice warn no-print">
      ☀ Yesterday&apos;s morning report is ready: sales, money in, who owes most, low stock and late orders.{" "}
      <Link href="/morning" prefetch={false}><b>Open it →</b></Link>
    </div>
  );
}
