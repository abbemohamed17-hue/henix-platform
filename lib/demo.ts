import "server-only";

/** Demo logins shown on the login page, grouped by department. Only active when DEMO_PASSWORD
 *  is set on the server; remove that variable to hide the buttons before real use. */
export const DEMO_ACCOUNTS = [
  { key: "owner", login: "+252610000001", label: "Owner (Ahmed)", dept: "MOG" },
  { key: "sales_clerk", login: "+252610000002", label: "Sales clerk (Faadumo)", dept: "MOG" },
  { key: "storekeeper", login: "+252610000003", label: "Storekeeper (Hassan)", dept: "MOG" },
  { key: "accountant", login: "accountant.demo@henix.app", label: "Accountant (Asha)", dept: "MOG" },
  { key: "mill", login: "+252610000001", label: "Mill manager (Ahmed)", dept: "NGO" },
  { key: "gate", login: "+254700000005", label: "Gate clerk (Peter)", dept: "NGO" },
  { key: "operator", login: "+254700000006", label: "Production (Grace)", dept: "NGO" },
  { key: "mechanic", login: "+254700000007", label: "Mechanic (John)", dept: "NGO" },
  { key: "ke_sales", login: "+254700000008", label: "Sales Kenya (Mary)", dept: "NGO" },
] as const;

export const DEMO_DEPTS = [
  { code: "MOG", title: "Henix Mogadishu Sales", hint: "Stock, counter, orders, dispatch, invoices, money." },
  { code: "NGO", title: "Henix Nairobi Base", hint: "Suppliers, intake, raw store, recipes, production, machines, trucks to Mogadishu." },
] as const;

export const demoEnabled = () => !!process.env.DEMO_PASSWORD;
