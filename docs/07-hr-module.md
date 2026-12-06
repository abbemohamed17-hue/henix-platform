# HR module (phase 6, priced separately, not version 1)

HR is a module inside this platform, sold as its own project. It is not a second system.
The `staff` table from phase 0 is its base, staff use the same login, and pay cost per
branch sits beside sales and expenses on the owner's screen.

It does not depend on the Ngong phase and can be built any time after version 1.
Estimate: about 6 weeks, 90 hours.

## What version 1 already has

- `staff`: staff number, name, title, address, phone, email, branch, start date, active
- Invite link from a staff row, with a role
- `orders.sold_by_staff_id`: who sold what

Do not change these when the module is built. Add to them.

## Parts

| Part | Contains | Tables |
| --- | --- | --- |
| Leave | Staff apply in the app, a manager approves or declines, balance per leave type | `leave_types`, `leave_requests` |
| Attendance and shifts | Shift plan per branch, check-in recorded by a supervisor or by the staff member | `shifts`, `attendance` |
| Documents | Contract, ID copy, certificates per person, in Storage, owner and HR only | `staff_documents` |
| Pay records | Agreed pay per person, each payment made, payslip PDF, Excel export to the accountant | `salaries`, `salary_payments` |

## Tables

**leave_types**: `id`, `name`, `days_per_year`, `is_paid`

**leave_requests**: `id`, `staff_id`, `branch_id`, `leave_type_id`, `from_date`,
`to_date`, `days`, `reason`, `status` (`requested`, `approved`, `declined`, `cancelled`),
`decided_by`, `decided_at`

**shifts**: `id`, `branch_id`, `staff_id`, `date`, `starts_at`, `ends_at`, `note`

**attendance**: `id`, `branch_id`, `staff_id`, `date`, `checked_in_at`, `checked_out_at`,
`recorded_by`, `status` (`present`, `absent`, `late`, `leave`)

**staff_documents**: `id`, `staff_id`, `kind` (`contract`, `id`, `certificate`, `other`),
`storage_path`, `valid_until` (nullable), `uploaded_by`

**salaries**: `id`, `staff_id`, `amount_minor`, `currency`, `period` (`month`, `week`,
`day`), `valid_from`

**salary_payments**: `id`, `staff_id`, `branch_id`, `period_from`, `period_to`,
`gross_minor`, `deductions_minor`, `net_minor`, `currency`, `method`, `paid_on`,
`payslip_path`, `note`, `created_by`

## Roles

- New role `hr`: reads and writes all HR tables for their branch (owner: all branches).
- Every staff member with a login: sees own leave, shifts, attendance and payslips;
  creates own leave requests.
- Branch manager or owner approves leave.
- Accountant: a new permission `payroll` gives read access to `salary_payments` only.
  Never `staff_documents`.

## Limits

- The module records pay. It does not calculate tax or statutory deductions for Kenya or
  Somalia. The accountant works those out; staff type gross, deductions and net.
- Payroll calculation is a separate project to scope with the accountant.
- Salary data is the most sensitive data in the system. RLS tests for these tables are
  mandatory: a staff member can never read another person's pay or documents.
