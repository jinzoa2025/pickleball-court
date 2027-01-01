-- Kudos: players tap what someone else does well (a skill like Serve, or character like Fair play).
-- One row per giver, player, kudo and club day, so each person can give each kudo to a player once a day.
-- from_key is the giver's player id, or 'c:' and the access code id for an organizer code with no player.
CREATE TABLE IF NOT EXISTS kudos (
  club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  to_player TEXT NOT NULL,
  from_key TEXT NOT NULL,
  tag TEXT NOT NULL,
  day TEXT NOT NULL,
  match_id TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (club_id, to_player, from_key, tag, day)
);
