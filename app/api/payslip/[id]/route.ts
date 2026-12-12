import { fmtDate } from "@/lib/format";
import { formatMinor } from "@/lib/money";
import { pdfResponse, renderDoc } from "@/lib/pdf/doc";
import { getMe } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

// Payslip PDF. Read through RLS: the person, HR/owner of the branch, or the accountant with the payroll tick.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await getMe();
  if (!me) return new Response("Unauthorized", { status: 401 });
  const { id } = await params;
  const sb = await supabaseServer();
  const { data: p } = await sb.from("salary_payments").select("*, branches(name)").eq("id", id).maybeSingle();
  if (!p) return new Response("Not found", { status: 404 });
  const { data: n } = await sb.from("staff_names").select("staff_no, full_name").eq("id", p.staff_id).maybeSingle();
  const money = (v: number) => formatMinor(v, p.currency);
  const bytes = await renderDoc({
    brand: me.company, title: "Payslip", number: p.number ?? "", branch: (p.branches as { name: string } | null)?.name ?? "",
    meta: [["Name", n?.full_name ?? ""], ["Staff no", n?.staff_no ?? ""], ["Period", `${fmtDate(p.period_from)} - ${fmtDate(p.period_to)}`],
      ["Paid on", fmtDate(p.paid_on)], ["Paid by", p.method.replace("_", " ")]],
    columns: [{ label: "Item", width: 380 }, { label: `Amount (${p.currency})`, width: 135, align: "right" }],
    rows: [["Gross pay", money(p.gross_minor)], ["Deductions", `- ${money(p.deductions_minor)}`], ...(p.note ? [[`Note: ${p.note}`, ""]] : [])],
    totals: [["Net pay", money(p.net_minor)]],
    footer: "Keep this payslip. Questions about your pay: ask HR at your branch.",
  });
  return pdfResponse(bytes, p.number ?? "payslip", new URL(req.url).searchParams.has("download"));
}
