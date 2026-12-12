# Henix Platform: quality and security pass

This is the brief for the quality and security pass, saved so later sessions can read it
again. Written by Abbe on 2026-12-08. Results: `docs/quality-report.md`.

Note added by the pass: Somali was removed from the app at Abbe's request on 2026-12-06,
so the app is English-only. Where this brief asks for Somali mode, the pass checks that
every string goes through the translation keys with no missing key shown, and that
Somali characters in input are stored and shown correctly.

---

You are finishing the Henix Platform so that real staff at Henix Feeds can start using
it. So far the work has been about building features. This pass is about making what
exists correct, safe, fast and honest: every screen does what it says, nobody sees data
they should not, and nothing breaks on a cheap Android phone with a weak connection in
Mogadishu.

Read `CLAUDE.md`, `MASTER-PROMPT.md` and everything in `docs/` first. The ten rules in
`CLAUDE.md` still apply and win over anything here. Do not add features, do not change
the data model beyond what a fix needs, and do not redesign screens that already follow
the design tokens.

## How to work

Work on your own until the pass is finished. I do not want to be asked about bugs,
naming, code structure, test design or which fix to choose: make the call a senior
engineer would make, write down why in the report, and continue. When you find a
problem, fix it, add a test that would have caught it, and move on to the next.

Stop and ask me only for these, because they are mine to decide: creating accounts,
entering or rotating secrets, anything that costs money, deleting or rewriting data in
the production database, changing what a role is allowed to see, and removing a feature.
If one of these blocks a fix, finish everything else first and list it under "Needs
Abbe" in the report.

Do the work in five passes, in this order, and commit after each fix with a message
that names the problem. Run the full test suite, the type check, the linter and a
production build before you start, so you know what was already broken, and again after
every pass.

Use threads for the passes that can run in parallel (the screen-by-screen review and
the attack pass split well by area). Give each thread the files it owns, the rules it
must not break, and what to return: a list of findings with file, line, how to
reproduce, and severity. Read their findings yourself before fixing; a thread's "this is
fine" is a claim to check, not a result.

## Pass 1: does every screen do what it says

Go through every route and every role (owner, storekeeper, sales clerk, accountant, and
the public order link with no login). For each screen, in a real browser at 390 px wide
and again at desktop width:

Press every button, link, tab, filter, sort and menu item and confirm that something
correct happens. A control that does nothing, goes to a missing page, or is a
placeholder is a bug: wire it up if the function exists, and remove it if it does not.
Submit every form empty, with wrong types, with very long text, with Somali characters,
with negative and zero quantities, and twice in quick succession. Check that each form
says clearly what is wrong, keeps what the person typed, and cannot create the same
order, payment or receipt twice from a double tap.

Check the words. Every label, heading, button and message has to describe what is
really on the screen and what the button really does. Remove leftover sample data,
bracket placeholders, lorem text and "coming soon". Every user-facing string goes
through the translation keys, in both Somali and English, with no English left showing
in Somali mode and no missing key printed on screen. Numbers, money and dates use one
format everywhere, with the currency always shown.

Check the states that are easy to forget: loading, empty list, error, no connection,
session expired, and no permission. Each needs a plain message and a way forward.

Then follow the real work from end to end and compare the numbers by hand: upload a
loading sheet and post it, sell from the counter, take an order through a link, confirm
and dispatch it, invoice it, record a payment, record an expense. After each step, stock,
customer balance and the owner overview must match what you calculate yourself from the
ledger.

## Pass 2: attack it

Act as an attacker against this application only, on the local or staging environment.
Never test against production data, and never touch any system that is not ours. Try to
break it, write down every attempt, and note which ones were blocked and by what.

Access control is the main target, because all protection is supposed to sit in
Postgres row level security. For every table, with a real session for each role, try to
read, insert, update and delete rows you should not: another branch's rows, another
person's staff record, `audit_log`, cost prices, drafts, and anything behind an
accountant permission that is not ticked. Do it straight against the Supabase API with
the browser's own key and token, not through the UI, since an attacker will not use our
screens. Confirm that every table has RLS enabled, that no policy is `using (true)` by
accident, that views do not bypass RLS, that every `security definer` function checks
the caller's role and branch itself and has a fixed `search_path`, and that a
deactivated user loses access at once. Confirm that the service role key is used only on
the server and appears nowhere in the client bundle, the repository, the logs or the
git history.

Try to raise your own privileges: change your own role or branch, accept an invite
twice, use an expired or someone else's invite, edit your own `profile_permissions`.

Attack the public order link, since it needs no login: guess and enumerate tokens, use
an expired one, change ids in requests to reach another order or customer, send huge and
malformed payloads, order negative quantities or prices, flood it to test the rate
limit, and check that it never returns stock quantities, cost prices or other customers'
data.

Attack the inputs: script and HTML injection in every text field and in the names
inside an uploaded Excel file, formula injection in exported Excel files, SQL through
any raw query or RPC argument, path tricks and wrong file types and oversized files on
every upload, and direct access to stored files without a signed link. For the receipt
reading, treat the text on a photographed receipt as untrusted: instructions written on
a receipt must never change what the system does.

Check the rest of the surface: secrets in the repository and its history, dependency
vulnerabilities, missing security headers and content security policy, cookies and
session lifetime, open redirects, CORS, error messages and logs that leak internals or
personal data, and server actions or API routes that trust a value sent by the client
(price, branch, role, user id) instead of reading it from the session and the database.

## Pass 3: defend it

Fix everything pass 2 found, at the root. A hole in access is fixed in the RLS policy
or the database function, never only by hiding a button. Then add what makes the next
problem visible and survivable: an access test for every table and every role that runs
in CI and fails the build if a policy is loosened, audit triggers on every table the
rules name, rate limits on login, invites, the order link and uploads, validation of
every input on the server with one schema per form, security headers, error tracking
that does not record personal data, and a written, tested way to restore the database
from a backup. Write `docs/security.md`: what is protected, by what, how to rotate each
secret, and what to do if an account is compromised.

## Pass 4: make it fast

Measure before changing anything, and report numbers before and after. Test on a
throttled slow connection and a mid-range phone profile. Look for slow queries and add
the missing indexes (every `branch_id`, every foreign key, every column used to filter
or sort a list), queries inside loops, lists that load everything instead of a page, and
stock or balance views that grow slow as the ledger grows. Keep client bundles small,
load heavy code such as the Excel parser only where it is used, size and compress
images, and make sure the PWA opens and shows the last known data when the connection
drops. No screen should need more than a couple of seconds to become usable on the slow
profile; say so plainly where one still does and why.

## Pass 5: prove it

Leave the project in a state where the next change cannot quietly break it: unit tests
for money, stock and document-number logic, database tests for every posting function
and every policy, and end-to-end tests for the main flows in pass 1 for each role, all
running in CI on every push. Type check and lint are clean with no ignored errors, and
no test is skipped or weakened to make it pass.

## The report

When the passes are done, write `docs/quality-report.md` and give me a short summary in
Swedish. The report lists every problem found, its severity, how it was fixed and the
test that covers it; every attack that was tried and its result; the performance numbers
before and after; and three honest lists at the end: what you could not verify and why,
known weaknesses that remain, and what needs Abbe.

Report only what you ran and saw. If something was not tested, say it was not tested.
"All tests pass" has to mean you ran them in this session and read the output. No
software is free of bugs or impossible to break into, so do not claim that; tell me
exactly how far the checks went, so I know what I am promising Henix.
