import "server-only";
import { notFound } from "next/navigation";
import { ctx, type Permission, type Role } from "./session";

/** Page guard for mill screens: role (or accountant tick) and a mill branch selected. */
export async function millCtx(roles: Role[], perm?: Permission) {
  const c = await ctx({ roles, perm });
  if (c.me.branch.kind !== "mill") notFound();
  return c;
}

export const kg = (n: number | string | null | undefined) => `${Number(n ?? 0).toLocaleString("en-US")} kg`;
export const tonnes = (n: number | string | null | undefined) =>
  `${(Number(n ?? 0) / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })} t`;

export const SUPPLIER_KINDS = ["farmer", "farmer_group", "trader", "importer", "manufacturer"] as const;
export const MATERIAL_KINDS = ["grain", "protein", "byproduct", "mineral", "premix", "other"] as const;
export const label = (s: string) => s.replace(/_/g, " ").replace(/^./, (x) => x.toUpperCase());

/** Whole kg from a form field, or null. */
export function toKg(v: FormDataEntryValue | null): number | null {
  const s = String(v ?? "").trim().replace(/[,\s]/g, "");
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}
