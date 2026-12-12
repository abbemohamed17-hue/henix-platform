// Platform admin: add a new feed-mill company with its first branch and an owner invite link.
// There is no in-app screen for this on purpose. Runs with the service key against the database
// function platform_create_company(), which only the service key may call.
//
// Usage:
//   NEXT_PUBLIC_SUPABASE_URL=https://xyz.supabase.co SUPABASE_SERVICE_ROLE_KEY=... NEXT_PUBLIC_APP_URL=https://app.example.com \
//   node scripts/new-company.mjs --name "Bravo Mills Ltd" --short Bravo --slug bravo --currency USD \
//     --branch-code BRS --branch-name "Bravo Town" --branch-kind sales \
//     --owner "Amina Ali" --owner-phone +254711000000 [--owner-email a@b.c] \
//     [--logo https://.../logo.png] [--primary "#1F5132"] [--accent "#F2C14E"] [--phone +254...] [--whatsapp +254...] [--yes]
//
// Without --yes it only prints what it would create. Branch codes are three capital letters and
// unique on the whole platform (the web shop lives at /shop/<code>); currency is USD or KES today.
// Send the printed invite link to the new owner on WhatsApp: it works once and expires in 14 days.
import { createClient } from "@supabase/supabase-js";

const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (!a.startsWith("--")) throw new Error(`unexpected argument: ${a}`);
  const k = a.slice(2);
  if (k === "yes" || k === "help") args[k] = true;
  else args[k] = argv[++i];
}
if (args.help) {
  console.log("See the comment at the top of scripts/new-company.mjs for the options.");
  process.exit(0);
}

const need = ["name", "slug", "currency", "branch-code", "branch-name", "branch-kind", "owner"];
const missing = need.filter((k) => !args[k]);
if (missing.length) {
  console.error(`missing: ${missing.map((k) => `--${k}`).join(", ")}`);
  process.exit(1);
}
const checks = [
  [/^[a-z0-9][a-z0-9-]{1,30}$/.test(args.slug), "--slug: small letters, digits and dashes, 2 to 31 long"],
  [/^[A-Za-z]{3}$/.test(args["branch-code"]), "--branch-code: three letters"],
  [["sales", "mill"].includes(args["branch-kind"]), "--branch-kind: sales or mill"],
  [["USD", "KES"].includes(String(args.currency).toUpperCase()), "--currency: USD or KES"],
  [!args.logo || args.logo.startsWith("https://"), "--logo must start with https://"],
  [!args.primary || /^#[0-9A-Fa-f]{6}$/.test(args.primary), "--primary like #1F5132"],
  [!args.accent || /^#[0-9A-Fa-f]{6}$/.test(args.accent), "--accent like #F2C14E"],
  ...["owner-phone", "phone", "whatsapp"].map((k) => [!args[k] || /^\+[0-9]{9,15}$/.test(args[k]), `--${k} with country code, digits only, e.g. +254711000000`]),
];
const bad = checks.filter(([ok]) => !ok).map(([, m]) => m);
if (bad.length) {
  console.error(bad.join("\n"));
  process.exit(1);
}

const params = {
  p_name: args.name, p_short_name: args.short ?? args.name, p_slug: args.slug, p_currency: String(args.currency).toUpperCase(),
  p_branch_code: args["branch-code"].toUpperCase(), p_branch_name: args["branch-name"], p_branch_kind: args["branch-kind"],
  p_owner_name: args.owner, p_owner_phone: args["owner-phone"] ?? null, p_owner_email: args["owner-email"] ?? null,
  p_logo_url: args.logo ?? null, p_primary_color: args.primary ?? null, p_accent_color: args.accent ?? null,
  p_phone: args.phone ?? null, p_whatsapp: args.whatsapp ?? null,
};

if (!args.yes) {
  console.log("Would create (add --yes to do it):");
  console.log(JSON.stringify(params, null, 2));
  process.exit(0);
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL (or SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}
const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const { data, error } = await sb.rpc("platform_create_company", params);
if (error) {
  console.error(`not created: ${error.message}`);
  process.exit(1);
}
const app = (process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/$/, "");
console.log(JSON.stringify({ ...data, invite_token: undefined }, null, 2));
console.log(`Owner invite link (send it to ${args.owner} only; it works once, 14 days):`);
console.log(app ? `${app}/invite/${data.invite_token}` : `<app url>/invite/${data.invite_token}`);
