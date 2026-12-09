"use server";
import { revalidatePath } from "next/cache";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

const s = (f: FormData, k: string) => {
  const v = String(f.get(k) ?? "").trim();
  return v === "" ? null : v;
};

export async function saveStaff(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "hr"] });
  const sb = await supabaseServer();
  const id = s(f, "id");
  const row = {
    full_name: s(f, "full_name"), title: s(f, "title"), address: s(f, "address"), phone: s(f, "phone"),
    email: s(f, "email"), branch_id: s(f, "branch_id"), started_on: s(f, "started_on"), department: s(f, "department"),
    is_active: id ? f.get("is_active") === "on" : true,
    ...(s(f, "staff_no") ? { staff_no: s(f, "staff_no")!.toUpperCase() } : {}),
  };
  const { data, error } = id
    ? await sb.from("staff").update(row).eq("id", id).select("id").single()
    : await sb.from("staff").insert({ staff_no: "", ...row }).select("id").single();
  if (error) {
    const msg = error.code === "23505" && /staff_no/.test(error.message) ? "This staff number is already used." : dbError(t, error.message);
    back(id ? `/staff/${id}` : "/staff", "err", msg);
  }
  revalidatePath("/staff");
  back(`/staff/${data.id}`, "ok", t("common.saved"));
}

export async function sendInvite(f: FormData) {
  const { t } = await ctx({ roles: ["owner"] });
  const sb = await supabaseServer();
  const staffId = String(f.get("staff_id"));
  const { data: token, error } = await sb.rpc("create_invite", { p_role: f.get("role"), p_branch: null, p_staff: staffId });
  if (error) back(`/staff/${staffId}`, "err", dbError(t, error.message));
  revalidatePath(`/staff/${staffId}`);
  back(`/staff/${staffId}?invite=${token}`, "ok", t("staff.invite_ready"));
}

export async function inviteAccountant(f: FormData) {
  const { t } = await ctx({ roles: ["owner"] });
  const sb = await supabaseServer();
  const perms = f.getAll("perm").map(String);
  const { data: token, error } = await sb.rpc("create_invite", {
    p_role: "accountant", p_branch: s(f, "branch_id"), p_staff: null,
    p_full_name: s(f, "full_name"), p_email: s(f, "email")?.toLowerCase(), p_permissions: perms,
  });
  if (error) back("/users", "err", dbError(t, error.message));
  back(`/users?invite=${token}`, "ok", t("staff.invite_ready"));
}

export async function setActive(f: FormData) {
  const { t, me } = await ctx({ roles: ["owner"] });
  const to = String(f.get("back") ?? "/users");
  const active = f.get("active");
  const profileId = String(f.get("profile_id"));
  if (active !== "0" && active !== "1") back(to, "err", t("err.generic", { what: "the data was not accepted" }));
  if (profileId === me.id) back(to, "err", "You cannot switch off your own login.");
  const sb = await supabaseServer();
  const { error } = await sb.from("profiles").update({ is_active: active === "1" }).eq("id", profileId);
  if (error) back(to, "err", dbError(t, error.message));
  revalidatePath("/users");
  back(to, "ok", t("common.saved"));
}

export async function savePermissions(f: FormData) {
  const { t } = await ctx({ roles: ["owner"] });
  const sb = await supabaseServer();
  const { error } = await sb.rpc("set_permissions", { p_profile: String(f.get("profile_id")), p_permissions: f.getAll("perm").map(String) });
  if (error) back("/users", "err", dbError(t, error.message));
  back("/users", "ok", t("common.saved"));
}

/** Owner sets the WhatsApp number customers write to for one branch (used on order links and the web shop). */
export async function saveBranchWhatsapp(f: FormData) {
  const { t } = await ctx({ roles: ["owner"] });
  const raw = String(f.get("whatsapp") ?? "").trim();
  const digits = raw.replace(/[^\d+]/g, "");
  if (raw && !/^\+?\d{9,15}$/.test(digits)) back("/users", "err", "Type the number with country code, e.g. +254 712 345 678.");
  const num = digits ? (digits.startsWith("+") ? digits : `+${digits}`) : null;
  const sb = await supabaseServer();
  const { error } = await sb.from("branches").update({ whatsapp_number: num }).eq("id", String(f.get("branch_id")));
  if (error) back("/users", "err", dbError(t, error.message));
  revalidatePath("/users");
  back("/users", "ok", t("common.saved"));
}

/** Owner switches the HR module (leave, shifts, attendance, pay) on or off for one branch. The staff register stays. */
export async function saveBranchHr(f: FormData) {
  const { t } = await ctx({ roles: ["owner"] });
  const sb = await supabaseServer();
  const { error } = await sb.from("branches").update({ hr_enabled: f.get("hr_enabled") === "on" }).eq("id", String(f.get("branch_id")));
  if (error) back("/users", "err", dbError(t, error.message));
  revalidatePath("/", "layout");
  back("/users", "ok", t("common.saved"));
}
