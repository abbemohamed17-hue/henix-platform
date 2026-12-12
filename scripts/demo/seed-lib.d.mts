import type { ClientBase } from "pg";

export const PROD_REF: string;
export const DEMO_EMAIL_DOMAIN: string;
export const DEMO_COMPANY: string;
export const MILL_CODE: string;
export const SALES_CODE: string;
export const DEMO_BRANCH_PREFIX: string;
export const DEMO_USERS: { key: "owner" | "sales_clerk" | "storekeeper"; email: string; name: string; role: string; branch: string | null; staffBranch?: string; title: string }[];
export function assertNotProduction(...urls: (string | null | undefined)[]): void;
export function inspectTarget(c: ClientBase): Promise<{ state: "empty" | "demo" | "real"; reason: string }>;
export function wipeDemo(c: ClientBase): Promise<void>;
export function seedDemo(c: ClientBase, opts: {
  userIds: Record<string, string>; days?: number; seed?: number; log?: (m: string) => void;
}): Promise<{ ok: number; failed: Record<string, number> }>;
