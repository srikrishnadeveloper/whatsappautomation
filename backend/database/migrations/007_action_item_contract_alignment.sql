-- Migration 007: align action_items with the application contract
-- Apply after 006_action_item_spawned_from.sql.
--
-- The original action_items migration predates the current task lifecycle and
-- Gmail provenance writes. This migration is additive and preserves existing
-- rows: legacy approved tasks become pending (approved did not mean work had
-- started), while dismissed tasks become cancelled.

-- 1. Current lifecycle statuses used by the API and frontend.
UPDATE public.action_items SET status = 'pending' WHERE status = 'approved';
UPDATE public.action_items SET status = 'cancelled' WHERE status = 'dismissed';

ALTER TABLE public.action_items DROP CONSTRAINT IF EXISTS action_items_status_check;
ALTER TABLE public.action_items
  ADD CONSTRAINT action_items_status_check
  CHECK (status IN ('pending', 'in_progress', 'completed', 'cancelled'));

-- 2. Channel provenance. Existing rows are WhatsApp-derived unless a more
-- specific provenance column was already populated outside this migration.
ALTER TABLE public.action_items ADD COLUMN IF NOT EXISTS source TEXT;
UPDATE public.action_items SET source = 'whatsapp' WHERE source IS NULL;
ALTER TABLE public.action_items ALTER COLUMN source SET DEFAULT 'whatsapp';
ALTER TABLE public.action_items ALTER COLUMN source SET NOT NULL;
ALTER TABLE public.action_items DROP CONSTRAINT IF EXISTS action_items_source_check;
ALTER TABLE public.action_items
  ADD CONSTRAINT action_items_source_check
  CHECK (source IN ('whatsapp', 'gmail'));

-- 3. Gmail provenance and one-action-per-message idempotency boundary.
ALTER TABLE public.action_items ADD COLUMN IF NOT EXISTS gmail_message_id UUID;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.action_items'::regclass
      AND conname = 'action_items_gmail_message_fkey'
  ) THEN
    EXECUTE $sql$
      ALTER TABLE public.action_items
        ADD CONSTRAINT action_items_gmail_message_fkey
        FOREIGN KEY (gmail_message_id)
        REFERENCES public.gmail_messages(id)
        ON DELETE SET NULL
    $sql$;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_action_items_source
  ON public.action_items(source);
CREATE INDEX IF NOT EXISTS idx_action_items_gmail_message
  ON public.action_items(gmail_message_id);
CREATE UNIQUE INDEX IF NOT EXISTS action_items_one_per_gmail_message
  ON public.action_items(gmail_message_id)
  WHERE gmail_message_id IS NOT NULL;

COMMENT ON COLUMN public.action_items.source IS 'Ingestion channel: whatsapp or gmail';
COMMENT ON COLUMN public.action_items.gmail_message_id IS 'Optional gmail_messages row that produced this action item; partial unique index prevents duplicate Gmail-derived tasks';
