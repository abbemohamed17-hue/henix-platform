import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { inDept, type Dept } from "./departments";

export const TZ = "Africa/Nairobi";
const HOUR = 3_600_000;

/** yyyy-mm-dd of a moment in Nairobi time. */
export const localDay = (d: Date | string = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(d));

export type Light = "green" | "amber" | "red";
export type Area = { name: string; light: Light; machines: number; down: number; lockouts: number; note: string; stopPct: number };
export type Message = { id: string; title: string; body: string | null; level: string; valid_from: string; valid_to: string };
export type Lockout = { id: string; area: string; reason: string; risk: string; started_at: string; expected_end_at: string | null;
  machine_id: string | null; staff: { staff_no: string; full_name: string } | null };

/** Light of one area: red when a machine is stopped, amber when locked or work is open, else green. */
export function areaLight(down: number, attention: number, lockouts: number): Light {
  if (down > 0) return "red";
  if (attention > 0 || lockouts > 0) return "amber";
  return "green";
}

/** Minutes of [start, end) that fall inside [from, to). */
export function overlapMs(start: string, end: string | null, from: number, to: number) {
  const s = Math.max(new Date(start).getTime(), from);
  const e = Math.min(end ? new Date(end).getTime() : to, to);
  return Math.max(0, e - s);
}

/** Messages valid today and active lockouts of a branch (used on the home page and the board). */
export async function boardNotices(sb: SupabaseClient, branch: string) {
  const today = localDay();
  const [{ data: msgs }, { data: locks }] = await Promise.all([
    sb.from("site_messages").select("id, title, body, level, valid_from, valid_to").eq("branch_id", branch)
      .lte("valid_from", today).gte("valid_to", today).order("level", { ascending: false }).order("created_at", { ascending: false }),
    sb.from("lockouts").select("id, area, reason, risk, started_at, expected_end_at, machine_id, staff:staff!lockouts_staff_id_fkey(staff_no, full_name)")
      .eq("branch_id", branch).is("ended_at", null).order("started_at"),
  ]);
  const rank = { urgent: 0, warning: 1, info: 2 } as Record<string, number>;
  return {
    messages: ((msgs ?? []) as Message[]).sort((a, z) => (rank[a.level] ?? 3) - (rank[z.level] ?? 3)),
    lockouts: (locks ?? []) as unknown as Lockout[],
  };
}

