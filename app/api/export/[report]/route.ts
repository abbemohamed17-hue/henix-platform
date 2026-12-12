import { isoDateOr, todayLocal } from "@/lib/format";
import ExcelJS from "exceljs";
import { getReport, REPORTS, type ReportId } from "@/lib/reports";
import { getMe, getT } from "@/lib/session";

// Excel export of one report. Same data and same access rules as the screen.
export async function GET(req: Request, { params }: { params: Promise<{ report: string }> }) {
  const me = await getMe();
  if (!me) return new Response("Unauthorized", { status: 401 });
  if (!(me.role === "owner" || (me.role === "accountant" && me.permissions.includes("reports")))) return new Response("Forbidden", { status: 403 });
  const { report } = await params;
  if (!(REPORTS as readonly string[]).includes(report)) return new Response("Not found", { status: 404 });
  const u = new URL(req.url);
  const today = todayLocal();
  const from = isoDateOr(u.searchParams.get("from"), today.slice(0, 8) + "01");
  const to = isoDateOr(u.searchParams.get("to"), today);
  const t = await getT();
  const rep = await getReport(report as ReportId, me.branch.id, me.branch.currency, from, to, t);

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(t(rep.title).slice(0, 31));
  // balances and stock value are the position right now: they ignore the date range, so say so
  const asOf = report === "balances" || report === "stock_value";
  ws.addRow([`${me.company.short_name} ${me.branch.name}`, t(rep.title), asOf ? `as of ${today}` : `${from} – ${to}`]);
  ws.addRow([]);
  ws.addRow(rep.cols.map((c) => t(c.label) + (c.money ? ` (${rep.currency})` : "")));
  ws.getRow(3).font = { bold: true };
  for (const r of rep.rows) {
    // money exported as a decimal number for the accountant's spreadsheet (from integer cents)
    ws.addRow(rep.cols.map((c) => (c.money ? Math.round(Number(r[c.key])) / 100 : c.num ? Number(r[c.key]) : r[c.key])));
  }
  rep.cols.forEach((c, i) => {
    ws.getColumn(i + 1).width = 18;
    if (c.money) ws.getColumn(i + 1).numFmt = "0.00";
  });
  const buf = await wb.xlsx.writeBuffer();
  return new Response(new Uint8Array(buf as ArrayBuffer), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="henix-${me.branch.code}-${report}-${asOf ? `as-of-${today}` : `${from}-${to}`}.xlsx"`,
    },
  });
}
