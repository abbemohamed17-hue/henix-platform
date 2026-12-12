import "server-only";
import { DEMO_SITE_ACCOUNTS, DEMO_SITE_DEPTS } from "./demo-site";

/** Demo logins shown on the login page, grouped by department. Only active when DEMO_PASSWORD
 *  is set on the server; remove that variable to hide the buttons before real use. */
export const DEMO_ACCOUNTS = [
  { key: "owner", login: "+252610000001", label: "Owner (Ahmed)", dept: "MOG" },
  { key: "sales_clerk", login: "+252610000002", label: "Sales clerk (Faadumo)", dept: "MOG" },
  { key: "storekeeper", login: "+252610000003", label: "Storekeeper (Hassan)", dept: "MOG" },
  { key: "accountant", login: "accountant.demo@henix.app", label: "Accountant (Asha)", dept: "MOG" },
  { key: "mill", login: "+252610000001", label: "Mill manager", dept: "NGO" },
] as const;

export const DEMO_DEPTS = [
  { code: "MOG", title: "Henix Mogadishu Sales", hint: "Stock, counter, orders, dispatch, invoices, money." },
  { code: "NGO", title: "Henix Nairobi Base", hint: "Suppliers, intake, raw store, recipes, production, machines, trucks to Mogadishu." },
] as const;

/** Demo site switch. Off unless DEMO_MODE is exactly "1". */
export const demoMode = () => process.env.DEMO_MODE === "1";
export const demoEnabled = () => !!process.env.DEMO_PASSWORD;
export const demoAccounts = () => (demoMode() ? DEMO_SITE_ACCOUNTS : DEMO_ACCOUNTS);
export const demoDepts = () => (demoMode() ? DEMO_SITE_DEPTS : DEMO_DEPTS);
