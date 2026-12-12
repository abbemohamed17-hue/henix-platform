import { execFileSync } from "node:child_process";

// Builds a fresh local test database from supabase/migrations before the tests run.
export default function setup() {
  if (process.env.SKIP_DB_SETUP) return;
  // parallel workers each use their own database: the name comes from TEST_DATABASE_URL
  const url = process.env.TEST_DATABASE_URL;
  const db = url ? new URL(url).pathname.replace(/^\//, "") || "henix_test" : "henix_test";
  execFileSync("bash", ["scripts/local-db.sh", db], { stdio: "inherit" });
}
