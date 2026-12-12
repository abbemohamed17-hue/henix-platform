// Nightly reset of the demo site: empties every table of the demo database and seeds Demo Feeds Ltd
// again with fresh dates (the history always ends today). One transaction: if the seed fails, the
// old demo data stays. The demo logins keep their ids; their password is set back to DEMO_PASSWORD.
// Same environment and guards as seed-demo.mjs; refuses any database that holds non-demo data.
import { run } from "./common.mjs";

await run({ wipe: true }).catch((e) => {
  console.error(`demo: reset failed, the old demo data is unchanged: ${e.message}`);
  process.exit(1);
});
