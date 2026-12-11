-- Player accounts, club search and join requests, QR check-in and scheduled games.

-- A player account works across clubs. Passwords are stored only as PBKDF2 hashes with a salt.
CREATE TABLE IF NOT EXISTS members (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  pass_hash TEXT NOT NULL,
  pass_salt TEXT NOT NULL,
  area TEXT,
  gender TEXT NOT NULL DEFAULT 'unspecified' CHECK (gender IN ('male', 'female', 'lgbt', 'unspecified')),
  level TEXT NOT NULL DEFAULT 'intermediate' CHECK (level IN ('beginner', 'intermediate', 'advanced')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Profile photos are small JPEGs made on the phone. The key is random and changes with each new photo,
-- so only people who are shown the photo (the player and their clubs) know its address.
CREATE TABLE IF NOT EXISTS member_photos (
  member_id TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  photo_key TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS member_sessions (
  token_hash TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS member_sessions_member ON member_sessions(member_id);

-- A player account's place in a club. Once approved it gets its own player row and a player access code.
CREATE TABLE IF NOT EXISTS club_members (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'declined', 'left')),
  player_id TEXT,
  access_code_id TEXT,
  message TEXT,
  requested_at INTEGER NOT NULL,
  decided_at INTEGER,
  decided_by TEXT,
  UNIQUE (club_id, member_id)
);
CREATE INDEX IF NOT EXISTS club_members_club ON club_members(club_id, status);
CREATE INDEX IF NOT EXISTS club_members_member ON club_members(member_id);
CREATE INDEX IF NOT EXISTS club_members_code ON club_members(access_code_id);

CREATE TABLE IF NOT EXISTS session_rsvps (
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  club_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (session_id, member_id)
);

-- Counts for limits (sign-ups, sign-in tries, join requests). Keys are hashed. Old rows are removed as new ones arrive.
CREATE TABLE IF NOT EXISTS rate_events (
  kind TEXT NOT NULL,
  key_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_events_key ON rate_events(kind, key_hash, created_at);

ALTER TABLE clubs ADD COLUMN listed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE clubs ADD COLUMN area TEXT;
ALTER TABLE clubs ADD COLUMN about TEXT;
ALTER TABLE clubs ADD COLUMN join_policy TEXT NOT NULL DEFAULT 'request';
CREATE INDEX IF NOT EXISTS clubs_listed ON clubs(listed, name);

ALTER TABLE sessions ADD COLUMN scheduled_at INTEGER;
ALTER TABLE sessions ADD COLUMN planned_end INTEGER;
ALTER TABLE sessions ADD COLUMN location TEXT;
ALTER TABLE sessions ADD COLUMN capacity INTEGER;
ALTER TABLE sessions ADD COLUMN checkin_key TEXT;
CREATE INDEX IF NOT EXISTS sessions_upcoming ON sessions(club_id, state, scheduled_at);

ALTER TABLE players ADD COLUMN member_id TEXT;
