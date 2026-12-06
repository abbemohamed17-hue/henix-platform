import { execFileSync } from "node:child_process";

// Builds a fresh local test database from supabase/migrations before the tests run.
export default function setup() {
  if (process.env.SKIP_DB_SETUP) return;
  execFileSync("bash", ["scripts/local-db.sh", "henix_test"], { stdio: "inherit" });
}
