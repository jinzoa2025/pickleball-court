-- 0004: club chat, and the Novice level for player accounts.
-- Additive only: one new table and one new column. Nothing existing changes.

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  -- who wrote it: the access code or account sign-in, and the player when it is a player
  actor TEXT NOT NULL,
  player_id TEXT,
  author TEXT NOT NULL,
  role TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  deleted_at INTEGER,
  deleted_by TEXT
);
CREATE INDEX IF NOT EXISTS chat_messages_club ON chat_messages(club_id, created_at);

-- the old level column only allows three levels; this one holds what the player picked, Novice included
ALTER TABLE members ADD COLUMN play_level TEXT;
