-- 0005: tournaments (round robin groups, then single or double elimination brackets).
-- Additive only: one new table. Nothing existing changes.
-- The groups, matches and scores of a tournament live in one JSON document (data), worked out by src/domain/tournament.ts.

CREATE TABLE IF NOT EXISTS tournaments (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  -- the secret in the live link players open on their phones without signing in
  share_key TEXT NOT NULL UNIQUE,
  data TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS tournaments_club ON tournaments(club_id, updated_at);
