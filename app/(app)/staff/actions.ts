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
    email: s(f, "email"), branch_id: s(f, "branch_id"), started_on: s(f, "started_on"),
    is_active: id ? f.get("is_active") === "on" : true,
  };
  const { data, error } = id
    ? await sb.from("staff").update(row).eq("id", id).select("id").single()
    : await sb.from("staff").insert({ ...row, staff_no: "" }).select("id").single();
  if (error) back(id ? `/staff/${id}` : "/staff", "err", dbError(t, error.message));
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
  const { t } = await ctx({ roles: ["owner"] });
  const sb = await supabaseServer();
  const { error } = await sb.from("profiles").update({ is_active: f.get("active") === "1" }).eq("id", String(f.get("profile_id")));
  if (error) back(String(f.get("back") ?? "/users"), "err", dbError(t, error.message));
  revalidatePath("/users");
  back(String(f.get("back") ?? "/users"), "ok", t("common.saved"));
}

export async function savePermissions(f: FormData) {
  const { t } = await ctx({ roles: ["owner"] });
  const sb = await supabaseServer();
  const { error } = await sb.rpc("set_permissions", { p_profile: String(f.get("profile_id")), p_permissions: f.getAll("perm").map(String) });
  if (error) back("/users", "err", dbError(t, error.message));
  back("/users", "ok", t("common.saved"));
}
