import { describe, expect, it } from "vitest";
import type pg from "pg";
import { as, asAdmin, errorOf, inTx, one } from "./helpers";
import { makeWorld, user } from "./world";

async function hr(c: pg.PoolClient) {
  const w = await makeWorld(c);
  await asAdmin(c);
  const hrUser = await user(c, { role: "hr", branch: w.mog, name: "HR MOG" });
  const payAcct = await user(c, { role: "accountant", branch: w.mog, name: "Payroll accountant", perms: ["payroll"] });
  const annual = (await one<{ id: string }>(c, "insert into leave_types (branch_id, name, days_per_year) values ($1,'Annual',21) returning id", [w.mog])).id;
  const thrAnnual = (await one<{ id: string }>(c, "insert into leave_types (branch_id, name, days_per_year) values ($1,'Annual',21) returning id", [w.thr])).id;
  return { ...w, hrUser, payAcct, annual, thrAnnual };
}
type H = Awaited<ReturnType<typeof hr>>;

async function pay(c: pg.PoolClient, h: H, staff: string, gross = 30000, ded = 2000) {
  await as(c, h.hrUser.id);
  return (await one<{ id: string }>(c, "select record_salary_payment($1,'2026-11-01','2026-11-30',$2,$3,'cash') as id", [staff, gross, ded])).id;
}

describe("HR leave", () => {
  it("staff ask for their own leave, HR decides, the balance counts working days", async () => {
    await inTx(async (c) => {
      const h = await hr(c);
      await as(c, h.clerk.id);
      // Mon 7 Dec to Sat 12 Dec 2026 = 6 working days; Sunday 13 is not counted
      const r = (await one<{ id: string }>(c, "select request_leave($1,'2026-12-07','2026-12-13','Family') as id", [h.annual])).id;
      expect(await errorOf(c, "select request_leave($1,'2026-12-10','2026-12-11')", [h.annual])).toMatch(/overlap/);
      expect(await errorOf(c, "select request_leave($1,'2026-12-20','2026-12-21',null,$2)", [h.annual, h.clerk2.staffId])).toMatch(/not allowed/);
      expect(await errorOf(c, "select decide_leave($1, true)", [r])).toMatch(/not allowed/);
      expect(await errorOf(c, "update leave_requests set status='approved' where id=$1", [r])).toMatch(/permission denied/);
      await as(c, h.hrUser.id);
      await c.query("select decide_leave($1, true, 'Enjoy')", [r]);
      expect(await errorOf(c, "select decide_leave($1, false)", [r])).toMatch(/already approved/);
      await as(c, h.clerk.id);
      const b = await one<{ days_taken: string; days_left: string }>(c, "select days_taken, days_left from leave_balances where leave_type_id=$1", [h.annual]);
      expect([Number(b.days_taken), Number(b.days_left)]).toEqual([6, 15]);
      expect(await errorOf(c, "select cancel_leave($1)", [r])).toMatch(/not allowed/);
    });
  });

  it("HR of one branch cannot decide or see leave of another branch", async () => {
    await inTx(async (c) => {
      const h = await hr(c);
      await as(c, h.thrClerk.id);
      const r = (await one<{ id: string }>(c, "select request_leave($1,'2026-12-14','2026-12-15') as id", [h.thrAnnual])).id;
      await as(c, h.hrUser.id);
      expect((await c.query("select 1 from leave_requests where id=$1", [r])).rowCount).toBe(0);
      expect(await errorOf(c, "select decide_leave($1, true)", [r])).toMatch(/not allowed/);
    });
  });
});

describe("HR attendance", () => {
  it("staff check themselves in and out once a day; HR can mark anyone absent", async () => {
    await inTx(async (c) => {
      const h = await hr(c);
      await as(c, h.clerk.id);
      await c.query("select check_in()");
      await c.query("select check_in()");
      expect(await errorOf(c, "select check_in($1)", [h.clerk2.staffId])).toMatch(/not allowed/);
      expect(await errorOf(c, "select check_in(null, 'absent')")).toMatch(/not allowed/);
      await c.query("select check_out()");
      expect(await errorOf(c, "select check_out()")).toMatch(/not checked in/);
      await as(c, h.hrUser.id);
      await c.query("select check_in($1, 'absent', 'Sick, called in')", [h.clerk2.staffId]);
      await asAdmin(c);
      const rows = (await c.query("select status from attendance order by status")).rows.map((r) => r.status);
      expect(rows).toEqual(["absent", "present"]);
    });
  });
});