/** Everything the morning meeting board shows, read from existing tables. */
export async function loadBoard(sb: SupabaseClient, branch: string) {
  const now = Date.now();
  const today = localDay();
  const monthStart = today.slice(0, 8) + "01";
  const dayStart = new Date(`${today}T00:00:00+03:00`).getTime();
  const weekAgo = localDay(new Date(now - 6 * 24 * HOUR));
  const monthAgo = new Date(now - 30 * 24 * HOUR).toISOString();
  // Monday to Sunday of this week, Nairobi time
  const dow = (new Date(`${today}T12:00:00+03:00`).getUTCDay() + 6) % 7;
  const week = Array.from({ length: 7 }, (_, i) => localDay(new Date(new Date(`${today}T12:00:00+03:00`).getTime() + (i - dow) * 24 * HOUR)));

  const [{ data: safety }, { data: batches }, { data: mach }, { data: downs }, { data: waste }, { data: planned }, { data: trucks }, notices] =
    await Promise.all([
      sb.from("log_entries").select("body, written_at").eq("branch_id", branch).eq("category", "safety")
        .gte("written_at", new Date(`${monthStart}T00:00:00+03:00`).toISOString()).order("written_at"),
      sb.from("batches").select("produced_on, bags_out, products(name)").eq("branch_id", branch).eq("status", "posted").gte("produced_on", weekAgo),
      sb.from("machine_status").select("id, code, name, area, status").eq("branch_id", branch).eq("is_active", true),
      sb.from("downtime").select("machine_id, started_at, ended_at").eq("branch_id", branch)
        .or(`ended_at.is.null,ended_at.gte.${new Date(dayStart).toISOString()}`),
      sb.from("waste_records").select("cause, qty_bags, qty_kg, loss_minor, currency").eq("branch_id", branch).gte("recorded_at", monthAgo),
      sb.from("batches").select("id, number, produced_on, bags_out, products(name)").eq("branch_id", branch).eq("status", "draft")
        .gte("produced_on", week[0]).lte("produced_on", week[6]).order("produced_on"),
      sb.from("shipments").select("id, number, date_loaded, truck_plate").eq("branch_id", branch)
        .gte("date_loaded", week[0]).lte("date_loaded", week[6]).order("date_loaded"),
      boardNotices(sb, branch),
    ]);

  // safety calendar: one tile per day of this month
  const daysInMonth = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0).getDate();
  const incidents = new Map<string, string[]>();
  for (const s of safety ?? []) {
    const d = localDay(s.written_at);
    incidents.set(d, [...(incidents.get(d) ?? []), s.body]);
  }
  const calendar = Array.from({ length: daysInMonth }, (_, i) => {
    const date = `${monthStart.slice(0, 8)}${String(i + 1).padStart(2, "0")}`;
    const notes = incidents.get(date) ?? [];
    return { day: i + 1, date, state: date > today ? "future" : notes.length ? "red" : "green", notes };
  });
  const lastRed = [...calendar].reverse().find((c) => c.state === "red");
  const safeDays = lastRed ? calendar.filter((c) => c.date > lastRed.date && c.date <= today).length : Number(today.slice(8, 10));

  // production per product: today and last 7 days
  const prod = new Map<string, { today: number; week: number }>();
  for (const b of batches ?? []) {
    const name = (b.products as unknown as { name: string } | null)?.name ?? "—";
    const p = prod.get(name) ?? { today: 0, week: 0 };
    p.week += b.bags_out;
    if (b.produced_on === today) p.today += b.bags_out;
    prod.set(name, p);
  }
  const production = [...prod.entries()].map(([name, v]) => ({ name, ...v })).sort((a, z) => z.week - a.week);
  const byDay = week.map((d) => ({ date: d, bags: (batches ?? []).filter((b) => b.produced_on === d).reduce((a, b) => a + b.bags_out, 0) }));

  // areas: machines grouped by area, stopped time today, lockouts
  const elapsed = Math.max(now - dayStart, 1);
  const areas = new Map<string, { m: number; down: number; att: number; ms: number; locks: number }>();
  const areaOf = new Map<string, string>();
  for (const m of mach ?? []) {
    const name = m.area?.trim() || "Other";
    areaOf.set(m.id, name);
    const a = areas.get(name) ?? { m: 0, down: 0, att: 0, ms: 0, locks: 0 };
    a.m++;
    if (m.status === "down") a.down++;
    if (m.status === "attention") a.att++;
    areas.set(name, a);
  }
  for (const d of downs ?? []) {
    const a = areas.get(areaOf.get(d.machine_id) ?? "");
    if (a) a.ms += overlapMs(d.started_at, d.ended_at, dayStart, now);
  }
  for (const l of notices.lockouts) {
    const name = (l.machine_id && areaOf.get(l.machine_id)) || l.area;
    const a = areas.get(name) ?? { m: 0, down: 0, att: 0, ms: 0, locks: 0 };
    a.locks++;
    areas.set(name, a);
  }
  const areaList: Area[] = [...areas.entries()].map(([name, a]) => ({
    name, machines: a.m, down: a.down, lockouts: a.locks,
    light: areaLight(a.down, a.att, a.locks),
    stopPct: a.m ? Math.round((a.ms / (elapsed * a.m)) * 1000) / 10 : 0,
    note: a.down ? `${a.down} stopped` : a.locks ? `${a.locks} locked` : a.att ? `${a.att} with open work` : "running",
  })).sort((x, y) => x.name.localeCompare(y.name));

  // waste top 3 by cause, last 30 days
  const w = new Map<string, { bags: number; kg: number; loss: number; currency: string }>();
  for (const r of waste ?? []) {
    const x = w.get(r.cause) ?? { bags: 0, kg: 0, loss: 0, currency: r.currency };
    x.bags += r.qty_bags ?? 0; x.kg += r.qty_kg ?? 0; x.loss += Number(r.loss_minor);
    w.set(r.cause, x);
  }
  const wasteTop = [...w.entries()].map(([cause, v]) => ({ cause, ...v })).sort((a, z) => z.loss - a.loss || z.bags - a.bags).slice(0, 3);

  // the week: planned (draft) batches and trucks loaded, per day
  const plan = week.map((d) => ({
    date: d,
    batches: (planned ?? []).filter((b) => b.produced_on === d)
      .map((b) => ({ id: b.id, label: `${(b.products as unknown as { name: string } | null)?.name ?? "Batch"} · ${b.bags_out} bags` })),
    trucks: (trucks ?? []).filter((t) => t.date_loaded === d).map((t) => ({ id: t.id, label: `Truck ${t.truck_plate}` })),
  }));

  return {
    today, calendar, safeDays, production, byDay, areas: areaList, wasteTop, plan, ...notices,
    producedToday: production.reduce((a, p) => a + p.today, 0),
    producedWeek: production.reduce((a, p) => a + p.week, 0),
  };
}

