import type { DictKey } from "./i18n";
import type { Me, Permission, Role } from "./session";

type Item = { href: string; key: DictKey; roles: Role[]; perm?: Permission; mill?: boolean };

// The home menu. Each role sees its own tiles; the accountant sees the ticked areas only.
// A sales branch only sells: no mill, maintenance, routines or logbook screens in its menu.
export const MENU: Item[] = [
  { href: "/overview", key: "menu.overview", roles: ["owner"] },
  { href: "/inbox", key: "menu.inbox", roles: ["owner", "sales_clerk"] },
  { href: "/counter", key: "menu.counter", roles: ["owner", "sales_clerk"] },
  { href: "/orders", key: "menu.orders", roles: ["owner", "sales_clerk", "storekeeper"], perm: "orders" },
  { href: "/quotes", key: "menu.quotes", roles: ["owner", "sales_clerk"] },
  { href: "/webshop", key: "menu.shop", roles: ["owner", "sales_clerk"] },
  { href: "/links", key: "menu.links", roles: ["owner", "sales_clerk"] },
  { href: "/crm", key: "menu.crm", roles: ["owner", "sales_clerk"] },
  { href: "/crm?tab=call", key: "menu.crm_call", roles: ["owner", "sales_clerk"] },
  { href: "/customers", key: "menu.customers", roles: ["owner", "sales_clerk"], perm: "customer_balances" },
  { href: "/receipts", key: "menu.receipts", roles: ["owner", "storekeeper"], perm: "stock" },
  { href: "/stock", key: "menu.stock", roles: ["owner", "storekeeper", "sales_clerk"], perm: "stock" },
  { href: "/quality", key: "menu.quality", roles: ["owner", "storekeeper"], perm: "stock" },
  { href: "/complaints", key: "menu.complaints", roles: ["owner", "storekeeper", "sales_clerk"] },
  { href: "/money?tab=invoices", key: "money.invoices", roles: ["owner", "sales_clerk"], perm: "invoices" },
  { href: "/money?tab=payments", key: "money.payments", roles: [], perm: "payments" },
  { href: "/money?tab=expenses", key: "money.expenses", roles: ["owner", "sales_clerk"], perm: "expenses" },
  { href: "/reports", key: "menu.reports", roles: ["owner"], perm: "reports" },
  { href: "/morning", key: "menu.morning", roles: ["owner"], perm: "reports" },
  { href: "/products", key: "menu.products", roles: ["owner"] },
  { href: "/price-lists", key: "menu.price_lists", roles: ["owner"] },
  { href: "/me", key: "menu.me", roles: ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator", "hr", "mechanic"] },
  { href: "/hr", key: "menu.hr", roles: ["owner", "hr"] },
  { href: "/hr/pay", key: "menu.hr_pay", roles: ["owner", "hr"], perm: "payroll" },
  { href: "/staff", key: "menu.staff", roles: ["owner", "hr"] },
  { href: "/users", key: "menu.users", roles: ["owner"] },
  { href: "/settings", key: "menu.settings", roles: ["owner"] },
  { href: "/changes", key: "menu.changes", roles: ["owner"] },
];

// Tiles of a mill branch (Nairobi).
export const MILL_MENU: Item[] = [
  { href: "/mill/intake", key: "menu.mill_intake", roles: ["owner", "storekeeper", "gate_clerk"], perm: "mill" },
  { href: "/mill/suppliers", key: "menu.mill_suppliers", roles: ["owner", "storekeeper", "gate_clerk"], perm: "mill" },
  { href: "/mill/raw-store", key: "menu.mill_raw", roles: ["owner", "storekeeper", "production_operator", "gate_clerk"], perm: "mill" },
  { href: "/mill/recipes", key: "menu.mill_recipes", roles: ["owner", "storekeeper", "production_operator"] },
  { href: "/mill/production", key: "menu.mill_production", roles: ["owner", "storekeeper", "production_operator"], perm: "mill" },
  { href: "/mill/plan", key: "menu.mill_plan", roles: ["owner", "storekeeper", "production_operator"], perm: "mill" },
  { href: "/mill/cost", key: "menu.mill_cost", roles: ["owner"], perm: "mill" },
  { href: "/mill/buy", key: "menu.mill_buy", roles: ["owner", "storekeeper"], perm: "mill" },
  { href: "/mill/machines", key: "menu.mill_machines", roles: ["owner", "storekeeper", "production_operator", "gate_clerk", "hr"], perm: "mill" },
  { href: "/mill/stock", key: "menu.mill_stock", roles: ["owner", "storekeeper", "production_operator"], perm: "mill" },
  { href: "/deliveries", key: "menu.deliveries", roles: ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator"] },
  { href: "/mill/cargo", key: "menu.mill_cargo", roles: ["owner", "storekeeper"], perm: "mill" },
  { href: "/mill/trace", key: "menu.mill_trace", roles: ["owner", "storekeeper", "production_operator"], perm: "mill" },
  { href: "/quality", key: "menu.quality", roles: ["owner", "storekeeper", "production_operator", "gate_clerk"], perm: "mill" },
  { href: "/complaints", key: "menu.complaints", roles: ["owner", "storekeeper", "sales_clerk"] },
  { href: "/mill/center", key: "menu.mill_center", roles: ["owner", "storekeeper", "sales_clerk", "gate_clerk", "production_operator", "hr", "mechanic"] },
  { href: "/mill/board", key: "menu.mill_board", roles: ["owner", "storekeeper", "production_operator", "gate_clerk", "hr", "mechanic"], perm: "mill" },
  { href: "/mill/notices", key: "menu.mill_notices", roles: ["owner", "storekeeper", "production_operator", "hr", "mechanic"] },
  // selling in Kenya: the same sales screens as Mogadishu, in KES
  { href: "/inbox", key: "menu.inbox", roles: ["owner", "sales_clerk"] },
  { href: "/counter", key: "menu.counter", roles: ["owner", "sales_clerk"] },
  { href: "/orders", key: "menu.orders", roles: ["owner", "sales_clerk", "storekeeper"], perm: "orders" },
  { href: "/quotes", key: "menu.quotes", roles: ["owner", "sales_clerk"] },
  { href: "/webshop", key: "menu.shop", roles: ["owner", "sales_clerk"] },
  { href: "/links", key: "menu.links", roles: ["owner", "sales_clerk"] },
  { href: "/crm", key: "menu.crm", roles: ["owner", "sales_clerk"] },
  { href: "/crm?tab=call", key: "menu.crm_call", roles: ["owner", "sales_clerk"] },
  { href: "/customers", key: "menu.customers", roles: ["owner", "sales_clerk"], perm: "customer_balances" },
  { href: "/money?tab=invoices", key: "money.invoices", roles: ["owner", "sales_clerk"], perm: "invoices" },
  { href: "/money?tab=payments", key: "money.payments", roles: [], perm: "payments" },
  { href: "/money?tab=expenses", key: "money.expenses", roles: ["owner", "sales_clerk"], perm: "expenses" },
  { href: "/reports", key: "menu.reports", roles: ["owner"], perm: "reports" },
  { href: "/morning", key: "menu.morning", roles: ["owner"], perm: "reports" },
  { href: "/products", key: "menu.products", roles: ["owner"] },
  { href: "/price-lists", key: "menu.price_lists", roles: ["owner"] },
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
  "/overview": { group: "Money", icon: "chart", desc: "Sales, money in and best sellers on one screen" },
  "/inbox": { group: "Sell", icon: "bell", desc: "Every request in one list: web orders, sign-ups, questions, support and email" },
  "/counter": { group: "Sell", icon: "receipt", desc: "Sell and print the receipt at once" },
  "/orders": { group: "Sell", icon: "package", desc: "Every order from link, WhatsApp, web shop and counter" },
  "/webshop": { group: "Sell", icon: "cart", desc: "Your shop link, QR code and A4 poster" },
  "/quotes": { group: "Sell", icon: "invoice", desc: "Price offers for a customer; one tap turns one into an order" },
  "/links": { group: "Sell", icon: "link", desc: "Private order links customers open on WhatsApp" },
  "/crm": { group: "Sell", icon: "handshake", desc: "Customers, leads, sales targets and ready messages to send" },
  "/crm?tab=call": { group: "Sell", icon: "phone", desc: "Whom to call today: due to reorder, owes money, gone quiet" },
  "/customers": { group: "Sell", icon: "users", desc: "Customers, credit limits and what they owe" },
  "/import": { group: "Stock", icon: "upload", desc: "Upload the truck's loading sheet, check, then post" },
  "/receipts": { group: "Stock", icon: "truck", desc: "Trucks received and trucks on the way" },
  "/stock": { group: "Stock", icon: "warehouse", desc: "Bags in store per product and lot, low-stock warnings" },
  "/stock/count": { group: "Stock", icon: "count", desc: "Count the store and post the difference" },
  "/mill/center": { group: "Ops", icon: "grid", desc: "Every screen of the mill in coloured blocks per department" },
  "/mill/board": { group: "Ops", icon: "tv", desc: "Morning meeting on the TV: safety days, production, areas, waste, the week" },
  "/mill/notices": { group: "Ops", icon: "megaphone", desc: "Important messages for everyone and areas locked for work" },
  "/quality": { group: "Stock", icon: "flask", desc: "Lab results, lots on hold and quality limits" },
  "/complaints": { group: "Sell", icon: "megaphone", desc: "Customer complaints per lot, and recalls" },
  "/mill/trace": { group: "Stock", icon: "trace", desc: "Follow a lot back to batch, raw material and supplier" },
  "/money?tab=invoices": { group: "Money", icon: "invoice", desc: "Invoices, corrections and what is still open" },
  "/money?tab=payments": { group: "Money", icon: "cash", desc: "Cash, bank and mobile money received" },
  "/money?tab=expenses": { group: "Money", icon: "calc", desc: "Fuel, rent, wages and other costs with receipts" },
  "/morning": { group: "Money", icon: "trend", desc: "Yesterday in one page: sales, money, who owes, low stock, late orders" },
  "/reports": { group: "Money", icon: "trend", desc: "Monthly sales, stock and profit, to Excel or PDF" },
  "/products": { group: "Admin", icon: "tag", desc: "Products, bag sizes and prices per branch" },
  "/price-lists": { group: "Admin", icon: "tag", desc: "Prices per customer group or zone, volume prices" },
  "/me": { group: "People", icon: "me", desc: "My leave, shifts, check-in and payslips" },
  "/hr": { group: "People", icon: "calendar", desc: "Leave to decide, today's attendance, shifts" },
  "/hr/pay": { group: "People", icon: "wallet", desc: "Agreed pay, monthly payslips, export" },
  "/staff": { group: "People", icon: "id", desc: "Staff register with staff numbers" },
  "/users": { group: "Admin", icon: "key", desc: "Logins, invites, accountant ticks, WhatsApp numbers" },
  "/settings": { group: "Admin", icon: "settings", desc: "Branch name, address, email, phone and the WhatsApp number of the shop" },
  "/changes": { group: "Admin", icon: "history", desc: "Who changed what and when" },
  "/service": { group: "Ops", icon: "siren", desc: "Something broken? Machine, vehicle, building, power or spilled material" },
  "/jobs": { group: "Ops", icon: "wrench", desc: "Mechanics and electricians: my jobs and open faults" },
  "/waste": { group: "Ops", icon: "trash", desc: "Bags or material lost: cause, quality class, value lost" },
  "/routines": { group: "Ops", icon: "checks", desc: "Daily checks per department, ticked with a staff number" },
  "/deliveries": { group: "Sell", icon: "van", desc: "Own trucks: trips by area, driver link, proof of delivery" },
  "/log": { group: "Ops", icon: "notebook", desc: "What happened today, read by managers every morning" },
  "/mill/intake": { group: "Mill", icon: "scale", desc: "Gate: weigh and accept raw material deliveries" },
  "/mill/suppliers": { group: "Mill", icon: "handshake", desc: "Suppliers, prices, what we owe and statements" },
  "/mill/raw-store": { group: "Mill", icon: "wheat", desc: "Raw material in kg, oldest delivery first" },
  "/mill/recipes": { group: "Mill", icon: "recipe", desc: "Formulas in kg per tonne, versioned" },
  "/mill/production": { group: "Mill", icon: "factory", desc: "Batches: raw material in, bags out" },
  "/mill/plan": { group: "Mill", icon: "factory", desc: "Bags to make from open orders and stock levels, raw material short" },
  "/mill/cost": { group: "Mill", icon: "calc", desc: "Raw material cost per bag today against the sales price" },
  "/mill/buy": { group: "Mill", icon: "wheat", desc: "Days of raw material left and what to buy from whom" },
  "/mill/machines": { group: "Mill", icon: "cog", desc: "Faults, work orders, service and downtime" },
  "/mill/stock": { group: "Mill", icon: "warehouse", desc: "Finished bags at the mill, per lot" },
  "/mill/cargo": { group: "Mill", icon: "truck", desc: "Load a truck to Mogadishu, loading sheet made for you" },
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
  // cash forecast: the owner, or an accountant with the reports tick
  forecast: me.role === "owner" || (me.role === "accountant" && me.permissions.includes("reports")),
  // M-Pesa Paybill payments (Kenya branches): the owner matches them; an accountant with payments reads
  mpesa: me.branch.currency === "KES" && (me.role === "owner" || (me.role === "accountant" && me.permissions.includes("payments"))),
});
