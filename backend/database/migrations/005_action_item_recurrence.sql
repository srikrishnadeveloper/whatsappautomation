-- Migration 004: Recurring action items
-- Completing a recurring item spawns the next instance automatically.
-- Apply via Supabase dashboard SQL editor

ALTER TABLE action_items
  ADD COLUMN IF NOT EXISTS recurrence TEXT CHECK (recurrence IN ('daily', 'weekly') OR recurrence IS NULL);

COMMENT ON COLUMN action_items.recurrence IS 'NULL = one-off task; daily/weekly = completing it creates the next instance with an advanced due date';
