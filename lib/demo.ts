import "server-only";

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
  { code: "MOG", title: "Mogadishu: sales branch", hint: "Stock, counter, orders, dispatch, invoices, money." },
  { code: "NGO", title: "Nairobi: feed mill", hint: "Suppliers, intake, raw store, recipes, production, machines, trucks to Mogadishu." },
] as const;

export const demoEnabled = () => !!process.env.DEMO_PASSWORD;