export type DeptState = { key: string; light: Light; line: string; routinesLeft: number; routinesDone: number; problems: number;
  machines: { id: string; code: string; name: string; area: string | null; status: string }[]; lockouts: Lockout[] };

/** One status per department for the factory dashboard: machines, lockouts and today's routines. */
export async function deptStates(sb: SupabaseClient, branch: string, depts: Dept[]) {
  const today = localDay();
  const [{ data: mach }, { data: tasks }, { data: checks }, { data: safety }, notices] = await Promise.all([
    sb.from("machine_status").select("id, code, name, area, status").eq("branch_id", branch).eq("is_active", true).order("code"),
    sb.from("routine_tasks").select("id, department").eq("branch_id", branch).eq("is_active", true),
    sb.from("routine_checks").select("task_id, problem").eq("branch_id", branch).eq("day", today),
    sb.from("log_entries").select("id").eq("branch_id", branch).eq("category", "safety")
      .gte("written_at", new Date(`${today}T00:00:00+03:00`).toISOString()),
    boardNotices(sb, branch),
  ]);
  const done = new Map((checks ?? []).map((c) => [c.task_id, c.problem]));
  const out: Record<string, DeptState> = {};
  for (const d of depts) {
    const machines = (mach ?? []).filter((m) => inDept(d, m.area));
    const lockouts = notices.lockouts.filter((l) => d.key === "machines" || d.key === "safety" || (d.areas !== "*" && inDept(d, l.area)));
    const mine = (tasks ?? []).filter((t) => t.department === d.key);
    const routinesDone = mine.filter((t) => done.has(t.id)).length;
    const problems = mine.filter((t) => done.get(t.id)).length + (d.key === "safety" ? (safety ?? []).length : 0);
    const down = machines.filter((m) => m.status === "down").length;
    const att = machines.filter((m) => m.status === "attention").length;
    const left = mine.length - routinesDone;
    const light: Light = down || problems ? "red" : att || lockouts.length || left ? "amber" : "green";
    const line = down ? `${down} machine${down > 1 ? "s" : ""} stopped`
      : problems ? `${problems} problem${problems > 1 ? "s" : ""} today`
      : lockouts.length ? `${lockouts.length} area${lockouts.length > 1 ? "s" : ""} locked`
      : left ? `${left} check${left > 1 ? "s" : ""} left today`
      : att ? `${att} machine${att > 1 ? "s" : ""} with open work` : "All in order";
    out[d.key] = { key: d.key, light, line, routinesLeft: left, routinesDone, problems, machines, lockouts };
  }
  return { states: out, notices, machines: mach ?? [] };
}
