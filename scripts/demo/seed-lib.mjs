// Demo site data: an invented feed company ("Demo Feeds Ltd") with a mill and a sales branch and
// about 60 days of history. Used by seed-demo.mjs, reset-demo.mjs and tests/db/demo-seed.test.ts.
//
// How the history is made: every action goes through the app's own database functions
// (accept_delivery, post_batch, ship_to_branch, post_receipt, create_order, post_dispatch,
// record_payment, ...) as a logged-in demo user, so every ledger rule, trigger and audit row is the
// same as in real use. After each step of a simulated day the rows that step wrote get their
// dates moved back to that day (pg_temp.demo_shift). Quantities and amounts are never changed.
//
// NEVER point this at production. The callers check the URL; seedDemo() itself refuses a database
// that holds anything other than an empty schema or an earlier demo.

export const PROD_REF = "iofurnozjcvrsemclidi";
export const DEMO_EMAIL_DOMAIN = "demo.example.com";
export const DEMO_COMPANY = "Demo Feeds Ltd";
export const MILL_CODE = "NRB";
export const SALES_CODE = "CST";
export const DEMO_BRANCH_PREFIX = "Demo Feeds";

/** The three logins of the demo site. Emails use example.com, a domain that can never receive mail. */
export const DEMO_USERS = [
  { key: "owner", email: `owner@${DEMO_EMAIL_DOMAIN}`, name: "Amina Demo (owner)", role: "owner", branch: null, staffBranch: SALES_CODE, title: "Owner" },
  { key: "sales_clerk", email: `clerk@${DEMO_EMAIL_DOMAIN}`, name: "Farah Demo (sales clerk)", role: "sales_clerk", branch: SALES_CODE, title: "Sales clerk" },
  { key: "storekeeper", email: `store@${DEMO_EMAIL_DOMAIN}`, name: "Juma Demo (storekeeper)", role: "storekeeper", branch: SALES_CODE, title: "Storekeeper" },
];

/** Throws when any of the given connection strings or URLs points at the production project. */
export function assertNotProduction(...urls) {
  for (const u of urls) {
    if (u && String(u).toLowerCase().includes(PROD_REF)) {
      throw new Error(`refusing: ${PROD_REF} is the Henix PRODUCTION project. The demo needs its own Supabase project.`);
    }
  }
}

/**
 * What the target database holds: "empty" (migrations only), "demo" (an earlier demo seed) or
 * "real" (anything else: then nothing may be written or wiped).
 */
export async function inspectTarget(c) {
  const rows = async (sql, p = []) => (await c.query(sql, p)).rows;
  const [{ ok }] = await rows("select to_regclass('public.branches') is not null and to_regclass('public.stock_moves') is not null as ok");
  if (!ok) return { state: "real", reason: "the Henix tables are missing: apply all migrations first" };
  const branches = await rows("select code, name from public.branches order by code");
  const foreign = branches.filter((b) => ![MILL_CODE, SALES_CODE].includes(b.code) || !b.name.startsWith(DEMO_BRANCH_PREFIX));
  if (foreign.length) return { state: "real", reason: `branch ${foreign[0].code} (${foreign[0].name}) is not a demo branch` };
  const [{ n: users }] = await rows("select count(*)::int n from auth.users where email is null or email not like $1", [`%@${DEMO_EMAIL_DOMAIN}`]);
  if (users > 0) return { state: "real", reason: `${users} login(s) that are not demo logins` };
  const [{ n: loose }] = await rows(
    "select ((select count(*) from public.customers) + (select count(*) from public.orders) + (select count(*) from public.stock_moves))::int n");
  if (branches.length === 0) {
    if (loose > 0) return { state: "real", reason: "customers, orders or stock without a branch" };
    return { state: "empty", reason: "no branches yet" };
  }
  return { state: "demo", reason: "demo branches found" };
}

/** Empties every table of the public schema (demo database only). Logins in auth.users stay, so the
 *  demo users keep their ids; seedDemo() writes their profiles again. */
export async function wipeDemo(c) {
  const st = await inspectTarget(c);
  if (st.state === "real") throw new Error(`refusing to wipe: ${st.reason}`);
  const { rows } = await c.query(
    "select format('%I.%I', schemaname, tablename) t from pg_tables where schemaname = 'public' order by 1");
  if (!rows.length) return;
  // the append-only guards (stock_moves, audit_log, ...) also refuse TRUNCATE: switch user triggers
  // off for this transaction only
  let viaAlter = false;
  await c.query("savepoint demo_wipe");
  try {
    await c.query("select set_config('session_replication_role', 'replica', true)");
    await c.query("release savepoint demo_wipe");
  } catch {
    await c.query("rollback to savepoint demo_wipe");
    viaAlter = true;
    for (const r of rows) await c.query(`alter table ${r.t} disable trigger user`);
  }
  await c.query(`truncate ${rows.map((r) => r.t).join(", ")} restart identity cascade`);
  if (viaAlter) for (const r of rows) await c.query(`alter table ${r.t} enable trigger user`);
  else await c.query("select set_config('session_replication_role', 'origin', true)");
}

// ---------------------------------------------------------------------------------------------
// data
// ---------------------------------------------------------------------------------------------

const PRODUCTS = [
  // key, name, Somali name, kg, protein min, USD price (cents), KES price (cents), sales reorder
  ["dairy", "Dairy Meal 70kg", "Quudka Lo'da 70kg", 70, 16, 2600, 290000, 60],
  ["layers", "Layers Mash 50kg", "Quudka Digaagga Ukunta 50kg", 50, 16, 2350, 260000, 60],
  ["starter", "Broiler Starter 50kg", "Bilowga Digaagga Hilibka 50kg", 50, 21, 2900, 320000, 40],
  ["finisher", "Broiler Finisher 50kg", "Dhammaystirka Digaagga Hilibka 50kg", 50, 19, 2750, 305000, 40],
  ["pig", "Pig Grower 70kg", "Quudka Doofaarka 70kg", 70, 15, 2400, 265000, 30],
  ["calf", "Calf Pellets 50kg", "Kuuskuuska Weylaha 50kg", 50, 18, 2500, 280000, 40],
];

const MATERIALS = [
  // key, name, kind, bag kg, cost KES cents/kg, typical truck kg, CP, ME, fat, fibre, Ca, P, Lys, Met
  ["maize", "White maize", "grain", 90, 4200, 18000, 8.5, 3350, 3.8, 2.2, 0.02, 0.28, 0.26, 0.18],
  ["bran", "Wheat bran", "byproduct", 50, 2600, 9000, 15.5, 1300, 4, 10, 0.1, 1.0, 0.6, 0.23],
  ["soya", "Soya cake", "protein", 50, 9500, 10000, 44, 2230, 1.5, 7, 0.3, 0.65, 2.8, 0.62],
  ["sunflower", "Sunflower cake", "protein", 50, 4800, 6000, 28, 1500, 1.5, 24, 0.4, 1.0, 1.0, 0.6],
  ["fish", "Fishmeal (omena)", "protein", 50, 11000, 3000, 55, 2800, 8, 1, 5, 3, 4, 1.5],
  ["lime", "Limestone", "mineral", 50, 900, 5000, 0, 0, 0, 0, 38, 0, 0, 0],
  ["dcp", "Dicalcium phosphate", "mineral", 50, 9000, 2000, 0, 0, 0, 0, 22, 18, 0, 0],
  ["premix", "Vitamin premix", "premix", 25, 45000, 600, 0, 0, 0, 0, 0, 0, 0, 0],
  ["salt", "Salt", "mineral", 50, 2500, 1000, 0, 0, 0, 0, 0, 0, 0, 0],
];

