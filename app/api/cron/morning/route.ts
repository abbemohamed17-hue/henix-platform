import { NextResponse, type NextRequest } from "next/server";
import { todayLocal } from "@/lib/format";
import { buildMorning, cronAllowed, dayBefore, emailConfig, morningHtml, morningText } from "@/lib/morning";
import { loadMorning } from "@/lib/morning-data";
import { supabaseAdmin } from "@/lib/supabase/admin";

// The owner's morning report by email, 07:00 East Africa Time (vercel.json: "0 4 * * *" UTC).
// Vercel Cron calls this with "Authorization: Bearer <CRON_SECRET>"; without that secret nobody gets in.
// Email goes out only when RESEND_API_KEY and MORNING_REPORT_TO are set (MORNING_REPORT_FROM optional);
// otherwise the job does nothing and answers "email off". Only the branches of one company are in it.
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!cronAllowed(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "not allowed" }, { status: 401 });
  }
  const mail = emailConfig(process.env);
  if (!mail) return NextResponse.json({ ok: true, email: "off" });

  const day = dayBefore(todayLocal());
  const sb = supabaseAdmin();
  // one company's branches only: the report goes to that company's owner (MORNING_REPORT_COMPANY, default henix)
  const slug = (process.env.MORNING_REPORT_COMPANY || "henix").trim().toLowerCase();
  const { data: all, error } = await sb.from("branches").select("id, companies(slug, short_name)").eq("is_active", true).order("code");
  type Row = { id: string; companies?: { slug: string; short_name: string } | null };
  const branches = ((all ?? []) as unknown as Row[]).filter((b) => (b.companies?.slug ?? slug) === slug);
  if (error) return NextResponse.json({ error: "could not read branches" }, { status: 500 });
  // service key: morning_report_service reads one branch at a time, every section
  const report = buildMorning(day, await loadMorning(sb, "morning_report_service", branches.map((b) => String(b.id)), day));
  const app = process.env.NEXT_PUBLIC_APP_URL;
  const link = app ? `${app}/morning?d=${day}` : undefined;

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${mail.key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: mail.from, to: mail.to, subject: `${branches[0]?.companies?.short_name ?? "Henix"} morning report · ${report.dayLabel}`,
      text: morningText(report, link).replace(/\*/g, ""), html: morningHtml(report, link),
    }),
  });
  if (!res.ok) return NextResponse.json({ error: "email not sent", status: res.status }, { status: 502 });
  return NextResponse.json({ ok: true, email: "sent", day, branches: report.branches.length });
}
