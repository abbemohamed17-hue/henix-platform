import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { asLocale, isLocale, translator, type Locale, type T } from "./i18n";
import { supabaseServer } from "./supabase/server";
import { brandOf, brandT, type Brand } from "./company";

export type Role = "owner" | "storekeeper" | "sales_clerk" | "accountant" | "gate_clerk" | "production_operator" | "hr" | "mechanic";
export type Permission = "reports" | "invoices" | "payments" | "expenses" | "customer_balances" | "orders" | "stock" | "mill" | "payroll";
export type Branch = { id: string; code: string; name: string; kind: string; currency: string; whatsapp_number: string | null; is_active: boolean;
  hr_enabled?: boolean; shop_title?: string | null; shop_text?: string | null; shop_promises?: string | null };

export type Me = {
  id: string;
  full_name: string;
  role: Role;
  staff_id: string | null;
  branch_id: string | null;
  locale: Locale;
  permissions: Permission[];
  branches: Branch[];
  branch: Branch; // the branch the screens work on
  company: Brand; // the login's company (name, logo, colours); Henix values when unknown
};

/** The screen language: a logged-in user's own choice (profiles.locale, set under My account);
 *  for visitors on public pages the "locale" cookie from the small language switch; else English. */
export const getLocale = cache(async (): Promise<Locale> => {
  const me = await getMe();
  if (me) return me.locale;
  return asLocale((await cookies()).get("locale")?.value);
});

// Staff screens speak for the login's company (texts that name Henix name that company instead).
export const getT = cache(async (): Promise<T> => {
  const t = translator(await getLocale());
  const me = await getMe();
  return me ? brandT(t, me.company) : t;
});

export const getMe = cache(async (): Promise<Me | null> => {
  const sb = await supabaseServer();
  const { data: auth } = await sb.auth.getUser();
  if (!auth.user) return null;
  const { data: p } = await sb.from("profiles").select("*").eq("id", auth.user.id).maybeSingle();
  if (!p || !p.is_active) return null;
  // RLS: a login sees only its own company and that company's branches
  const [{ data: perms }, { data: branches }, { data: company }] = await Promise.all([
    sb.from("profile_permissions").select("permission").eq("profile_id", p.id),
    sb.from("branches").select("*").order("code"),
    sb.from("companies").select("name, short_name, logo_url, primary_color, accent_color, phone, whatsapp").maybeSingle(),
  ]);
  const all = (branches ?? []) as Branch[];
  // the owner can also open the mill (Nairobi); other unbound logins see the sales branches
  const sales = all.filter((b) => b.is_active && (b.kind === "sales" || p.role === "owner"));
  let branch: Branch | undefined;
  if (p.branch_id) branch = all.find((b) => b.id === p.branch_id);
  else {
    const chosen = (await cookies()).get("branch")?.value;
    branch = sales.find((b) => b.id === chosen) ?? sales[0] ?? all[0];
  }
  if (!branch) return null;
  return {
    id: p.id, full_name: p.full_name, role: p.role, staff_id: p.staff_id, branch_id: p.branch_id,
    locale: isLocale(p.locale) ? p.locale : "en", permissions: (perms ?? []).map((x) => x.permission as Permission),
    branches: p.branch_id ? all.filter((b) => b.id === p.branch_id) : sales, branch,
    company: brandOf(company as Partial<Brand> | null),
  };
});

/** Page guard: logged in, active, and (optionally) one of the roles / an accountant tick. */
export async function requireMe(opts?: { roles?: Role[]; perm?: Permission }): Promise<Me> {
  const me = await getMe();
  if (!me) redirect("/login?err=" + encodeURIComponent("Please log in again. Your session has ended."));
  if (opts?.roles || opts?.perm) {
    const roleOk = opts.roles?.includes(me.role) ?? false;
    const permOk = !!opts.perm && me.role === "accountant" && me.permissions.includes(opts.perm);
    if (!roleOk && !permOk) redirect(`/?err=${encodeURIComponent("You do not have access to that page. Ask the owner if you need it.")}`);
  }
  return me;
}

export const canWrite = (me: Me, roles: Role[]) => roles.includes(me.role);

/** Everything a staff page needs: who, translator, language. */
export async function ctx(opts?: { roles?: Role[]; perm?: Permission }) {
  const me = await requireMe(opts);
  return { me, t: await getT(), locale: await getLocale() };
}
export type Ctx = Awaited<ReturnType<typeof ctx>>;
