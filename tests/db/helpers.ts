import pg from "pg";

export const DB_URL = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:54322/henix_test";

/** Runs fn inside one transaction that is always rolled back. */
export async function inTx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const pool = getPool();
  const c = await pool.connect();
  try {
    await c.query("begin");
    return await fn(c);
  } finally {
    await c.query("rollback");
    c.release();
  }
}

let pool: pg.Pool | null = null;
export function getPool() {
  pool ??= new pg.Pool({ connectionString: DB_URL, max: 4 });
  return pool;
}

/** Act as a logged-in user (like PostgREST does): role authenticated + JWT claims. */
export async function as(c: pg.PoolClient, userId: string | null) {
  await c.query("reset role");
  if (userId === null) {
    await c.query(`select set_config('request.jwt.claims', '{"role":"anon"}', true)`);
    await c.query("set local role anon");
    return;
  }
  await c.query(`select set_config('request.jwt.claims', $1, true)`, [
    JSON.stringify({ sub: userId, role: "authenticated" }),
  ]);
  await c.query("set local role authenticated");
}

export async function asService(c: pg.PoolClient) {
  await c.query("reset role");
  await c.query(`select set_config('request.jwt.claims', '{"role":"service_role"}', true)`);
  await c.query("set local role service_role");
}

export async function asAdmin(c: pg.PoolClient) {
  await c.query("reset role");
  await c.query(`select set_config('request.jwt.claims', '', true)`);
}

/** Run a statement in a savepoint and return the error message (or null if it worked). */
export async function errorOf(c: pg.PoolClient, sql: string, params: unknown[] = []): Promise<string | null> {
  await c.query("savepoint s");
  try {
    await c.query(sql, params);
    await c.query("release savepoint s");
    return null;
  } catch (e) {
    await c.query("rollback to savepoint s");
    return (e as Error).message;
  }
}

export async function one<T = Record<string, unknown>>(c: pg.PoolClient, sql: string, params: unknown[] = []) {
  const r = await c.query(sql, params);
  return r.rows[0] as T;
}
export async function all<T = Record<string, unknown>>(c: pg.PoolClient, sql: string, params: unknown[] = []) {
  const r = await c.query(sql, params);
  return r.rows as T[];
}
