-- Enum values for undoing a stock entry. Kept in their own migration: a new enum value
-- cannot be used in the same transaction that adds it.
alter type public.receipt_status add value if not exists 'cancelled';
alter type public.stock_reason add value if not exists 'undo';
