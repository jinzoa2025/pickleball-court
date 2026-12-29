-- Star ranks worked out once per change to ranked games, not on every refresh.
-- seq goes up with every write that could change ranks; data is valid while built_seq = seq and gap matches.
CREATE TABLE IF NOT EXISTS star_cache (
  club_id TEXT PRIMARY KEY REFERENCES clubs(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL DEFAULT 0,
  built_seq INTEGER,
  gap REAL,
  data TEXT
);
