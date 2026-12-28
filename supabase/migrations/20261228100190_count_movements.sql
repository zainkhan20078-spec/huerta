-- A stock restart (and, later, shelf counts) writes ledger rows of their own kind. Alone:
-- a new enum value cannot be used in the transaction that adds it. Re-runnable.
alter type public.movement_type add value if not exists 'count';
