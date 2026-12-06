import type { DictKey } from "./i18n";
import type { Me, Permission, Role } from "./session";

type Item = { href: string; key: DictKey; roles: Role[]; perm?: Permission };

// The home menu. Each role sees its own tiles; the accountant sees the ticked areas only.
export const MENU: Item[] = [
  { href: "/overview", key: "menu.overview", roles: ["owner"] },
  { href: "/counter", key: "menu.counter", roles: ["owner", "sales_clerk"] },
  { href: "/orders", key: "menu.orders", roles: ["owner", "sales_clerk", "storekeeper"], perm: "orders" },
  { href: "/links", key: "menu.links", roles: ["owner", "sales_clerk"] },
  { href: "/customers", key: "menu.customers", roles: ["owner", "sales_clerk"], perm: "customer_balances" },
  { href: "/import", key: "menu.import", roles: ["owner", "storekeeper"] },
  { href: "/receipts", key: "menu.receipts", roles: ["owner", "storekeeper"], perm: "stock" },
  { href: "/stock", key: "menu.stock", roles: ["owner", "storekeeper", "sales_clerk"], perm: "stock" },
  { href: "/stock/count", key: "menu.count", roles: ["owner", "storekeeper"] },
  { href: "/money", key: "menu.money", roles: ["owner", "sales_clerk"] },
  { href: "/reports", key: "menu.reports", roles: ["owner"], perm: "reports" },
  { href: "/products", key: "menu.products", roles: ["owner"] },
  { href: "/staff", key: "menu.staff", roles: ["owner"] },
  { href: "/users", key: "menu.users", roles: ["owner"] },
  { href: "/changes", key: "menu.changes", roles: ["owner"] },
];

export function menuFor(me: Me): Item[] {
  return MENU.filter((m) => m.roles.includes(me.role) || (me.role === "accountant" && m.perm && me.permissions.includes(m.perm)))
    .concat(
      me.role === "accountant" && me.permissions.some((p) => ["invoices", "payments", "expenses"].includes(p))
        ? [{ href: "/money", key: "menu.money", roles: [] }]
        : [],
    );
}

/** Can this user open the money screen tab? */
export const moneyTabs = (me: Me) => ({
  invoices: me.role !== "accountant" || me.permissions.includes("invoices"),
  payments: me.role !== "accountant" || me.permissions.includes("payments"),
  expenses: me.role !== "accountant" || me.permissions.includes("expenses"),
});
