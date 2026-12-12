#!/usr/bin/env node
// Register the Paybill callback URLs with Safaricom Daraja (C2B Register URL v2). Run once, when
// Henix has its Daraja app keys. Prints what it would send; add --yes to really send it.
//
//   MPESA_ENV=sandbox|production   (default sandbox)
//   MPESA_CONSUMER_KEY, MPESA_CONSUMER_SECRET   Daraja app keys (developer.safaricom.co.ke, "My apps")
//   MPESA_SHORTCODE                Paybill number
//   MPESA_WEBHOOK_SECRET           the same long random secret the app has (24+ characters)
//   NEXT_PUBLIC_APP_URL            https address of the app, e.g. https://app.henixgroup.co.ke
//   MPESA_RESPONSE_TYPE            Completed (default: accept the payment if our validation URL is down) or Cancelled
//
//   node scripts/mpesa-register.mjs          -> shows the request
//   node scripts/mpesa-register.mjs --yes    -> sends it
//
// Docs: OAuth GET /oauth/v1/generate?grant_type=client_credentials (Basic key:secret);
// POST /mpesa/c2b/v2/registerurl { ShortCode, ResponseType, ConfirmationURL, ValidationURL }.
// URLs must be https in production and must not contain "mpesa", "safaricom", "exe", "cmd", "sql",
// "query", so we register /api/paybill/<secret>/confirmation. Production registration is one time:
// to change it later, ask Safaricom API support (apisupport@safaricom.co.ke) to delete the old URLs.
// See lib/mpesa.ts for the sources.

const env = process.env;
const send = process.argv.includes("--yes");
const mode = (env.MPESA_ENV || "sandbox").trim();
if (!["sandbox", "production"].includes(mode)) fail("MPESA_ENV must be sandbox or production");
const base = mode === "production" ? "https://api.safaricom.co.ke" : "https://sandbox.safaricom.co.ke";

const need = ["MPESA_CONSUMER_KEY", "MPESA_CONSUMER_SECRET", "MPESA_SHORTCODE", "MPESA_WEBHOOK_SECRET", "NEXT_PUBLIC_APP_URL"];
const missing = need.filter((k) => !(env[k] || "").trim());
if (missing.length) fail(`missing: ${missing.join(", ")}`);
const secret = env.MPESA_WEBHOOK_SECRET.trim();
if (secret.length < 24 || !/^[A-Za-z0-9_-]+$/.test(secret)) fail("MPESA_WEBHOOK_SECRET: 24+ letters, digits, - or _");
const app = env.NEXT_PUBLIC_APP_URL.trim().replace(/\/+$/, "");
if (mode === "production" && !app.startsWith("https://")) fail("production needs an https NEXT_PUBLIC_APP_URL");
if (/m-?pesa|safaricom|exe|cmd|sql|query/i.test(app)) fail("the app address contains a word Safaricom refuses in callback URLs");
const responseType = (env.MPESA_RESPONSE_TYPE || "Completed").trim();
if (!["Completed", "Cancelled"].includes(responseType)) fail("MPESA_RESPONSE_TYPE must be Completed or Cancelled");

const body = {
  ShortCode: env.MPESA_SHORTCODE.trim(),
  ResponseType: responseType,
  ConfirmationURL: `${app}/api/paybill/${secret}/confirmation`,
  ValidationURL: `${app}/api/paybill/${secret}/validation`,
};
const shown = JSON.stringify(body, null, 2).replaceAll(secret, "<MPESA_WEBHOOK_SECRET>");
console.log(`${mode}: POST ${base}/mpesa/c2b/v2/registerurl\n${shown}`);
if (!send) {
  console.log("\nNothing sent. Run again with --yes to register.");
  process.exit(0);
}

const basic = Buffer.from(`${env.MPESA_CONSUMER_KEY.trim()}:${env.MPESA_CONSUMER_SECRET.trim()}`).toString("base64");
const tok = await fetch(`${base}/oauth/v1/generate?grant_type=client_credentials`, { headers: { Authorization: `Basic ${basic}` } });
if (!tok.ok) fail(`could not get a token: HTTP ${tok.status}`);
const { access_token: token } = await tok.json();
if (!token) fail("no access_token in the answer");
const res = await fetch(`${base}/mpesa/c2b/v2/registerurl`, {
  method: "POST",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
const text = await res.text();
console.log(`HTTP ${res.status}\n${text.replaceAll(secret, "<MPESA_WEBHOOK_SECRET>")}`);
process.exit(res.ok ? 0 : 1);

function fail(msg) {
  console.error(`mpesa-register: ${msg}`);
  process.exit(1);
}
