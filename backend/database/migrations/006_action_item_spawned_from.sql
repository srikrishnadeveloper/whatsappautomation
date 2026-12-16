-- Links an auto-spawned recurring instance back to the completion that created
-- it, so un-completing the parent can retract the untouched spawn instead of
-- duplicating the series on the list.
ALTER TABLE action_items ADD COLUMN IF NOT EXISTS spawned_from_id TEXT;
