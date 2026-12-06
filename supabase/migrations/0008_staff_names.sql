-- Staff number and name only (never address, phone or email), so every order and report can
-- show who sold it. Readable in the user's own branch, including by the accountant.
create view public.staff_names as
select s.id, s.staff_no, s.full_name, s.branch_id
from public.staff s
where public.auth_in_branch(s.branch_id);
revoke all on public.staff_names from anon;
