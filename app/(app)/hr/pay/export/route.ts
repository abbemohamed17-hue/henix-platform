import ExcelJS from "exceljs";
import { getMe } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

// Pay records of one month as Excel, for the accountant. Same RLS as the screen.
export async function GET(req: Request) {
  const me = await getMe();
  if (!me) return new Response("Unauthorized", { status: 401 });
  const ok = me.role === "owner" || me.role === "hr" || (me.role === "accountant" && me.permissions.includes("payroll"));
  if (!ok) return new Response("Forbidden", { status: 403 });
  const m = new URL(req.url).searchParams.get("month") ?? "";
  const month = /^\d{4}-\d{2}$/.test(m) ? m : new Date().toISOString().slice(0, 7);
  const [y, mo] = month.split("-").map(Number);
  const to = `${month}-${String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, "0")}`;
  const sb = await supabaseServer();
  const [{ data: pay }, { data: names }] = await Promise.all([
    sb.from("salary_payments").select("*").eq("branch_id", me.branch.id).gte("paid_on", `${month}-01`).lte("paid_on", to).order("paid_on"),
    sb.from("staff_names").select("id, staff_no, full_name").eq("branch_id", me.branch.id),
  ]);
  const name = new Map((names ?? []).map((n) => [n.id, n]));
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(`Pay ${month}`);
  ws.addRow([`${me.company.short_name} ${me.branch.name}`, "Pay records", month, me.branch.currency]);
  ws.addRow([]);
  ws.addRow(["Payslip", "Staff no", "Name", "Period from", "Period to", "Paid on", "Method", "Gross", "Deductions", "Net", "Note"]);
  ws.getRow(3).font = { bold: true };
  for (const p of pay ?? []) {
    const n = name.get(p.staff_id);
    ws.addRow([p.number, n?.staff_no ?? "", n?.full_name ?? "", p.period_from, p.period_to, p.paid_on, p.method,
      Number(p.gross_minor) / 100, Number(p.deductions_minor) / 100, Number(p.net_minor) / 100, p.note ?? ""]);
  }
  const last = ws.rowCount;
  if (last > 3) {
    const r = ws.addRow(["Total", "", "", "", "", "", "", { formula: `SUM(H4:H${last})` }, { formula: `SUM(I4:I${last})` }, { formula: `SUM(J4:J${last})` }]);
    r.font = { bold: true };
  }
  [12, 10, 24, 12, 12, 12, 14, 12, 12, 12, 30].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  [8, 9, 10].forEach((i) => (ws.getColumn(i).numFmt = "#,##0.00"));
  const buf = await wb.xlsx.writeBuffer();
  return new Response(new Uint8Array(buf as ArrayBuffer), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="henix-${me.branch.code}-pay-${month}.xlsx"`,
    },
  });
}