describe("HR pay records", () => {
  it("net is gross minus deductions, numbered, never edited", async () => {
    await inTx(async (c) => {
      const h = await hr(c);
      const id = await pay(c, h, h.clerk.staffId!);
      await asAdmin(c);
      const p = await one<{ number: string; net_minor: string; currency: string }>(c, "select number, net_minor, currency from salary_payments where id=$1", [id]);
      expect(p.number).toMatch(/^SLP-MOG-/);
      expect(Number(p.net_minor)).toBe(28000);
      expect(p.currency).toBe("USD");
      expect(await errorOf(c, "update salary_payments set net_minor=1 where id=$1", [id])).toMatch(/append-only/);
      await as(c, h.hrUser.id);
      expect(await errorOf(c, "select record_salary_payment($1,'2026-11-01','2026-11-30',100,200,'cash')", [h.clerk.staffId])).toMatch(/more than gross/);
      expect(await errorOf(c, "select record_salary_payment($1,'2026-11-01','2026-11-30',100,0,'cash')", [h.hrUser.staffId])).toMatch(/not allowed/);
    });
  });

  it("nobody sees another person's pay or documents", async () => {
    await inTx(async (c) => {
      const h = await hr(c);
      await pay(c, h, h.clerk.staffId!);
      await pay(c, h, h.clerk2.staffId!, 50000, 0);
      await as(c, h.hrUser.id);
      await c.query("insert into salaries (staff_id, branch_id, amount_minor, currency) values ($1,$2,30000,'USD')", [h.clerk.staffId, h.mog]);
      await c.query("insert into staff_documents (staff_id, branch_id, kind, title) values ($1,$2,'contract','Contract')", [h.clerk.staffId, h.mog]);

      // the clerk sees exactly their own payslip, nothing else
      await as(c, h.clerk.id);
      const mine = (await c.query("select staff_id from salary_payments")).rows;
      expect(mine.map((r) => r.staff_id)).toEqual([h.clerk.staffId]);
      for (const t of ["salaries", "current_salaries", "staff_documents"]) expect((await c.query(`select 1 from ${t}`)).rowCount, t).toBe(0);
      expect((await c.query("select 1 from pay_by_month")).rowCount).toBe(1);
      expect(await errorOf(c, "insert into salaries (staff_id, branch_id, amount_minor, currency) values ($1,$2,99999,'USD')", [h.clerk.staffId, h.mog])).toMatch(/row-level security/);

      // other roles and branches
      for (const u of [h.store.id, h.thrClerk.id, h.acctAll.id, h.inactive.id]) {
        await as(c, u);
        for (const t of ["salary_payments", "salaries", "staff_documents"]) expect((await c.query(`select 1 from ${t}`)).rowCount, `${t}`).toBe(0);
      }
      // payroll accountant: payments yes, agreed pay and documents never
      await as(c, h.payAcct.id);
      expect((await c.query("select 1 from salary_payments")).rowCount).toBe(2);
      for (const t of ["salaries", "staff_documents"]) expect((await c.query(`select 1 from ${t}`)).rowCount, t).toBe(0);
      // HR sees the branch
      await as(c, h.hrUser.id);
      expect((await c.query("select 1 from salary_payments")).rowCount).toBe(2);
      expect((await c.query("select 1 from staff_documents")).rowCount).toBe(1);
      await as(c, null);
      expect(await errorOf(c, "select 1 from salary_payments")).toMatch(/permission denied/);
    });
  });
});

describe("HR fixes (0046)", () => {
  it("a document path can be set once, then never changed", async () => {
    await inTx(async (c) => {
      const h = await hr(c);
      await as(c, h.hrUser.id);
      const id = (await one<{ id: string }>(c, "insert into staff_documents (staff_id, kind, title) values ($1,'contract','C') returning id", [h.clerk.staffId])).id;
      await c.query("update staff_documents set storage_path='a/b/c.pdf' where id=$1", [id]);
      expect(await errorOf(c, "update staff_documents set storage_path='x/y/z.pdf' where id=$1", [id])).toMatch(/cannot be changed/);
      expect(await errorOf(c, "update staff_documents set storage_path=null where id=$1", [id])).toMatch(/cannot be changed/);
    });
  });

  it("salary currency and branch follow the staff member", async () => {
    await inTx(async (c) => {
      const h = await hr(c);
      await asAdmin(c);
      const ngoStaff = (await one<{ id: string }>(c, "select id from staff where branch_id=$1 limit 1", [h.ngo])).id;
      expect(await errorOf(c, "insert into salaries (staff_id, branch_id, amount_minor, currency) values ($1,$2,100,'USD')", [ngoStaff, h.mog])).toMatch(/currency must be/);
      await c.query("insert into salaries (staff_id, branch_id, amount_minor, currency) values ($1,$2,100,'KES')", [ngoStaff, h.ngo]);
      expect(await errorOf(c, "insert into salaries (staff_id, branch_id, amount_minor, currency) values ($1,$2,100,'KES')", [h.clerk.staffId, h.mog])).toMatch(/currency must be/);
      expect(await errorOf(c, "insert into salary_payments (staff_id, branch_id, period_from, period_to, gross_minor, deductions_minor, net_minor, currency, method, paid_on) values ($1,$2,'2026-11-01','2026-11-30',10,0,10,'KES','cash','2026-11-30')", [h.clerk.staffId, h.mog])).toMatch(/currency must be/);
    });
  });

  it("pay is capped and cannot be dated in the future", async () => {
    await inTx(async (c) => {
      const h = await hr(c);
      await as(c, h.hrUser.id);
      expect(await errorOf(c, "select record_salary_payment($1,'2026-11-01','2026-11-30',9223372036854775807,0,'cash')", [h.clerk.staffId])).toMatch(/too large/);
      expect(await errorOf(c, "select record_salary_payment($1,'2026-11-01','2026-11-30',1000,0,'cash', current_date + 5)", [h.clerk.staffId])).toMatch(/future/);
      await c.query("select record_salary_payment($1,'2026-11-01','2026-11-30',1000000000,0,'cash', current_date + 1)", [h.clerk.staffId]);
    });
  });

  it("a shift cannot end before it starts", async () => {
    await inTx(async (c) => {
      const h = await hr(c);
      await as(c, h.hrUser.id);
      expect(await errorOf(c, "insert into shifts (staff_id, date, starts_at, ends_at) values ($1,'2026-12-14','17:00','08:00')", [h.clerk.staffId])).toMatch(/shifts_end_after_start/);
      await c.query("insert into shifts (staff_id, date, starts_at, ends_at) values ($1,'2026-12-14','08:00','17:00')", [h.clerk.staffId]);
    });
  });
});
