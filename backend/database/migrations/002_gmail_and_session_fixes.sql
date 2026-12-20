-- Migration 002: Gmail tables + service-role RLS bypass
-- Run after 002_add_gmail_integration.sql. This migration is deliberately
-- reconciling: earlier baseline schemas created a narrower gmail_messages table
-- (and one obsolete global gmail_id uniqueness rule), so CREATE TABLE IF NOT
-- EXISTS alone is not sufficient.

-- ════════════════════════════════════════════════════════════════════════════
-- 1. Gmail tokens table
-- ════════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS public.gmail_tokens (
    id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id          UUID UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
    access_token     TEXT NOT NULL,
    refresh_token    TEXT,
    token_expiry     TIMESTAMPTZ,
    scopes           TEXT,
    google_email     TEXT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_gmail_tokens_user_id ON public.gmail_tokens(user_id);

ALTER TABLE public.gmail_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view their own Gmail tokens" ON public.gmail_tokens;
CREATE POLICY "Users can view their own Gmail tokens"
    ON public.gmail_tokens FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own Gmail tokens" ON public.gmail_tokens;
CREATE POLICY "Users can insert their own Gmail tokens"
    ON public.gmail_tokens FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own Gmail tokens" ON public.gmail_tokens;
CREATE POLICY "Users can update their own Gmail tokens"
    ON public.gmail_tokens FOR UPDATE USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Service role full access to gmail_tokens" ON public.gmail_tokens;
CREATE POLICY "Service role full access to gmail_tokens"
    ON public.gmail_tokens
    USING (current_setting('role') = 'service_role')
    WITH CHECK (current_setting('role') = 'service_role');

-- ════════════════════════════════════════════════════════════════════════════
-- 2. Gmail messages table
-- ════════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS public.gmail_messages (
    id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id             UUID REFERENCES auth.users(id) ON DELETE CASCADE,
    gmail_id            TEXT NOT NULL,
    thread_id           TEXT,
    from_email          TEXT,
    from_name           TEXT,
    to_email            TEXT,
    subject             TEXT,
    snippet             TEXT,
    body_text           TEXT,
    body_html           TEXT,
    labels              TEXT[],
    gmail_timestamp     TIMESTAMPTZ,
    is_read             BOOLEAN DEFAULT FALSE,
    has_attachments     BOOLEAN DEFAULT FALSE,
    classification      TEXT,
    decision            TEXT,
    priority            TEXT,
    ai_reasoning        TEXT,
    metadata            JSONB,
    synced_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(user_id, gmail_id)
);

-- Reconcile tables created by the legacy baseline or the first Gmail migration.
ALTER TABLE public.gmail_messages ADD COLUMN IF NOT EXISTS thread_id TEXT;
ALTER TABLE public.gmail_messages ADD COLUMN IF NOT EXISTS to_email TEXT;
ALTER TABLE public.gmail_messages ADD COLUMN IF NOT EXISTS body_html TEXT;
ALTER TABLE public.gmail_messages ADD COLUMN IF NOT EXISTS metadata JSONB;
ALTER TABLE public.gmail_messages ADD COLUMN IF NOT EXISTS synced_at TIMESTAMPTZ;
ALTER TABLE public.gmail_messages ALTER COLUMN from_email DROP NOT NULL;
ALTER TABLE public.gmail_messages ALTER COLUMN gmail_timestamp DROP NOT NULL;
UPDATE public.gmail_messages SET synced_at = NOW() WHERE synced_at IS NULL;
ALTER TABLE public.gmail_messages ALTER COLUMN synced_at SET DEFAULT NOW();
ALTER TABLE public.gmail_messages ALTER COLUMN synced_at SET NOT NULL;

-- Gmail ids are only unique within one user's mailbox. The legacy baseline's
-- global UNIQUE(gmail_id) incorrectly blocked the same Gmail id across users.
ALTER TABLE public.gmail_messages DROP CONSTRAINT IF EXISTS gmail_messages_gmail_id_key;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.gmail_messages'::regclass
      AND contype = 'u'
      AND conname IN ('gmail_messages_user_id_gmail_id_key', 'gmail_messages_user_gmail_unique')
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS gmail_messages_user_gmail_unique_idx
      ON public.gmail_messages(user_id, gmail_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_gmail_messages_user_id    ON public.gmail_messages(user_id);
CREATE INDEX IF NOT EXISTS idx_gmail_messages_gmail_id   ON public.gmail_messages(gmail_id);
CREATE INDEX IF NOT EXISTS idx_gmail_messages_timestamp  ON public.gmail_messages(gmail_timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_gmail_messages_class      ON public.gmail_messages(classification);

ALTER TABLE public.gmail_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view their own Gmail messages" ON public.gmail_messages;
CREATE POLICY "Users can view their own Gmail messages"
    ON public.gmail_messages FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own Gmail messages" ON public.gmail_messages;
CREATE POLICY "Users can insert their own Gmail messages"
    ON public.gmail_messages FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own Gmail messages" ON public.gmail_messages;
CREATE POLICY "Users can update their own Gmail messages"
    ON public.gmail_messages FOR UPDATE USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own Gmail messages" ON public.gmail_messages;
CREATE POLICY "Users can delete their own Gmail messages"
    ON public.gmail_messages FOR DELETE USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Service role full access to gmail_messages" ON public.gmail_messages;
CREATE POLICY "Service role full access to gmail_messages"
    ON public.gmail_messages
    USING (current_setting('role') = 'service_role')
    WITH CHECK (current_setting('role') = 'service_role');

-- ════════════════════════════════════════════════════════════════════════════
-- 3. Gmail sync state table
-- ════════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS public.gmail_sync_state (
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id         UUID UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
    last_sync_at    TIMESTAMPTZ,
    last_history_id TEXT,
    total_synced    INTEGER DEFAULT 0,
    sync_enabled    BOOLEAN DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.gmail_sync_state ADD COLUMN IF NOT EXISTS last_history_id TEXT;
ALTER TABLE public.gmail_sync_state ADD COLUMN IF NOT EXISTS sync_enabled BOOLEAN DEFAULT TRUE;
ALTER TABLE public.gmail_sync_state ADD COLUMN IF NOT EXISTS total_synced INTEGER DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_gmail_sync_user_id ON public.gmail_sync_state(user_id);

ALTER TABLE public.gmail_sync_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view their own Gmail sync state" ON public.gmail_sync_state;
CREATE POLICY "Users can view their own Gmail sync state"
    ON public.gmail_sync_state FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can upsert their own Gmail sync state" ON public.gmail_sync_state;
CREATE POLICY "Users can upsert their own Gmail sync state"
    ON public.gmail_sync_state FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own Gmail sync state" ON public.gmail_sync_state;
CREATE POLICY "Users can update their own Gmail sync state"
    ON public.gmail_sync_state FOR UPDATE USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Service role full access to gmail_sync_state" ON public.gmail_sync_state;
CREATE POLICY "Service role full access to gmail_sync_state"
    ON public.gmail_sync_state
    USING (current_setting('role') = 'service_role')
    WITH CHECK (current_setting('role') = 'service_role');

-- ════════════════════════════════════════════════════════════════════════════
-- 4. WhatsApp sessions — add SERVICE ROLE bypass policy
--    (backend writes session_data without a user JWT during auto-reconnect)
-- ════════════════════════════════════════════════════════════════════════════
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename  = 'whatsapp_sessions'
      AND policyname = 'Service role full access to whatsapp_sessions'
  ) THEN
    EXECUTE $policy$
      CREATE POLICY "Service role full access to whatsapp_sessions"
          ON public.whatsapp_sessions
          USING (current_setting('role') = 'service_role')
          WITH CHECK (current_setting('role') = 'service_role')
    $policy$;
  END IF;
END$$;

-- ════════════════════════════════════════════════════════════════════════════
-- 5. Updated_at triggers for new tables
-- ════════════════════════════════════════════════════════════════════════════
DROP TRIGGER IF EXISTS update_gmail_tokens_updated_at ON public.gmail_tokens;
CREATE TRIGGER update_gmail_tokens_updated_at
    BEFORE UPDATE ON public.gmail_tokens
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS update_gmail_messages_updated_at ON public.gmail_messages;
CREATE TRIGGER update_gmail_messages_updated_at
    BEFORE UPDATE ON public.gmail_messages
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS update_gmail_sync_state_updated_at ON public.gmail_sync_state;
CREATE TRIGGER update_gmail_sync_state_updated_at
    BEFORE UPDATE ON public.gmail_sync_state
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ════════════════════════════════════════════════════════════════════════════
-- 6. System state / offline tracking (used by whatsapp-integrated.ts)
--    Server-only table — no per-user data, no RLS needed.
-- ════════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS public.system_state (
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    key             TEXT UNIQUE NOT NULL,
    value           TEXT,   -- JSON string
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_system_state_key ON public.system_state(key);

-- No RLS on system_state — it is purely a server-side key/value store.
-- If your project requires RLS everywhere, enable it and add a service-role bypass:
-- ALTER TABLE public.system_state ENABLE ROW LEVEL SECURITY;
-- CREATE POLICY "Service role only" ON public.system_state USING (current_setting('role') = 'service_role');
