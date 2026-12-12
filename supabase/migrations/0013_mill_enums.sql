-- Phase 5 (Ngong mill): new roles, the accountant's "mill" tick and stock reasons.
-- Enum values must be committed before use, so they live in their own migration.
alter type public.app_role add value if not exists 'gate_clerk';
alter type public.app_role add value if not exists 'production_operator';
alter type public.app_permission add value if not exists 'mill';
alter type public.stock_reason add value if not exists 'intake';
alter type public.stock_reason add value if not exists 'consume';
alter type public.stock_reason add value if not exists 'produce';
alter type public.receipt_source add value if not exists 'transfer';
