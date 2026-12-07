import type { DictKey } from "./i18n";
import type { Me, Permission, Role } from "./session";

type Item = { href: string; key: DictKey; roles: Role[]; perm?: Permission; mill?: boolean };

// The home menu. Each role sees its own tiles; the accountant sees the ticked areas only.
export const MENU: Item[] = [
  { href: "/overview", key: "menu.overview", roles: ["owner"] },
  { href: "/counter", key: "menu.counter", roles: ["owner", "sales_clerk"] },
  { href: "/orders", key: "menu.orders", roles: ["owner", "sales_clerk", "storekeeper"], perm: "orders" },
  { href: "/webshop", key: "menu.shop", roles: ["owner", "sales_clerk"] },
  { href: "/links", key: "menu.links", roles: ["owner", "sales_clerk"] },
  { href: "/customers", key: "menu.customers", roles: ["owner", "sales_clerk"], perm: "customer_balances" },
  { href: "/import", key: "menu.import", roles: ["owner", "storekeeper"] },
  { href: "/receipts", key: "menu.receipts", roles: ["owner", "storekeeper"], perm: "stock" },
  { href: "/stock", key: "menu.stock", roles: ["owner", "storekeeper", "sales_clerk"], perm: "stock" },
  { href: "/stock/count", key: "menu.count", roles: ["owner", "storekeeper"] },
  { href: "/mill/trace", key: "menu.mill_trace", roles: ["owner", "storekeeper"] },
  { href: "/money?tab=invoices", key: "money.invoices", roles: ["owner", "sales_clerk"], perm: "invoices" },
  { href: "/money?tab=payments", key: "money.payments", roles: ["owner", "sales_clerk"], perm: "payments" },
  { href: "/money?tab=expenses", key: "money.expenses", roles: ["owner", "sales_clerk"], perm: "expenses" },
  { href: "/reports", key: "menu.reports", roles: ["owner"], perm: "reports" },
  { href: "/products", key: "menu.products", roles: ["owner"] },
  { href: "/me", key: "menu.me", roles: ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator", "hr"] },
  { href: "/hr", key: "menu.hr", roles: ["owner", "hr"] },
  { href: "/hr/pay", key: "menu.hr_pay", roles: ["owner", "hr"], perm: "payroll" },
  { href: "/staff", key: "menu.staff", roles: ["owner", "hr"] },
  { href: "/users", key: "menu.users", roles: ["owner"] },
  { href: "/changes", key: "menu.changes", roles: ["owner"] },
];

// Tiles of a mill branch (Ngong).
export const MILL_MENU: Item[] = [
  { href: "/mill/intake", key: "menu.mill_intake", roles: ["owner", "storekeeper", "gate_clerk"], perm: "mill" },
  { href: "/mill/suppliers", key: "menu.mill_suppliers", roles: ["owner", "storekeeper", "gate_clerk"], perm: "mill" },
  { href: "/mill/raw-store", key: "menu.mill_raw", roles: ["owner", "storekeeper", "production_operator", "gate_clerk"], perm: "mill" },
  { href: "/mill/recipes", key: "menu.mill_recipes", roles: ["owner", "storekeeper", "production_operator"] },
  { href: "/mill/production", key: "menu.mill_production", roles: ["owner", "storekeeper", "production_operator"], perm: "mill" },
  { href: "/mill/machines", key: "menu.mill_machines", roles: ["owner", "storekeeper", "production_operator", "gate_clerk", "hr"], perm: "mill" },
  { href: "/mill/stock", key: "menu.mill_stock", roles: ["owner", "storekeeper", "production_operator"], perm: "mill" },
  { href: "/mill/cargo", key: "menu.mill_cargo", roles: ["owner", "storekeeper"], perm: "mill" },
  { href: "/mill/trace", key: "menu.mill_trace", roles: ["owner", "storekeeper", "production_operator"], perm: "mill" },
  // selling in Kenya: the same sales screens as Mogadishu, in KES
  { href: "/counter", key: "menu.counter", roles: ["owner", "sales_clerk"] },
  { href: "/orders", key: "menu.orders", roles: ["owner", "sales_clerk", "storekeeper"], perm: "orders" },
  { href: "/links", key: "menu.links", roles: ["owner", "sales_clerk"] },
  { href: "/customers", key: "menu.customers", roles: ["owner", "sales_clerk"], perm: "customer_balances" },
  { href: "/money?tab=invoices", key: "money.invoices", roles: ["owner", "sales_clerk"], perm: "invoices" },
  { href: "/money?tab=payments", key: "money.payments", roles: ["owner", "sales_clerk"], perm: "payments" },
  { href: "/money?tab=expenses", key: "money.expenses", roles: ["owner", "sales_clerk"], perm: "expenses" },
  { href: "/reports", key: "menu.reports", roles: ["owner"], perm: "reports" },
  { href: "/products", key: "menu.products", roles: ["owner"] },
  { href: "/me", key: "menu.me", roles: ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator", "hr"] },
  { href: "/hr", key: "menu.hr", roles: ["owner", "hr"] },
  { href: "/hr/pay", key: "menu.hr_pay", roles: ["owner", "hr"], perm: "payroll" },
  { href: "/staff", key: "menu.staff", roles: ["owner", "hr"] },
  { href: "/users", key: "menu.users", roles: ["owner"] },
  { href: "/changes", key: "menu.changes", roles: ["owner"] },
];

export function menuFor(me: Me): Item[] {
  const list = me.branch.kind === "mill" ? MILL_MENU : MENU;
  return list.filter((m) => m.roles.includes(me.role) || (me.role === "accountant" && m.perm && me.permissions.includes(m.perm)));
}

/** Can this user open the money screen tab? */
export const moneyTabs = (me: Me) => ({
  invoices: me.role !== "accountant" || me.permissions.includes("invoices"),
  payments: me.role !== "accountant" || me.permissions.includes("payments"),
  expenses: me.role !== "accountant" || me.permissions.includes("expenses"),
});
