// The access rules as data. If a migration changes who may read or write what, these tests fail
// until the snapshot files are updated on purpose (npx vitest -u) and the change is reviewed.
import { describe, expect, it } from "vitest";
import { all, inTx } from "./helpers";

// tables that legitimately carry no branch_id (CLAUDE.md rule 3 allows branches and products;
// the rest are global catalogues or internal bookkeeping without customer or money data)
const NO_BRANCH = new Set(["branches", "products", "materials", "profiles", "rate_limit_hits", "request_keys", "audit_log", "doc_numbers", "profile_permissions", "companies"]); // ticks belong to a person, who is tied to a branch through profiles

describe("access matrix", () => {
  it("every table in public has row level security switched on", () =>
    inTx(async (c) => {
      const off = await all<{ t: string }>(c, `select c.relname t from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r','p') and not c.relrowsecurity order by 1`);
      expect(off.map((r) => r.t)).toEqual([]);
    }));

  it("anon holds no privilege on any table, view or function in public", () =>
    inTx(async (c) => {
      const rel = await all<{ t: string }>(c, `select table_name t from information_schema.role_table_grants
        where grantee in ('anon','PUBLIC') and table_schema = 'public' order by 1`);
      expect(rel.map((r) => r.t)).toEqual([]);
      const fn = await all<{ f: string }>(c, `select p.oid::regprocedure::text f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and (has_function_privilege('anon', p.oid, 'execute')) order by 1`);
      expect(fn.map((r) => r.f)).toEqual([]);
    }));

  it("every security definer function pins its search_path", () =>
    inTx(async (c) => {
      const loose = await all<{ f: string }>(c, `select p.oid::regprocedure::text f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.prosecdef and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) s where s like 'search_path=%') order by 1`);
      expect(loose.map((r) => r.f)).toEqual([]);
    }));

  it("every table with business data carries branch_id", () =>
    inTx(async (c) => {
      const t = await all<{ t: string }>(c, `select c.relname t from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r' and not exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'branch_id' and not a.attisdropped) order by 1`);
      expect(t.map((r) => r.t).filter((x) => !NO_BRANCH.has(x))).toEqual([]);
    }));

  it("policies match the reviewed snapshot", () =>
    inTx(async (c) => {
      const p = await all<{ l: string }>(c, `select format('%s | %s | %s | %s | using: %s | check: %s', tablename, policyname, cmd, array_to_string(roles, ','),
        coalesce(regexp_replace(qual, '\\s+', ' ', 'g'), '-'), coalesce(regexp_replace(with_check, '\\s+', ' ', 'g'), '-')) l
        from pg_policies where schemaname = 'public' order by tablename collate "C", policyname collate "C"`);
      await expect(p.map((r) => r.l).join("\n") + "\n").toMatchFileSnapshot("./access-snapshot/policies.txt");
    }));

  it("table grants and executable functions for signed-in users match the reviewed snapshot", () =>
    inTx(async (c) => {
      const g = await all<{ l: string }>(c, `select table_name || ': ' || string_agg(privilege_type, ',' order by privilege_type) l
        from information_schema.role_table_grants where grantee = 'authenticated' and table_schema = 'public' group by table_name order by table_name collate "C"`);
      const f = await all<{ l: string }>(c, `select p.oid::regprocedure::text || case when p.prosecdef then ' [definer]' else '' end l
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute') order by p.oid::regprocedure::text collate "C"`);
      await expect(g.map((r) => r.l).join("\n") + "\n").toMatchFileSnapshot("./access-snapshot/table-grants.txt");
      await expect(f.map((r) => r.l).join("\n") + "\n").toMatchFileSnapshot("./access-snapshot/functions.txt");
    }));
});
