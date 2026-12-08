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
  { href: "/money?tab=invoices", key: "money.invoices", roles: ["owner", "sales_clerk"], perm: "invoices" },
  { href: "/money?tab=payments", key: "money.payments", roles: ["owner", "sales_clerk"], perm: "payments" },
  { href: "/money?tab=expenses", key: "money.expenses", roles: ["owner", "sales_clerk"], perm: "expenses" },
  { href: "/reports", key: "menu.reports", roles: ["owner"], perm: "reports" },
  { href: "/products", key: "menu.products", roles: ["owner"] },
  { href: "/service", key: "menu.service", roles: ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator", "hr", "mechanic"] },
  { href: "/routines", key: "menu.routines", roles: ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator", "hr", "mechanic"] },
  { href: "/log", key: "menu.log", roles: ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator", "hr", "mechanic"] },
  { href: "/me", key: "menu.me", roles: ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator", "hr", "mechanic"] },
  { href: "/hr", key: "menu.hr", roles: ["owner", "hr"] },
  { href: "/hr/pay", key: "menu.hr_pay", roles: ["owner", "hr"], perm: "payroll" },
  { href: "/staff", key: "menu.staff", roles: ["owner", "hr"] },
  { href: "/users", key: "menu.users", roles: ["owner"] },
  { href: "/settings", key: "menu.settings", roles: ["owner"] },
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
  { href: "/deliveries", key: "menu.deliveries", roles: ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator"] },
  { href: "/mill/cargo", key: "menu.mill_cargo", roles: ["owner", "storekeeper"], perm: "mill" },
  { href: "/mill/trace", key: "menu.mill_trace", roles: ["owner", "storekeeper", "production_operator"], perm: "mill" },
  { href: "/mill/center", key: "menu.mill_center", roles: ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator", "hr", "mechanic"] },
  { href: "/mill/board", key: "menu.mill_board", roles: ["owner", "storekeeper", "production_operator", "gate_clerk", "hr", "mechanic"], perm: "mill" },
  { href: "/mill/notices", key: "menu.mill_notices", roles: ["owner", "storekeeper", "production_operator", "hr", "mechanic"] },
  // selling in Kenya: the same sales screens as Mogadishu, in KES
  { href: "/counter", key: "menu.counter", roles: ["owner", "sales_clerk"] },
  { href: "/orders", key: "menu.orders", roles: ["owner", "sales_clerk", "storekeeper"], perm: "orders" },
  { href: "/webshop", key: "menu.shop", roles: ["owner", "sales_clerk"] },
  { href: "/links", key: "menu.links", roles: ["owner", "sales_clerk"] },
  { href: "/customers", key: "menu.customers", roles: ["owner", "sales_clerk"], perm: "customer_balances" },
  { href: "/money?tab=invoices", key: "money.invoices", roles: ["owner", "sales_clerk"], perm: "invoices" },
  { href: "/money?tab=payments", key: "money.payments", roles: ["owner", "sales_clerk"], perm: "payments" },
  { href: "/money?tab=expenses", key: "money.expenses", roles: ["owner", "sales_clerk"], perm: "expenses" },
  { href: "/reports", key: "menu.reports", roles: ["owner"], perm: "reports" },
  { href: "/products", key: "menu.products", roles: ["owner"] },
  { href: "/service", key: "menu.service", roles: ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator", "hr", "mechanic"] },
  { href: "/jobs", key: "menu.jobs", roles: ["owner", "storekeeper", "production_operator", "mechanic"] },
  { href: "/waste", key: "menu.waste", roles: ["owner", "storekeeper", "production_operator"], perm: "stock" },
  { href: "/routines", key: "menu.routines", roles: ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator", "hr", "mechanic"] },
  { href: "/log", key: "menu.log", roles: ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator", "hr", "mechanic"] },
  { href: "/me", key: "menu.me", roles: ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator", "hr", "mechanic"] },
  { href: "/hr", key: "menu.hr", roles: ["owner", "hr"] },
  { href: "/hr/pay", key: "menu.hr_pay", roles: ["owner", "hr"], perm: "payroll" },
  { href: "/staff", key: "menu.staff", roles: ["owner", "hr"] },
  { href: "/users", key: "menu.users", roles: ["owner"] },
  { href: "/settings", key: "menu.settings", roles: ["owner"] },
  { href: "/changes", key: "menu.changes", roles: ["owner"] },
];

/** How each module is shown on the home screen: group, icon and one line on what it does. */
export const GROUPS = ["Sell", "Stock", "Mill", "Ops", "Money", "People", "Admin"] as const;
type Meta = { group: (typeof GROUPS)[number]; icon: string; desc: string };
export const META: Record<string, Meta> = {
  "/overview": { group: "Money", icon: "📊", desc: "Sales, money in and best sellers on one screen" },
  "/counter": { group: "Sell", icon: "🧾", desc: "Sell at the counter, print the receipt at once" },
  "/orders": { group: "Sell", icon: "📦", desc: "Every order from link, WhatsApp, web shop and counter" },
  "/webshop": { group: "Sell", icon: "🛒", desc: "Your shop link, QR code and A4 poster" },
  "/links": { group: "Sell", icon: "🔗", desc: "Private order links customers open on WhatsApp" },
  "/customers": { group: "Sell", icon: "👥", desc: "Customers, credit limits and what they owe" },
  "/import": { group: "Stock", icon: "📥", desc: "Upload the truck's loading sheet, check, then post" },
  "/receipts": { group: "Stock", icon: "🚚", desc: "Trucks received and trucks on the way" },
  "/stock": { group: "Stock", icon: "🏬", desc: "Bags in store per product and lot, low-stock warnings" },
  "/stock/count": { group: "Stock", icon: "✅", desc: "Count the store and post the difference" },
  "/mill/center": { group: "Ops", icon: "▦", desc: "Every screen of the mill in coloured blocks per department" },
  "/mill/board": { group: "Ops", icon: "📺", desc: "Morning meeting on the TV: safety days, production, areas, waste, the week" },
  "/mill/notices": { group: "Ops", icon: "📣", desc: "Important messages for everyone and areas locked for work" },
  "/mill/trace": { group: "Stock", icon: "🔎", desc: "Follow a lot back to batch, raw material and supplier" },
  "/money?tab=invoices": { group: "Money", icon: "📄", desc: "Invoices, corrections and what is still open" },
  "/money?tab=payments": { group: "Money", icon: "💵", desc: "Cash, bank and mobile money received" },
  "/money?tab=expenses": { group: "Money", icon: "🧮", desc: "Fuel, rent, wages and other costs with receipts" },
  "/reports": { group: "Money", icon: "📈", desc: "Monthly sales, stock and profit, to Excel or PDF" },
  "/products": { group: "Admin", icon: "🏷️", desc: "Products, bag sizes and prices per branch" },
  "/me": { group: "People", icon: "🙋", desc: "My leave, shifts, check-in and payslips" },
  "/hr": { group: "People", icon: "🗓️", desc: "Leave to decide, today's attendance, shifts" },
  "/hr/pay": { group: "People", icon: "💳", desc: "Agreed pay, monthly payslips, export" },
  "/staff": { group: "People", icon: "🪪", desc: "Staff register with staff numbers" },
  "/users": { group: "Admin", icon: "🔐", desc: "Logins, invites, accountant ticks, WhatsApp numbers" },
  "/settings": { group: "Admin", icon: "⚙️", desc: "Branch name, address, email, phone and the WhatsApp number of the shop" },
  "/changes": { group: "Admin", icon: "🕘", desc: "Who changed what and when" },
  "/service": { group: "Ops", icon: "🚨", desc: "Something broken? Machine, vehicle, building, power or spilled material" },
  "/jobs": { group: "Ops", icon: "🛠️", desc: "Mechanics and electricians: my jobs and open faults" },
  "/waste": { group: "Ops", icon: "🗑️", desc: "Bags or material lost: cause, quality class, value lost" },
  "/routines": { group: "Ops", icon: "☑️", desc: "Daily checks per department, ticked with a staff number" },
  "/deliveries": { group: "Sell", icon: "🚐", desc: "Own trucks: plan runs, drop orders, proof of delivery" },
  "/log": { group: "Ops", icon: "📓", desc: "What happened today, read by managers every morning" },
  "/mill/intake": { group: "Mill", icon: "⚖️", desc: "Gate: weigh and accept raw material deliveries" },
  "/mill/suppliers": { group: "Mill", icon: "🤝", desc: "Suppliers, prices, what we owe and statements" },
  "/mill/raw-store": { group: "Mill", icon: "🌾", desc: "Raw material in kg, oldest delivery first" },
  "/mill/recipes": { group: "Mill", icon: "📋", desc: "Formulas in kg per tonne, versioned" },
  "/mill/production": { group: "Mill", icon: "🏭", desc: "Batches: raw material in, bags out" },
  "/mill/machines": { group: "Mill", icon: "🔧", desc: "Faults, work orders, service and downtime" },
  "/mill/stock": { group: "Mill", icon: "🏬", desc: "Finished bags at the mill, per lot" },
  "/mill/cargo": { group: "Mill", icon: "🚛", desc: "Load a truck to Mogadishu, loading sheet made for you" },
};

/** Hidden when the owner switches the HR module off for a branch. The staff register stays. */
export const HR_ONLY = ["/hr", "/hr/pay", "/me"];

export function menuFor(me: Me): Item[] {
  const list = me.branch.kind === "mill" ? MILL_MENU : MENU;
  const hrOff = me.branch.hr_enabled === false;
  return list
    .filter((m) => !(hrOff && HR_ONLY.includes(m.href)))
    .filter((m) => m.roles.includes(me.role) || (me.role === "accountant" && m.perm && me.permissions.includes(m.perm)));
}

/** Can this user open the money screen tab? */
export const moneyTabs = (me: Me) => ({
  invoices: me.role !== "accountant" || me.permissions.includes("invoices"),
  payments: me.role !== "accountant" || me.permissions.includes("payments"),
  expenses: me.role !== "accountant" || me.permissions.includes("expenses"),
});
