// Pure data of the demo site (no server-only import, so unit tests can read it).

/** The separate demo site (DEMO_MODE=1, its own Supabase project): the logins made by
 *  scripts/demo/seed-demo.mjs (keep in step with DEMO_USERS there; a unit test checks it). */
export const DEMO_SITE_ACCOUNTS = [
  { key: "owner", login: "owner@demo.example.com", label: "Owner", dept: "CST" },
  { key: "sales_clerk", login: "clerk@demo.example.com", label: "Sales clerk", dept: "CST" },
  { key: "storekeeper", login: "store@demo.example.com", label: "Storekeeper", dept: "CST" },
  { key: "mill", login: "owner@demo.example.com", label: "Owner at the mill", dept: "NRB" },
] as const;

export const DEMO_SITE_DEPTS = [
  { code: "CST", title: "Demo Feeds Sales (Coast)", hint: "Stock from the trucks, orders, the counter, dispatch, invoices, money." },
  { code: "NRB", title: "Demo Feeds Mill (Nairobi)", hint: "Suppliers, intake and lab, raw store, recipes, production, trucks to the sales branch." },
] as const;

/** Is a link one that would send a real message (WhatsApp or email)? Blocked on the demo site. */
export function isSendLink(href: string | null | undefined): boolean {
  const h = (href ?? "").trim().toLowerCase();
  return /^(https?:)?\/\/(wa\.me|api\.whatsapp\.com|web\.whatsapp\.com|chat\.whatsapp\.com)(\/|$|\?)/.test(h) || /^(whatsapp|mailto|sms):/.test(h);
}