const RECIPES = {
  dairy: { maize: 450, bran: 300, sunflower: 150, soya: 60, lime: 20, dcp: 10, premix: 5, salt: 5 },
  layers: { maize: 550, bran: 120, soya: 160, fish: 50, lime: 90, dcp: 15, premix: 10, salt: 5 },
  starter: { maize: 560, soya: 300, fish: 80, bran: 30, lime: 15, dcp: 10, premix: 3, salt: 2 },
  finisher: { maize: 620, soya: 240, fish: 60, bran: 45, lime: 15, dcp: 12, premix: 4, salt: 4 },
  pig: { maize: 500, bran: 250, soya: 120, sunflower: 90, lime: 20, dcp: 10, premix: 5, salt: 5 },
  calf: { maize: 480, bran: 200, soya: 140, sunflower: 140, lime: 20, dcp: 10, premix: 5, salt: 5 },
};

const SUPPLIERS = [
  // name, kind, location, phone, materials it brings
  ["Rift Valley Grain Growers (demo)", "farmer_group", "Eldoret", "+254755500201", ["maize"]],
  ["Highland Maize Traders (demo)", "trader", "Nakuru", "+254755500202", ["maize", "bran"]],
  ["Lakeside Protein Supplies (demo)", "trader", "Kisumu", "+254755500203", ["soya", "sunflower", "fish"]],
  ["Coastal Fishmeal Co (demo)", "importer", "Mombasa", "+254755500204", ["fish", "soya"]],
  ["Plains Minerals (demo)", "manufacturer", "Athi River", "+254755500205", ["lime", "dcp", "premix", "salt"]],
];

// sales branch customers: name, company, area, behaviour (how they pay), credit limit in cents
const SALES_CUSTOMERS = [
  ["Hodan Example Farm", "Hodan Poultry (demo)", "North district", "good", null],
  ["Abdi Sample Dairy", "Sample Dairy Co-op (demo)", "Airport road", "good", 600000],
  ["Faiza Test Layers", null, "Market area", "slow", null],
  ["Yusuf Demo Feeds Shop", "Demo Agrovet (reseller)", "Old port", "good", null],
  ["Maryan Placeholder Farm", null, "Riverside", "good", null],
  ["Omar Fiction Livestock", "Fiction Livestock Ltd", "East gate", "slow", null],
  ["Sahra Invented Poultry", null, "North district", "good", null],
  ["Khalid Mock Ranch", "Mock Ranch (demo)", "Ring road", "late", null],
  ["Ifrah Sample Hatchery", null, "Airport road", "good", 400000],
  ["Bashir Demo Dairy", null, "Riverside", "slow", null],
  ["Ayaan Example Agrovet", "Example Agrovet (reseller)", "Market area", "good", null],
  ["Guled Test Goats", null, "East gate", "late", null],
];

const MILL_CUSTOMERS = [
  ["Wanjiku Example Dairy", null, "Kiambu", "good", null],
  ["Otieno Sample Poultry", "Sample Poultry (demo)", "Kitengela", "good", null],
  ["Kamau Demo Agrovet", "Demo Agrovet Kenya", "Ngong", "slow", null],
  ["Achieng Placeholder Farm", null, "Machakos", "good", null],
  ["Mutua Fiction Pigs", null, "Thika", "late", null],
];

const LEADS = [
  ["Nasra Prospect", "Prospect Farms (demo)", "lead", "market", "Asked about layers prices at the market"],
  ["Ilyas Maybe Dairy", null, "interested", "referral", "Has 40 cows, wants a trial of dairy meal"],
  ["Deeqa Future Poultry", "Future Poultry (demo)", "ready", "whatsapp", "Ready to order broiler starter next week"],
  ["Hamza Trial Ranch", null, "interested", "visit", "Visited the shop, compares with imported feed"],
  ["Ruqia Example Co-op", "Example Co-op (demo)", "lead", "phone", "Women's poultry group, 12 members"],
];

const SALES_EXPENSES = [
  // category, description, amount cents, every n days
  ["Fuel", "Delivery truck fuel", [3500, 6500], 3],
  ["Phone and data", "Airtime for WhatsApp orders", [800, 1500], 10],
  ["Loading", "Casual loaders", [1500, 3000], 4],
  ["Repairs", "Truck tyre and service", [8000, 20000], 21],
  ["Office", "Receipt books, printer paper", [1000, 2500], 14],
];
const MILL_EXPENSES = [
  ["Electricity", "Mill power bill", [3500000, 4500000], 30],
  ["Diesel", "Generator and forklift diesel", [450000, 900000], 5],
  ["Wages", "Casual mill workers", [1200000, 1800000], 7],
  ["Maintenance", "Hammer mill screens and belts", [300000, 1200000], 12],
  ["Transport", "Truck to the sales branch (fuel and border fees)", [6000000, 8000000], 7],
];

// ---------------------------------------------------------------------------------------------
// the seeder
// ---------------------------------------------------------------------------------------------

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Seeds the demo company into an empty Henix database. Runs inside the caller's transaction (the
 * caller begins and commits or rolls back). `userIds` maps DEMO_USERS keys to auth.users ids that
 * already exist. Options: days (history length, default 60), seed (random seed), log (function).
 * Returns counts of what was made and of the actions the database refused (normal: a few, e.g.
 * an order with too little stock left).
 */
export async function seedDemo(c, { userIds, days = 60, seed = 20261212, log = () => {} } = {}) {
  for (const u of DEMO_USERS) if (!userIds?.[u.key]) throw new Error(`missing auth user id for ${u.key}`);
  const st = await inspectTarget(c);
  if (st.state !== "empty") throw new Error(`refusing to seed: ${st.reason}${st.state === "demo" ? " (use reset-demo.mjs)" : ""}`);
  const s = new Seeder(c, { userIds, days, seed, log });
  await s.run();
  return s.summary();
}

class Seeder {
  constructor(c, { userIds, days, seed, log }) {
    this.c = c;
    this.uid = userIds;
    this.days = days;
    this.rand = rng(seed);
    this.log = log;
    this.failed = {};
    this.ok = 0;
    this.pendingDispatch = [];   // { order, ready } orders confirmed, to load on day `ready`
    this.pendingTrip = [];       // dispatch ids waiting for a trip
    this.payQueue = [];          // { day, customer, invoice, amount, method }
    this.receiptQueue = [];      // { day, receipt }
    this.holdQueue = [];         // { day, hold }
    this.quoteQueue = [];        // { day, quote, action }
  }

