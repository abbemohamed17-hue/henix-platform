# Henix Platform

Version 1: the Mogadishu sales portal (phases 0 to 4). See `CLAUDE.md` and `docs/`.

## Run locally

1. `npm install`
2. Copy `.env.example` to `.env.local` and fill in the Supabase URL, anon key, service role key, app URL and a random `PDF_LINK_SECRET`.
3. Apply `supabase/migrations/*.sql` in order to the Supabase project, then `supabase/seed.sql`.
4. `npm run dev`

## Tests

Needs a local Postgres 15+ on `localhost:54322` (user `postgres`, trust auth).
`npm test` recreates the database `henix_test` from the migrations and runs the ledger, access, import and order-link tests.

## First owner

`supabase/seed.sql` creates the branches, products, prices and an owner staff row with a one-time invite.
Open `<APP_URL>/invite/<token>` (the token is printed by the seed's last query), set the password, then invite everyone else from the staff register.
