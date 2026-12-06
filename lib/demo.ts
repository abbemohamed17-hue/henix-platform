import "server-only";

/** Demo logins shown on the login page. Only active when DEMO_PASSWORD is set on the server;
 *  remove that variable to hide the buttons before real use. */
export const DEMO_ACCOUNTS = [
  { key: "owner", phone: "+252610000001", role: "owner" },
  { key: "sales_clerk", phone: "+252610000002", role: "sales_clerk" },
  { key: "storekeeper", phone: "+252610000003", role: "storekeeper" },
] as const;

export const demoEnabled = () => !!process.env.DEMO_PASSWORD;