  // ---- small helpers ----
  r(min, max) { return min + Math.floor(this.rand() * (max - min + 1)); }
  pick(arr) { return arr[Math.floor(this.rand() * arr.length)]; }
  chance(p) { return this.rand() < p; }
  async q(sql, p = []) { return (await this.c.query(sql, p)).rows; }
  async one(sql, p = []) { return (await this.c.query(sql, p)).rows[0]; }

  async as(key) {
    await this.c.query("reset role");
    await this.c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: this.uid[key], role: "authenticated" })]);
    await this.c.query("set local role authenticated");
  }
  async admin() {
    await this.c.query("reset role");
    await this.c.query("select set_config('request.jwt.claims', '', true)");
  }
  /** Runs fn in a savepoint as user `who`; a refused action is counted and skipped. */
  async try(label, who, fn) {
    await this.c.query("savepoint demo_step");
    try {
      if (who) await this.as(who); else await this.admin();
      const res = await fn();
      await this.c.query("release savepoint demo_step");
      this.ok++;
      return res;
    } catch (e) {
      await this.c.query("rollback to savepoint demo_step");
      const msg = String(e.message ?? e).split("\n")[0].slice(0, 120);
      const k = `${label}: ${msg}`;
      this.failed[k] = (this.failed[k] ?? 0) + 1;
      return null;
    } finally {
      await this.admin();
    }
  }
  /** Moves what the last step wrote to `k` days ago, around minute `minute` of that day (East Africa time). */
  async shift(k, [fromMin, toMin]) {
    await this.admin();
    await this.c.query("select pg_temp.demo_shift($1, $2)", [k, k > 0 ? this.r(fromMin, toMin) : 0]);
  }

  summary() {
    return { ok: this.ok, failed: this.failed };
  }

  // ---- main ----
  async run() {
    await this.installShift();
    const D = this.days;
    await this.setup();
    await this.shift(D + 1, [7 * 60, 8 * 60]);
    await this.openingStock();
    await this.shift(D, [7 * 60, 8 * 60]);
    for (let k = D; k >= 0; k--) {
      const dow = await this.dayOfWeek(k);
      this.log(`day -${k}`);
      await this.millMorning(k, dow);          // intake, lab, owner accepts
      await this.shift(k, [7 * 60 + 30, 9 * 60 + 30]);
      await this.production(k, dow);           // batches and lot tests
      await this.shift(k, [9 * 60 + 30, 12 * 60]);
      await this.salesMorning(k, dow);         // receipts, loading, trips, orders
      await this.shift(k, [9 * 60, 12 * 60 + 30]);
      await this.salesAfternoon(k, dow);       // counter, payments, quotes, CRM, expenses
      await this.shift(k, [13 * 60, 17 * 60]);
      if (k === 0) await this.today();
    }
    await this.admin();
  }

  async dayOfWeek(k) {
    return Number((await this.one("select extract(dow from public.local_today() - $1::int)::int d", [k])).d);
  }

  /** Installs pg_temp.demo_shift (lives only as long as this connection). */
  async installShift() {
    const cols = await this.q(`
      select c.relname t,
             array_agg(a.attname::text order by a.attnum) filter (where a.atttypid = 'timestamptz'::regtype) ts,
             array_agg(a.attname::text order by a.attnum) filter (where a.atttypid = 'date'::regtype) ds
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
       where n.nspname = 'public' and c.relkind = 'r'
       group by c.relname`);
    const prefer = ["created_at", "at", "recorded_at", "reported_at", "written_at", "started_at", "set_at", "opened_at",
      "done_at", "checked_in_at", "updated_at"];
    const id = (x) => `"${x.replace(/"/g, '""')}"`;
    const stmts = [];
    for (const { t, ts, ds } of cols) {
      if (!ts) continue;
      const made = prefer.find((p) => ts.includes(p));
      const inStep = (x) => `(${id(x)} >= now() and ${id(x)} <= clock_timestamp())`;
      const isNew = made ? inStep(made) : "false";
      const sets = ts.map((x) => `${id(x)} = case when ${inStep(x)} or (${isNew} and ${id(x)} > clock_timestamp()) then ${id(x)} - $1 else ${id(x)} end`);
      for (const d of ds ?? []) sets.push(`${id(d)} = case when ${isNew} and ${id(d)} >= $2 then ${id(d)} - $3 else ${id(d)} end`);
      stmts.push(`update public.${id(t)} set ${sets.join(", ")} where ${ts.map(inStep).join(" or ")}`);
    }
    await this.c.query("create temp table if not exists demo_shift_sql (t text, sql text) on commit drop");
    await this.c.query("truncate demo_shift_sql");
    for (const s of stmts) await this.c.query("insert into demo_shift_sql (t, sql) values ($1, $2)", [s.match(/public\."([^"]+)"/)[1], s]);
    await this.c.query(`
      create or replace function pg_temp.demo_shift(p_days int, p_minute int) returns void language plpgsql as $f$
      declare r record; v_delta interval; v_today date; v_triggers boolean := false;
      begin
        if p_days <= 0 then return; end if;
        v_today := least(current_date, (now() at time zone 'Africa/Nairobi')::date);
        v_delta := now() - ((((now() at time zone 'Africa/Nairobi')::date - p_days)::timestamp
                             + make_interval(mins => p_minute)) at time zone 'Africa/Nairobi');
        -- dates only move: the append-only and audit triggers must not see this as an edit
        begin
          perform set_config('session_replication_role', 'replica', true);
        exception when others then
          v_triggers := true;
        end;
        for r in select t, sql from demo_shift_sql loop
          if v_triggers then execute format('alter table public.%I disable trigger user', r.t); end if;
          execute r.sql using v_delta, v_today, p_days;
          if v_triggers then execute format('alter table public.%I enable trigger user', r.t); end if;
        end loop;
        if not v_triggers then perform set_config('session_replication_role', 'origin', true); end if;
      end $f$`);
  }

  // ---- setup: company, branches, people, products, materials, recipes, customers ----
  async setup() {
    await this.admin();
    await this.company();
    const mill = await this.one(
      `insert into public.branches (code, name, kind, currency, is_active, address, phone, email, whatsapp_number)
       values ($1, $2, 'mill', 'KES', true, 'Plot 0, Demo Industrial Area, Nairobi-like town', '+254755500100', 'mill@${DEMO_EMAIL_DOMAIN}', '+254755500100')
       returning id`, [MILL_CODE, `${DEMO_BRANCH_PREFIX} Mill (Nairobi)`]);
    const sales = await this.one(
      `insert into public.branches (code, name, kind, currency, is_active, address, phone, email, whatsapp_number)
       values ($1, $2, 'sales', 'USD', true, 'Shop 0, Demo Market Street', '+252615550100', 'sales@${DEMO_EMAIL_DOMAIN}', '+252615550100')
       returning id`, [SALES_CODE, `${DEMO_BRANCH_PREFIX} Sales (Coast)`]);
    this.mill = mill.id;
    this.sales = sales.id;
    this.br = { [MILL_CODE]: mill.id, [SALES_CODE]: sales.id };
    await this.linkCompany();

    // people: the three logins plus staff without a login (drivers, mill crew)
    this.staff = {};
    for (const [i, u] of DEMO_USERS.entries()) {
      const staff = await this.one(
        "insert into public.staff (full_name, title, phone, branch_id, department) values ($1, $2, $3, $4, $5) returning id",
        [u.name, u.title, `+25261555010${i + 1}`, this.br[u.branch ?? u.staffBranch], u.role === "storekeeper" ? "stock" : u.role === "owner" ? "office" : "sales"]);
      this.staff[u.key] = staff.id;
      await this.c.query(
        "insert into public.profiles (id, staff_id, full_name, email, role, branch_id, is_active, locale) values ($1, $2, $3, $4, $5, $6, true, 'en')",
        [this.uid[u.key], staff.id, u.name, u.email, u.role, u.branch ? this.br[u.branch] : null]);
    }
    for (const [name, title, branch, dept, phone] of [
      ["Ali Driver (demo)", "Driver", SALES_CODE, "transport", "+252615550111"],
      ["Musa Loader (demo)", "Loader", SALES_CODE, "stock", "+252615550112"],
      ["Peter Miller (demo)", "Mill operator", MILL_CODE, "production", "+254755500111"],
      ["Grace Gate (demo)", "Gate clerk", MILL_CODE, "gate", "+254755500112"],
      ["Kevin Truck (demo)", "Truck driver", MILL_CODE, "transport", "+254755500113"],
    ]) {
      await this.c.query("insert into public.staff (full_name, title, phone, branch_id, department) values ($1, $2, $3, $4, $5)",
        [name, title, phone, this.br[branch], dept]);
    }

    // products, prices and reorder levels in both branches
    this.prod = {};
    this.prodKg = {};
    for (const [key, name, nameSo, kg, protein, usd, kes, reorder] of PRODUCTS) {
      const p = await this.one(
        `insert into public.products (name, name_so, bag_size_kg, import_name, shelf_life_days, qc_max_moisture_pct, qc_max_aflatoxin_ppb, qc_min_protein_pct)
         values ($1, $2, $3, $4, 120, 13, 10, $5) returning id`, [name, nameSo, kg, name.replace(/ \d+kg$/, ""), protein]);
      this.prod[key] = p.id;
      this.prodKg[key] = kg;
      await this.c.query("insert into public.product_prices (product_id, branch_id, price_minor, currency) values ($1, $2, $3, 'USD'), ($1, $4, $5, 'KES')",
        [p.id, this.sales, usd, this.mill, kes]);
      await this.c.query("insert into public.product_branch_settings (product_id, branch_id, reorder_level_bags) values ($1, $2, $3), ($1, $4, 150)",
        [p.id, this.sales, reorder, this.mill]);
    }

    // raw materials with nutrients and a reorder level at the mill
    this.mat = {};
    this.matInfo = {};
    for (const [key, name, kind, bagKg, cost, truck, cp, me, fat, fibre, ca, ph, lys, met] of MATERIALS) {
      const m = await this.one(
        `insert into public.materials (name, kind, bag_kg, crude_protein_pct, me_kcal_kg, fat_pct, fibre_pct, calcium_pct, phosphorus_pct, lysine_pct, methionine_pct,
                                       qc_max_moisture_pct, qc_max_aflatoxin_ppb)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning id`,
        [name, kind, bagKg, cp, me, fat, fibre, ca, ph, lys, met, kind === "grain" ? 13.5 : null, kind === "grain" ? 10 : null]);
      this.mat[key] = m.id;
      this.matInfo[key] = { cost, truck, name };
      await this.c.query("insert into public.material_branch_settings (material_id, branch_id, reorder_level_kg) values ($1, $2, $3)",
        [m.id, this.mill, Math.round(truck * 0.6)]);
    }

    // suppliers and their price lists
    this.suppliers = [];
    for (const [name, kind, location, phone, mats] of SUPPLIERS) {
      const sup = await this.one("insert into public.suppliers (branch_id, name, kind, location, phone) values ($1,$2,$3,$4,$5) returning id",
        [this.mill, name, kind, location, phone]);
      this.suppliers.push({ id: sup.id, mats });
      for (const m of mats) {
        await this.c.query("insert into public.supplier_prices (branch_id, supplier_id, material_id, price_per_kg_minor, currency) values ($1,$2,$3,$4,'KES')",
          [this.mill, sup.id, this.mat[m], Math.round(this.matInfo[m].cost * (0.95 + this.rand() * 0.1))]);
      }
    }

    // vehicles
    this.vehicles = [];
    for (const [branch, plate, name, cap] of [[SALES_CODE, "DEMO 01", "Small truck (demo)", 120], [SALES_CODE, "DEMO 02", "Pickup (demo)", 40], [MILL_CODE, "KDM 000D", "Long-distance truck (demo)", 800]]) {
      const v = await this.one("insert into public.vehicles (branch_id, plate, name, capacity_bags) values ($1,$2,$3,$4) returning id", [this.br[branch], plate, name, cap]);
      if (branch === SALES_CODE) this.vehicles.push(v.id);
    }

    // recipes (owner writes and approves one version per product) and today's raw prices
    this.recipe = {};
    await this.try("recipes", "owner", async () => {
      for (const [key, lines] of Object.entries(RECIPES)) {
        const r = await this.one("insert into public.recipes (branch_id, product_id, note) values ($1, $2, 'Standard mix (demo)') returning id", [this.mill, this.prod[key]]);
        for (const [m, kg] of Object.entries(lines)) {
          await this.c.query("insert into public.recipe_lines (recipe_id, branch_id, material_id, kg_per_tonne) values ($1,$2,$3,$4)", [r.id, this.mill, this.mat[m], kg]);
        }
        await this.c.query("select public.approve_recipe($1)", [r.id]);
        this.recipe[key] = r.id;
      }
    });
    await this.try("recipe limits", "owner", async () => {
      await this.c.query("select public.set_recipe_limits($1, $2, $3)", [this.recipe.layers,
        JSON.stringify([{ nutrient: "crude_protein_pct", min: 16, max: 18 }, { nutrient: "calcium_pct", min: 3.4, max: 4 }]),
        JSON.stringify([{ material_id: this.mat.fish, min_pct: 0, max_pct: 8 }])]);
    });
    await this.try("material costs", "owner", async () => {
      for (const [key, info] of Object.entries(this.matInfo)) {
        await this.c.query("select public.set_material_cost($1, $2, $3)", [this.mill, this.mat[key], info.cost]);
      }
    });

    // customers: sales branch (clerk), mill (owner); CRM leads
    this.customers = { [SALES_CODE]: [], [MILL_CODE]: [] };
    this.limits = [];
    const addCustomers = async (code, list, who, phoneBase) => {
      for (const [i, [name, company, area, kind, limit]] of list.entries()) {
        await this.try("customer", who, async () => {
          // credit limits are set on the last day: during the simulation every older open invoice
          // would look overdue against the real date and block the customer
          const cu = await this.one("select public.create_customer($1, $2, $3, $4, null, null) id", [this.br[code], name, `${phoneBase}${String(i + 10).padStart(2, "0")}`, area]);
          if (limit) this.limits.push([cu.id, limit]);
          await this.admin();
          await this.c.query("update public.customers set company = $2, area = $3, source = $4 where id = $1",
            [cu.id, company, area, this.pick(["whatsapp", "referral", "walk_in", "market", "phone"])]);
          this.customers[code].push({ id: cu.id, kind, name });
        });
      }
    };
    await addCustomers(SALES_CODE, SALES_CUSTOMERS, "sales_clerk", "+2526155501");
    await addCustomers(MILL_CODE, MILL_CUSTOMERS, "owner", "+2547555001");
    this.leads = [];
    for (const [i, [name, company, stage, source, note]] of LEADS.entries()) {
      const l = await this.try("lead", "sales_clerk", () => this.one(
        "select public.create_lead($1,$2,$3,$4,null,$5,$6,$7,$8) id",
        [this.sales, name, company, `+2526155502${String(i + 10).padStart(2, "0")}`, this.pick(["North district", "Market area", "Riverside"]), source, stage, note]));
      if (l) this.leads.push(l.id);
    }

    // a reseller price list for the two agrovets
    await this.try("price list", "owner", async () => {
      const pl = await this.one("select public.save_price_list($1, null, 'Resellers (demo)', true, 'Agrovets that sell on') id", [this.sales]);
      for (const key of ["dairy", "layers", "starter", "finisher"]) {
        const base = PRODUCTS.find((p) => p[0] === key)[5];
        await this.c.query("select public.set_price_list_item($1, $2, $3)", [pl.id, this.prod[key], base - 150]);
      }
      for (const cu of this.customers[SALES_CODE].filter((x) => /reseller/.test(SALES_CUSTOMERS.find((s) => s[0] === x.name)?.[1] ?? ""))) {
        await this.c.query("select public.set_customer_price_list($1, $2)", [cu.id, pl.id]);
      }
    });
  }

  async company() {
    const [{ exists }] = await this.q("select to_regclass('public.companies') is not null as exists");
    if (!exists) return;
    await this.try("company", null, async () => {
      const cols = await this.q(`select column_name, data_type, (is_nullable = 'NO' and column_default is null) req
                                   from information_schema.columns where table_schema = 'public' and table_name = 'companies'`);
      const known = { name: DEMO_COMPANY, code: "DMO", short_name: "Demo Feeds", currency: "KES", country: "KE", email: `office@${DEMO_EMAIL_DOMAIN}` };
      const use = cols.filter((c) => c.column_name in known && (c.req || ["name", "code", "short_name"].includes(c.column_name)));
      const missing = cols.filter((c) => c.req && !(c.column_name in known));
      if (missing.length) throw new Error(`companies needs ${missing.map((m) => m.column_name).join(", ")}`);
      const row = await this.one(
        `insert into public.companies (${use.map((c) => `"${c.column_name}"`).join(", ")}) values (${use.map((_, i) => `$${i + 1}`).join(", ")}) returning id`,
        use.map((c) => known[c.column_name]));
      this.companyId = row.id;
    });
  }
  async linkCompany() {
    if (!this.companyId) return;
    const [{ has }] = await this.q("select exists (select 1 from information_schema.columns where table_schema='public' and table_name='branches' and column_name='company_id') has");
    if (has) await this.c.query("update public.branches set company_id = $1 where id in ($2, $3)", [this.companyId, this.mill, this.sales]);
  }

  // ---- opening stock: what the sales branch and the mill had before the 60 days ----
  async openingStock() {
    // raw store at the mill: enough of each material for the first week
    for (const key of Object.keys(this.mat)) {
      for (let t = 0; t < 8 && (await this.rawKg(key)) < this.dailyNeed()[key] * 6; t++) await this.intake(key);
    }
    // finished bags at the sales branch: one manual receipt, counted in by the storekeeper
    await this.try("opening receipt", "storekeeper", async () => {
      const r = await this.one("insert into public.receipts (branch_id, source, note, from_location) values ($1, 'manual', 'Opening stock (demo)', 'Old store') returning id", [this.sales]);
      for (const [key, , , , , usd] of PRODUCTS) {
        const bags = key === "calf" ? 50 : this.r(160, 240);
        await this.c.query(
          "insert into public.receipt_lines (receipt_id, branch_id, product_id, bags_expected, bags_received, cost_per_bag_minor, currency, batch_no) values ($1,$2,$3,$4,$4,$5,'USD',$6)",
          [r.id, this.sales, this.prod[key], bags, Math.round(usd * 0.78), `OPEN-${key.toUpperCase()}`]);
      }
      await this.c.query("select public.post_receipt($1)", [r.id]);
    });
    // finished bags at the mill: one batch per product
    for (const key of Object.keys(this.prod)) await this.batch(key, this.r(200, 300), false);
  }

  // ---- mill ----
  async rawKg(key) {
    return Number((await this.one("select coalesce(sum(qty_kg), 0) kg from public.stock_moves where branch_id = $1 and material_id = $2", [this.mill, this.mat[key]])).kg);
  }
  async bagsAt(branch, productKey) {
    return Number((await this.one("select coalesce(sum(qty_bags), 0) b from public.stock_moves where branch_id = $1 and product_id = $2", [branch, this.prod[productKey]])).b);
  }

  /** A truck of raw material at the gate: weighed, sometimes lab-tested, accepted by the owner. */
  async intake(key, size = 1, { reject = false, pending = false } = {}) {
    const sup = this.pick(this.suppliers.filter((s) => s.mats.includes(key)));
    const net = Math.round((this.matInfo[key].truck * size * (0.8 + this.rand() * 0.4)) / 10) * 10;
    const tare = key === "maize" || key === "bran" ? this.r(7000, 9000) : this.r(2500, 4000);
    return this.try("intake", "owner", async () => {
      const d = await this.one(
        `insert into public.deliveries (branch_id, supplier_id, material_id, gross_kg, tare_kg, moisture_pct, bag_count, vehicle_plate, aflatoxin_ppb)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
        [this.mill, sup.id, this.mat[key], net + tare, tare, reject ? 17.5 : Number((11 + this.rand() * 2).toFixed(1)),
          Math.round(net / (MATERIALS.find((m) => m[0] === key)[3])), `KD${String.fromCharCode(65 + this.r(0, 25))} ${this.r(100, 999)}${String.fromCharCode(65 + this.r(0, 25))}`,
          key === "maize" ? (reject ? 24 : Number((2 + this.rand() * 5).toFixed(1))) : null]);
      if (key === "maize" || key === "soya" || reject) {
        await this.c.query("select public.record_lab_result(null, $1, null, 'Demo Feeds lab', $2, $3, $4, null, null, null, null)",
          [d.id, key === "soya" ? 44 + Math.round(this.rand() * 20) / 10 : 8.4, reject ? 17.5 : 12.4, key === "maize" ? (reject ? 24 : 4.2) : null]);
      }
      if (pending) return d.id;
      if (reject) {
        await this.c.query("select public.reject_delivery($1, 'Wet and mouldy: 17.5% moisture, aflatoxin 24 ppb')", [d.id]);
        for (const h of await this.q("select id from public.qc_holds where delivery_id = $1 and status = 'on_hold'", [d.id])) {
          await this.c.query("select public.decide_hold($1, 'reject', 'Truck sent back to the supplier (demo)')", [h.id]);
        }
      } else {
        const price = await this.one("select price_per_kg_minor p from public.supplier_prices where supplier_id = $1 and material_id = $2 order by valid_from desc limit 1", [sup.id, this.mat[key]]);
        await this.c.query("select public.accept_delivery($1, $2)", [d.id, Math.round(Number(price.p) * (0.97 + this.rand() * 0.06))]);
      }
      return d.id;
    });
  }

  /** Raw kg a normal production day uses (two batches of about 160 bags of 60 kg, any product). */
  dailyNeed() {
    const need = {};
    for (const lines of Object.values(RECIPES)) for (const [m, kg] of Object.entries(lines)) need[m] = (need[m] ?? 0) + kg / 1000 * 9600 / 6 * 2;
    return need;
  }

  async millMorning(k, dow) {
    if (dow === 0) return; // Sunday
    // top up any raw material that would run out within three working days
    const need = this.dailyNeed();
    for (const key of Object.keys(this.mat)) {
      for (let t = 0; t < 3 && (await this.rawKg(key)) < need[key] * 3; t++) await this.intake(key);
    }
    if (this.chance(0.25)) await this.intake(this.pick(["maize", "bran", "soya"]));
    if (k === Math.round(this.days * 0.4)) await this.intake("maize", 1, { reject: true });
    // pay suppliers on Fridays: most of what is owed
    if (dow === 5) {
      const owed = await this.q("select supplier_id, owed_minor from public.supplier_balances where branch_id = $1 and owed_minor > 0", [this.mill]);
      for (const o of owed) {
        if (this.chance(0.25)) continue;
        const amt = Math.round(Number(o.owed_minor) * (0.6 + this.rand() * 0.4) / 100000) * 100000;
        if (amt > 0) await this.try("pay supplier", "owner", () => this.q("select public.pay_supplier($1, $2, $3, $4, null)",
          [o.supplier_id, amt, this.pick(["bank", "mobile_money"]), `DEMO-REF-${this.r(1000, 9999)}`]));
      }
    }
  }

  /** One production batch from the approved recipe, posted, with a lab test of the lot. */
  async batch(key, bags, test = true, failTest = false) {
    return this.try("batch", "owner", async () => {
      const b = await this.one("select public.create_batch($1, $2, $3, $4, null, null) id", [this.mill, this.prod[key], bags, this.recipe[key] ?? null]);
      await this.c.query("select public.post_batch($1)", [b.id]);
      if (test) {
        const lot = await this.one("select id from public.finished_lots where batch_id = $1", [b.id]);
        const protein = PRODUCTS.find((p) => p[0] === key)[4];
        const res = await this.one("select public.record_lab_result($1, null, null, 'Demo Feeds lab', $2, $3, $4, 4.1, 6.5, 7.2, null) r",
          [lot.id, failTest ? protein - 2.5 : protein + Math.round(this.rand() * 15) / 10, failTest ? 14.2 : 11.5 + Math.round(this.rand() * 10) / 10, 3.1]);
        if (res.r.hold_id) return { lot: lot.id, hold: res.r.hold_id };
        return { lot: lot.id };
      }
      return { lot: null };
    });
  }

  async production(k, dow) {
    // decide the held lots from earlier days
    for (const h of this.holdQueue.filter((x) => x.day === k)) {
      await this.try("decide hold", "owner", () => this.q("select public.decide_hold($1, 'release', 'Retest at the outside lab passed (demo)')", [h.hold]));
    }
    if (dow === 0) return;
    const levels = [];
    for (const key of Object.keys(this.prod)) levels.push([key, await this.bagsAt(this.mill, key)]);
    levels.sort((a, b) => a[1] - b[1]);
    const runs = dow === 6 ? 1 : 2;
    for (const [key, have] of levels.slice(0, runs)) {
      if (have > 450) continue;
      const fail = !this.failedLot && k <= Math.round(this.days * 0.3);
      const res = await this.batch(key, this.r(12, 20) * 10, true, fail);
      if (res?.hold) { this.failedLot = true; this.holdQueue.push({ day: k - 2, hold: res.hold }); }
    }
  }

  // ---- sales branch ----
  async salesMorning(k, dow) {
    // trucks from the mill: arrive after four days, the storekeeper counts and posts
    for (const rc of this.receiptQueue.filter((x) => x.day === k)) {
      await this.try("receive truck", "storekeeper", async () => {
        const lines = await this.q("select id, bags_expected from public.receipt_lines where receipt_id = $1 order by id", [rc.receipt]);
        for (const [i, l] of lines.entries()) {
          const short = i === 0 && this.chance(0.3) ? this.r(1, 3) : 0;
          await this.c.query("update public.receipt_lines set bags_received = $2 where id = $1", [l.id, l.bags_expected - short]);
        }
        await this.c.query("update public.receipts set received_on = public.local_today() - $2::int where id = $1", [rc.receipt, k]);
        await this.c.query("select public.post_receipt($1)", [rc.receipt]);
      });
    }
    // a truck leaves the mill every week (Tuesday) with what the sales branch is short of
    if (dow === 2) await this.shipTruck(k);

    if (dow === 5 && k > 0) return; // the sales branch is closed on Friday
    // load yesterday's confirmed orders and send them out
    const ready = this.pendingDispatch.filter((x) => x.ready >= k);
    this.pendingDispatch = this.pendingDispatch.filter((x) => x.ready < k);
    const loaded = [];
    for (const o of ready) {
      const d = await this.try("dispatch", o.branch === this.sales ? "sales_clerk" : "owner", async () => {
        const id = (await this.one("select public.post_dispatch($1, $2, $3, $4, null) id", [o.order, o.branch === this.sales ? "DEMO 01" : "KDM 000D", "Ali Driver (demo)", "+252615550111"])).id;
        const inv = await this.one("select id, total_minor from public.invoices where dispatch_id = $1", [id]);
        // regular customers who pay later get written payment terms
        if (o.customer.kind !== "good") await this.c.query("select public.set_invoice_terms($1, $2)", [inv.id, o.customer.kind === "slow" ? 30 : 14]);
        return { id, inv };
      });
      if (!d) continue;
      this.schedulePayment(k, o, d.inv);
      if (o.branch === this.sales && this.chance(0.7)) loaded.push(d.id);
      else await this.try("mark delivered", o.branch === this.sales ? "sales_clerk" : "owner", () => this.q("select public.mark_delivered($1)", [o.order]));
    }
    // one delivery trip for the loaded orders, driven and closed the same day
    if (loaded.length) {
      await this.try("trip", "sales_clerk", async () => {
        const run = (await this.one("select public.plan_trip($1, null, $2, null, null, 'Ali Driver (demo)', '+252615550111', $3, null, $4::uuid[]) id",
          [this.sales, this.pick(this.vehicles), this.pick(["North district", "Airport road", "Riverside", "Market area"]), loaded])).id;
        if (k === 0) return; // today's trip stays planned
        await this.c.query("select public.start_delivery_run($1)", [run]);
        const stops = await this.q("select id from public.delivery_stops where run_id = $1 order by seq", [run]);
        for (const s of stops) await this.c.query("select public.close_delivery_stop($1, true, $2, null)", [s.id, this.pick(["Owner", "Farm manager", "Shop keeper", "Wife of owner"])]);
      });
    }
    // new orders by WhatsApp and phone
    const n = k === 0 ? 3 : this.r(1, 4);
    await this.inStock(this.sales);
    for (let i = 0; i < n; i++) await this.newOrder(k, this.sales, "sales_clerk", i === 0 && k === 0 ? "new" : "go");
    await this.inStock(this.mill);
    if (this.chance(0.4) || k === 0) await this.newOrder(k, this.mill, "owner", k === 0 ? "new" : "go");
  }

  async shipTruck(k) {
    const lines = [];
    let total = 0;
    for (const key of Object.keys(this.prod)) {
      if (key === "calf" && this.chance(0.7)) continue; // calf pellets run low at the sales branch on purpose
      const atSales = await this.bagsAt(this.sales, key);
      const atMill = await this.bagsAt(this.mill, key);
      const want = Math.max(0, 260 - atSales);
      const bags = Math.min(want, Math.max(0, atMill - 60), 800 - total);
      if (bags >= 20) { lines.push({ product_id: this.prod[key], bags: Math.floor(bags / 10) * 10 }); total += Math.floor(bags / 10) * 10; }
    }
    if (!lines.length) return;
    const ship = await this.try("ship truck", "owner", () => this.one(
      "select public.ship_to_branch($1, $2, 'KDM 000D', 'Kevin Truck (demo)', '+254755500113', $3, 129, $4, 'Weekly truck (demo)') id",
      [this.mill, this.sales, `WB-DEMO-${this.r(1000, 9999)}`, JSON.stringify(lines)]));
    if (!ship) return;
    const sh = await this.one("select receipt_id from public.shipments where id = $1", [ship.id]);
    if (sh?.receipt_id) this.receiptQueue.push({ day: k - 4, receipt: sh.receipt_id });
  }

  customerFor(branch) {
    const list = this.customers[branch === this.sales ? SALES_CODE : MILL_CODE];
    // the first customers order more often
    return list[Math.min(list.length - 1, Math.floor(this.rand() * this.rand() * list.length * 1.3))];
  }

  async inStock(branch) {
    await this.as("owner"); // the stock views show only what the logged-in user may see
    const rows = await this.q("select product_id, available_bags from public.stock_available where branch_id = $1", [branch]);
    await this.admin();
    const have = Object.fromEntries(rows.map((r) => [r.product_id, Number(r.available_bags)]));
    this.have = Object.fromEntries(Object.keys(this.prod).map((k) => [k, have[this.prod[k]] ?? 0]));
    this.available = Object.keys(this.prod).filter((k) => this.have[k] >= 40);
  }

  orderLines(branch, big = false) {
    const keys = this.available?.length ? this.available : Object.keys(this.prod);
    const n = this.chance(0.35) ? 2 : 1;
    const lines = [];
    for (let i = 0; i < n; i++) {
      const key = this.pick(keys);
      if (lines.some((l) => l.key === key)) continue;
      const bags = Math.min(big ? this.r(4, 12) * 5 : this.r(1, 8) * 5, Math.floor(((this.have?.[key] ?? 1000) - 15) / 5) * 5);
      if (bags <= 0) continue;
      if (this.have) this.have[key] -= bags;
      lines.push({ key, product_id: this.prod[key], bags });
    }
    if (!lines.length) lines.push({ product_id: this.prod[keys[0]], bags: 5 });
    return lines.map(({ product_id, bags }) => ({ product_id, bags }));
  }

  /** A customer order: created, confirmed, loaded the next working day (unless `state` keeps it new). */
  async newOrder(k, branch, who, state = "go", customer = null) {
    const cu = customer ?? this.customerFor(branch);
    if (!cu) return null;
    return this.try("order", who, async () => {
      const id = (await this.one("select public.create_order($1, $2, 'whatsapp', $3, $4) id",
        [branch, cu.id, JSON.stringify(this.orderLines(branch, cu.kind !== "late")), this.chance(0.3) ? this.pick(["Deliver before noon", "Call on arrival", "Same as last time"]) : null])).id;
      if (state === "go") {
        await this.c.query("select public.confirm_order($1)", [id]);
        this.pendingDispatch.push({ order: id, ready: k - 1, branch, customer: cu });
      }
      return id;
    });
  }

  schedulePayment(k, o, inv) {
    const total = Number(inv.total_minor);
    const method = o.branch === this.sales ? this.pick(["mobile_money", "mobile_money", "cash", "bank"]) : this.pick(["mobile_money", "bank"]);
    const kind = o.customer.kind;
    if (kind === "good") this.payQueue.push({ day: k - this.r(0, 6), customer: o.customer.id, invoice: inv.id, amount: total, method, branch: o.branch });
    else if (kind === "slow") {
      const first = Math.round(total * 0.5 / 100) * 100;
      this.payQueue.push({ day: k - this.r(8, 16), customer: o.customer.id, invoice: inv.id, amount: first, method, branch: o.branch });
      this.payQueue.push({ day: k - this.r(25, 40), customer: o.customer.id, invoice: inv.id, amount: total - first, method, branch: o.branch });
    } else if (this.chance(0.4)) {
      this.payQueue.push({ day: k - this.r(20, 45), customer: o.customer.id, invoice: inv.id, amount: Math.round(total * 0.3 / 100) * 100, method, branch: o.branch });
    }
  }

  async salesAfternoon(k, dow) {
    const salesOpen = dow !== 5 || k === 0;
    // payments that fall due today
    for (const p of this.payQueue.filter((x) => x.day === k)) {
      await this.try("payment", p.branch === this.sales ? "sales_clerk" : "owner", () => this.q("select public.record_payment($1, $2, $3, $4, $5, null)",
        [p.customer, p.amount, p.method, p.invoice, p.method === "cash" ? null : `DEMO-TX-${this.r(100000, 999999)}`]));
    }
    this.payQueue = this.payQueue.filter((x) => x.day !== k);

    await this.inStock(this.sales);
    if (salesOpen) {
      // counter sales: walk-ins pay cash, known customers often by mobile money
      const n = this.r(2, 5);
      for (let i = 0; i < n; i++) {
        const known = this.chance(0.35) ? this.customerFor(this.sales) : null;
        const lines = [{ product_id: this.prod[this.pick(this.available.length ? this.available : Object.keys(this.prod))], bags: this.r(1, 6) }];
        await this.try("counter sale", "sales_clerk", () => this.q("select public.post_counter_sale($1, $2, $3, $4, $5)",
          [this.sales, JSON.stringify(lines), known?.id ?? null, known ? "mobile_money" : "cash", known ? `DEMO-TX-${this.r(100000, 999999)}` : null]));
      }
    }
    if (dow !== 0 && this.chance(0.6)) {
      await this.try("counter sale (mill)", "owner", () => this.q("select public.post_counter_sale($1, $2, null, $3, null)",
        [this.mill, JSON.stringify([{ product_id: this.prod[this.pick(Object.keys(this.prod))], bags: this.r(2, 10) }]), this.pick(["cash", "mobile_money"])]));
    }

    // quotes: written every few days, some become orders, some are cancelled, the rest stay open
    for (const qu of this.quoteQueue.filter((x) => x.day === k)) {
      if (qu.action === "convert") {
        const id = await this.try("convert quote", "sales_clerk", () => this.one("select public.convert_quote($1) id", [qu.quote]));
        if (id) {
          const ok = await this.try("confirm quote order", "sales_clerk", () => this.q("select public.confirm_order($1)", [id.id]));
          if (ok) this.pendingDispatch.push({ order: id.id, ready: k - 1, branch: this.sales, customer: qu.customer });
          else await this.try("cancel quote order", "sales_clerk", () => this.q("select public.cancel_order($1)", [id.id]));
        }
      } else {
        await this.try("cancel quote", "sales_clerk", () => this.q("select public.cancel_quote($1)", [qu.quote]));
      }
    }
    if (salesOpen && (k % 4 === 0)) {
      const toLead = this.chance(0.4) && this.leads.length;
      const cu = toLead ? { id: this.pick(this.leads), kind: "good" } : this.customerFor(this.sales);
      const qu = await this.try("quote", "sales_clerk", () => this.one("select public.create_quote($1, $2, $3, public.local_today() + 14, $4) id",
        [this.sales, cu.id, JSON.stringify(this.orderLines(this.sales, true)), "Prices valid for two weeks (demo)"]));
      if (qu) {
        const roll = this.rand();
        if (k > 3 && roll < 0.45) this.quoteQueue.push({ day: k - this.r(1, 3), quote: qu.id, action: "convert", customer: cu });
        else if (k > 3 && roll < 0.6) this.quoteQueue.push({ day: k - this.r(2, 5), quote: qu.id, action: "cancel" });
      }
    }

    // CRM: calls and visits with follow-up dates
    if (salesOpen && this.chance(0.5)) {
      const pool = [...this.leads, ...this.customers[SALES_CODE].map((x) => x.id)];
      const kind = this.pick(["call", "whatsapp", "visit", "call"]);
      const follow = this.chance(0.6) ? this.r(1, 7) : null;
      await this.try("contact", "sales_clerk", () => this.q("select public.log_customer_contact($1, $2, $3, $4, case when $5::int is null then null else public.local_today() + $5::int end)",
        [this.pick(pool), kind, null, this.pick(["Asked for prices", "Wants a bigger order next month", "Happy with the last delivery", "Compares with imported feed", "Will pay on Saturday"]), follow]));
    }

    // a complaint about a lot, once
    if (k === Math.round(this.days * 0.5)) {
      await this.try("complaint", "sales_clerk", async () => {
        const got = await this.one(
          `select o.customer_id, fl.id lot, fl.product_id from public.dispatch_lines dl
             join public.dispatches d on d.id = dl.dispatch_id join public.orders o on o.id = d.order_id
             join public.finished_lots fl on fl.id = dl.lot_id join public.customers cu on cu.id = o.customer_id
            where d.branch_id = $1 and not cu.is_walk_in order by d.created_at desc limit 1`, [this.sales]);
        await this.c.query("select public.create_complaint($1, $2, $3, 'damaged_bag', 'Three bags torn when unloaded (demo)')", [got.customer_id, got.product_id, got.lot]);
      });
    }

    // expenses
    for (const [list, code, who] of [[SALES_EXPENSES, SALES_CODE, "sales_clerk"], [MILL_EXPENSES, MILL_CODE, "owner"]]) {
      for (const [cat, desc, [lo, hi], every] of list) {
        if ((k + cat.length) % every !== 0) continue;
        await this.try("expense", who, () => this.q("insert into public.expenses (branch_id, category, description, amount_minor, currency) values ($1, $2, $3, $4, $5)",
          [this.br[code], cat, desc, Math.round(this.r(lo, hi) / 100) * 100, code === SALES_CODE ? "USD" : "KES"]));
      }
    }
    if (k % 30 === 5) {
      await this.try("rent", "owner", () => this.q("insert into public.expenses (branch_id, category, description, amount_minor, currency) values ($1, 'Rent', 'Shop rent (demo)', 90000, 'USD')", [this.sales]));
    }
  }

  // ---- things that only make sense on the last day ----
  async today() {
    // a truck waiting at the gate and an open lead follow-up for this morning's report
    await this.intake("maize", 1, { pending: true });
    await this.try("planned expenses", "owner", async () => {
      await this.c.query("select public.add_planned_expense($1, public.local_today() + 6, 90000, 'Shop rent (demo)')", [this.sales]);
      await this.c.query("select public.add_planned_expense($1, public.local_today() + 12, 45000, 'Truck service (demo)')", [this.sales]);
      await this.c.query("select public.add_planned_expense($1, public.local_today() + 9, 4200000, 'Electricity (demo)')", [this.mill]);
    });
    await this.try("sales targets", "owner", async () => {
      const month = (await this.one("select date_trunc('month', public.local_today())::date m")).m;
      await this.c.query("select public.set_sales_target($1, $2, null, 6000000)", [this.sales, month]);
      await this.c.query("select public.set_sales_target($1, $2, $3, 3500000)", [this.sales, month, this.staff.sales_clerk]);
      await this.c.query("select public.set_sales_target($1, $2, null, 450000000)", [this.mill, month]);
    });
    await this.try("credit limits", "owner", async () => {
      for (const [id, limit] of this.limits) await this.c.query("update public.customers set credit_limit_minor = $2 where id = $1", [id, limit]);
    });
    for (const id of this.leads.slice(0, 2)) {
      await this.try("follow-up", "sales_clerk", () => this.q("select public.log_customer_contact($1, 'call', null, 'Call back about a trial order (demo)', public.local_today())", [id]));
    }
  }
}
