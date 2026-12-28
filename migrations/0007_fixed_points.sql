-- Fixed points: each player's breakdown for a ranked game, like [{"k":"win","label":"Win","pts":10}].
ALTER TABLE match_players ADD COLUMN rating_parts TEXT;

-- Ratings saved before a recount, so the recount can be undone.
CREATE TABLE IF NOT EXISTS rating_snapshots (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  data TEXT NOT NULL CHECK (json_valid(data)),
  created_by TEXT,
  created_at INTEGER NOT NULL,
  restored_at INTEGER
);
CREATE INDEX IF NOT EXISTS rating_snapshots_club ON rating_snapshots(club_id, created_at);
