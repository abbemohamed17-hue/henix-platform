"use server";
import { todayLocal } from "@/lib/format";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { fileHash, parseLoadingSheet, validateRows, blockingRows, type ImportRow } from "@/lib/import/loading-sheet";
import { ctx } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";

function headerErrorText(code: string): string {
  if (code === "too_many_rows") return "at most 500 rows";
  if (code === "not_xlsx") return "a real .xlsx Excel file (this one cannot be opened)";
  if (code === "no_sheet" || code === "empty" || code === "file") return "a readable Excel file";
  return code.replace("missing_column:", "the column ");
}

async function products() {
  const sb = await supabaseServer();
  const { data } = await sb.from("products").select("id, name, import_name, bag_size_kg").eq("is_active", true);
  return data ?? [];
}

export async function uploadSheet(f: FormData) {
  const { me, t } = await ctx({ roles: ["owner", "storekeeper"] });
  const file = f.get("file");
  if (!(file instanceof File) || file.size === 0) back("/import", "err", t("import.bad_file", { what: "file" }));
  if (file.size > 5 * 1024 * 1024) back("/import", "err", t("import.bad_file", { what: "< 5 MB" }));
  if (!/\.xlsx$/i.test(file.name)) back("/import", "err", t("import.bad_file", { what: ".xlsx" }));
  const buf = Buffer.from(await file.arrayBuffer());
  const parsed = await parseLoadingSheet(buf, await products(), me.branch.currency);
  if (parsed.headerError) back("/import", "err", t("import.bad_file", { what: headerErrorText(parsed.headerError) }));

  const hash = fileHash(buf);
  const sb = await supabaseServer();
  const { data: dup } = await sb.rpc("import_duplicate_of", { p_branch: me.branch.id, p_hash: hash });

  // keep the original file (private bucket, server-side only)
  const path = `${me.branch.code}/${todayLocal()}/${hash.slice(0, 16)}-${file.name.replace(/[^\w.-]/g, "_")}`;
  let storagePath: string | null = path;
  const up = await supabaseAdmin().storage.from("imports").upload(path, buf, {
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", upsert: true,
  });
  if (up.error) storagePath = null; // the import still works without the archived copy

  const { data, error } = await sb.from("import_batches").insert({
    branch_id: me.branch.id, file_name: file.name, file_hash: hash, storage_path: storagePath,
    row_count: parsed.rows.length, error_count: blockingRows(parsed.rows).length, rows: parsed.rows,
  }).select("id").single();
  if (error) back("/import", "err", dbError(t, error.message));
  redirect(`/import/${data.id}${dup ? "?dup=1" : ""}`);
}

async function updateRows(id: string, change: (rows: ImportRow[]) => ImportRow[]) {
  const { t, me } = await ctx({ roles: ["owner", "storekeeper"] });
  const sb = await supabaseServer();
  const { data: b } = await sb.from("import_batches").select("rows, status").eq("id", id).single();
  if (!b || b.status !== "parsed") back(`/import/${id}`, "err", t("err.not_allowed"));
  const rows = validateRows(change(b.rows as ImportRow[]), await products(), me.branch.currency);
  const { error } = await sb.from("import_batches").update({ rows, error_count: blockingRows(rows).length }).eq("id", id);
  if (error) back(`/import/${id}`, "err", dbError(t, error.message));
  revalidatePath(`/import/${id}`);
  redirect(`/import/${id}`);
}

export async function fixRow(f: FormData) {
  const line = Number(f.get("line"));
  const product = String(f.get("product_id") ?? "");
  const bags = String(f.get("bags") ?? "").trim();
  await updateRows(String(f.get("id")), (rows) => rows.map((r) =>
    r.line === line ? { ...r, product_id: product || r.product_id, bags_raw: bags !== "" ? bags : r.bags_raw } : r));
}

export async function toggleSkip(f: FormData) {
  const line = Number(f.get("line"));
  const skip = String(f.get("skip")) === "1"; // explicit target state, so a double tap cannot flip it back
  await updateRows(String(f.get("id")), (rows) => rows.map((r) => (r.line === line ? { ...r, skip } : r)));
}

export async function createReceipt(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "storekeeper"] });
  const id = String(f.get("id"));
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("create_receipt_from_import", { p_batch: id });
  if (error) back(`/import/${id}`, "err", dbError(t, error.message));
  redirect(`/receipts/${data}`);
}

export async function discardImport(f: FormData) {
  await ctx({ roles: ["owner", "storekeeper"] });
  const sb = await supabaseServer();
  await sb.from("import_batches").update({ status: "discarded" }).eq("id", String(f.get("id"))).eq("status", "parsed");
  redirect("/import");
}
