// Shared by seed-demo.mjs and reset-demo.mjs: environment checks, the demo logins, one transaction.
import { readFileSync } from "node:fs";
import pg from "pg";
import { DEMO_USERS, assertNotProduction, inspectTarget, seedDemo, wipeDemo } from "./seed-lib.mjs";

export function readEnv() {
  const env = {
    db: process.env.DEMO_DATABASE_URL ?? "",
    url: (process.env.DEMO_SUPABASE_URL ?? "").replace(/\/+$/, ""),
    key: process.env.DEMO_SERVICE_ROLE_KEY ?? "",
    password: process.env.DEMO_PASSWORD ?? "",
  };
  const missing = Object.entries({ DEMO_DATABASE_URL: env.db, DEMO_SUPABASE_URL: env.url, DEMO_SERVICE_ROLE_KEY: env.key, DEMO_PASSWORD: env.password })
    .filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) fail(`missing environment: ${missing.join(", ")} (see docs/demo-site.md)`);
  if (env.password.length < 10) fail("DEMO_PASSWORD must be at least 10 characters");
  // hard guard: never the production project, whatever the other variables say
  assertNotProduction(env.db, env.url, process.env.DEMO_PROJECT_REF);
  // the database and the auth server must be the same Supabase project
  const ref = /^https:\/\/([a-z0-9]{20})\.supabase\.co$/.exec(env.url)?.[1];
  if (ref && !env.db.includes(ref)) fail(`DEMO_DATABASE_URL is not the database of ${ref} (the project in DEMO_SUPABASE_URL)`);
  if (!ref && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(env.url)) fail("DEMO_SUPABASE_URL must be https://<project-ref>.supabase.co");
  return env;
}

export function fail(msg) {
  console.error(`demo: ${msg}`);
  process.exit(1);
}

/** Creates the demo logins, or resets their password when they exist. Returns { key: user id }. */
export async function ensureUsers(env, db) {
  const headers = { apikey: env.key, authorization: `Bearer ${env.key}`, "content-type": "application/json" };
  const ids = {};
  for (const u of DEMO_USERS) {
    const [row] = (await db.query("select id from auth.users where email = $1", [u.email])).rows;
    let id = row?.id;
    if (id) {
      const res = await fetch(`${env.url}/auth/v1/admin/users/${id}`, { method: "PUT", headers, body: JSON.stringify({ password: env.password, ban_duration: "none" }) });
      if (!res.ok) fail(`could not reset the password of ${u.email}: HTTP ${res.status}`);
    } else {
      const res = await fetch(`${env.url}/auth/v1/admin/users`, {
        method: "POST", headers, body: JSON.stringify({ email: u.email, password: env.password, email_confirm: true }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.id) fail(`could not create ${u.email}: HTTP ${res.status} ${body.msg ?? body.message ?? ""}`);
      id = body.id;
    }
    ids[u.key] = id;
  }
  return ids;
}

/** Connects, checks the target and runs `wipe` (optional) and the seed in one transaction. */
export async function run({ wipe }) {
  const env = readEnv();
  // TLS: DEMO_DB_CA is the path of the project's CA certificate (Supabase > Database settings > SSL);
  // it then replaces any sslmode in the URL; without it the connection string decides (?sslmode=require)
  const ca = process.env.DEMO_DB_CA ? readFileSync(process.env.DEMO_DB_CA, "utf8") : null;
  const conn = ca ? env.db.replace(/([?&])sslmode=[^&]*&?/, "$1").replace(/[?&]$/, "") : env.db;
  const db = new pg.Client({ connectionString: conn, ...(ca ? { ssl: { ca } } : {}) });
  await db.connect();
  try {
    const st = await inspectTarget(db);
    if (st.state === "real") fail(`refusing: this database is not a demo database (${st.reason})`);
    if (st.state === "demo" && !wipe) {
      console.log("demo: the demo company is already there; nothing to do (run reset-demo.mjs to start again)");
      return;
    }
    const ids = await ensureUsers(env, db);
    const t = Date.now();
    await db.query("begin");
    try {
      if (wipe) await wipeDemo(db);
      const res = await seedDemo(db, { userIds: ids, days: Number(process.env.DEMO_DAYS ?? 60), log: (m) => process.env.DEMO_VERBOSE && console.log(m) });
      await db.query("commit");
      const refused = Object.values(res.failed).reduce((a, b) => a + b, 0);
      console.log(`demo: ${wipe ? "reset and " : ""}seeded in ${Math.round((Date.now() - t) / 1000)} s: ${res.ok} actions, ${refused} refused by the database (normal: e.g. too little stock)`);
      for (const [k, n] of Object.entries(res.failed)) console.log(`  ${n} x ${k}`);
      console.log(`demo: logins ${DEMO_USERS.map((u) => u.email).join(", ")} with DEMO_PASSWORD`);
    } catch (e) {
      await db.query("rollback").catch(() => {});
      throw e;
    }
  } finally {
    await db.end();
  }
}
