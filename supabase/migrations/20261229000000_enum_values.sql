-- =============================================================================
-- "Envasados": packaged goods, sold by unit. Alone in its file: PostgreSQL cannot USE a new
-- value in the transaction that adds it, and Supabase applies one file per transaction.
-- ('count' came with 20261228100190.) Re-runnable.
-- =============================================================================
alter type public.product_category add value if not exists 'Envasados';
