-- Mechanics and electricians get their own login role (separate migration: a new enum value
-- cannot be used in the same transaction that adds it).
alter type public.app_role add value if not exists 'mechanic';
