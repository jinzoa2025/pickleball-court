-- PickleHub on Cloudflare D1 (SQLite). Times are UTC epoch milliseconds. Ids are random text ids.
-- All writes go through the API (functions/api), which checks the caller's role and runs each change as one batch.
PRAGMA foreign_keys = ON;

CREATE TABLE clubs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 80),
  slug TEXT NOT NULL UNIQUE CHECK (slug GLOB '[a-z0-9]*' AND length(slug) BETWEEN 3 AND 48 AND slug NOT GLOB '*[^a-z0-9-]*'),
  timezone TEXT NOT NULL DEFAULT 'Asia/Manila',
  public_visibility INTEGER NOT NULL DEFAULT 0 CHECK (public_visibility IN (0, 1)),
  settings TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(settings)),
  write_seq INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

-- Sign-in: the owner hands out access codes per person or device. Only SHA-256 hashes are stored.
CREATE TABLE access_codes (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  label TEXT NOT NULL CHECK (length(trim(label)) BETWEEN 1 AND 60),
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'scorer', 'player')),
  code_hash TEXT NOT NULL UNIQUE,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);
CREATE INDEX access_codes_club ON access_codes(club_id);

CREATE TABLE auth_sessions (
  token_hash TEXT PRIMARY KEY,
  club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  code_id TEXT NOT NULL REFERENCES access_codes(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX auth_sessions_code ON auth_sessions(code_id);

CREATE TABLE players (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 40),
  name_key TEXT NOT NULL,
  gender TEXT NOT NULL DEFAULT 'unspecified' CHECK (gender IN ('male', 'female', 'unspecified')),
  initial_rating INTEGER NOT NULL CHECK (initial_rating BETWEEN 100 AND 3500),
  current_rating INTEGER NOT NULL CHECK (current_rating BETWEEN 100 AND 3500),
  email TEXT,
  phone TEXT,
  archived_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX players_club ON players(club_id, name_key);

CREATE TABLE courts (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 30),
  display_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX courts_club ON courts(club_id, display_order);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 80),
  starts_at INTEGER NOT NULL,
  ends_at INTEGER,
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('draft', 'active', 'closed')),
  competition_mode TEXT NOT NULL DEFAULT 'balanced' CHECK (competition_mode IN ('pure_random', 'balanced', 'competitive')),
  default_format TEXT NOT NULL DEFAULT 'open' CHECK (default_format IN ('open', 'mixed', 'mens', 'womens', 'gender_separated')),
  ranked_default INTEGER NOT NULL DEFAULT 1,
  target_points INTEGER NOT NULL DEFAULT 11 CHECK (target_points IN (11, 15, 21)),
  config TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(config)),
  queue_revision INTEGER NOT NULL DEFAULT 0,
  queue_seq INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX sessions_club ON sessions(club_id, starts_at DESC);

CREATE TABLE session_courts (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  court_id TEXT NOT NULL REFERENCES courts(id),
  available INTEGER NOT NULL DEFAULT 1,
  display_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE (session_id, court_id)
);

CREATE TABLE queue_entries (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  player_id TEXT NOT NULL REFERENCES players(id),
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'reserved', 'playing', 'resting', 'left')),
  checked_in_at INTEGER NOT NULL,
  eligible_since INTEGER NOT NULL,
  queue_order INTEGER NOT NULL,
  games_played INTEGER NOT NULL DEFAULT 0,
  bypass_count INTEGER NOT NULL DEFAULT 0,
  total_wait_seconds INTEGER NOT NULL DEFAULT 0,
  reserved_match_id TEXT,
  UNIQUE (session_id, player_id)
);

CREATE TABLE attendance_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('check_in', 'check_out', 'rest', 'resume')),
  actor TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE match_proposals (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  format TEXT NOT NULL,
  mode TEXT NOT NULL,
  team_a TEXT NOT NULL CHECK (json_array_length(team_a) = 2),
  team_b TEXT NOT NULL CHECK (json_array_length(team_b) = 2),
  seed INTEGER NOT NULL,
  explanation TEXT NOT NULL CHECK (json_valid(explanation)),
  algorithm_version TEXT NOT NULL,
  eligibility_revision INTEGER NOT NULL,
  override_reason TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'assigned', 'stale', 'superseded')),
  created_by TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX match_proposals_session ON match_proposals(session_id, created_at DESC);

CREATE TABLE matches (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  session_court_id TEXT NOT NULL REFERENCES session_courts(id),
  proposal_id TEXT,
  format TEXT NOT NULL,
  mode TEXT NOT NULL,
  ranked INTEGER NOT NULL,
  target_points INTEGER NOT NULL CHECK (target_points IN (11, 15, 21)),
  status TEXT NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned', 'in_progress', 'completed', 'cancelled')),
  score_a INTEGER NOT NULL DEFAULT 0 CHECK (score_a >= 0),
  score_b INTEGER NOT NULL DEFAULT 0 CHECK (score_b >= 0),
  winning_team TEXT CHECK (winning_team IN ('A', 'B')),
  version INTEGER NOT NULL DEFAULT 0,
  assigned_at INTEGER NOT NULL,
  started_at INTEGER,
  ended_at INTEGER,
  cancel_reason TEXT,
  override_reason TEXT
);
CREATE INDEX matches_session ON matches(session_id, status);
CREATE INDEX matches_club_ended ON matches(club_id, status, ended_at);
-- one live match per court, enforced by the database
CREATE UNIQUE INDEX matches_one_live_per_court ON matches(session_court_id) WHERE status IN ('assigned', 'in_progress');

CREATE TABLE match_players (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  player_id TEXT NOT NULL REFERENCES players(id),
  team TEXT NOT NULL CHECK (team IN ('A', 'B')),
  rating_before INTEGER NOT NULL,
  rating_after INTEGER,
  rating_delta INTEGER,
  wait_seconds INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  prior_eligible_since INTEGER NOT NULL,
  UNIQUE (match_id, player_id)
);
CREATE INDEX match_players_player ON match_players(player_id);
-- a player can be in only one live match at a time
CREATE UNIQUE INDEX match_players_one_live ON match_players(player_id) WHERE active = 1;

CREATE TABLE score_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id TEXT NOT NULL,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  team TEXT NOT NULL CHECK (team IN ('A', 'B')),
  delta INTEGER NOT NULL CHECK (delta IN (1, -1)),
  score_a INTEGER NOT NULL,
  score_b INTEGER NOT NULL,
  version INTEGER NOT NULL,
  actor TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE rating_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id TEXT NOT NULL,
  player_id TEXT NOT NULL REFERENCES players(id),
  match_id TEXT,
  rating_before INTEGER NOT NULL,
  delta INTEGER NOT NULL,
  rating_after INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('match', 'admin_adjustment', 'initial')),
  note TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX rating_history_player ON rating_history(player_id, created_at);
CREATE INDEX rating_history_club ON rating_history(club_id, created_at);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id TEXT NOT NULL,
  actor TEXT,
  action TEXT NOT NULL,
  target TEXT,
  details TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details)),
  created_at INTEGER NOT NULL
);
CREATE INDEX audit_log_club ON audit_log(club_id, created_at DESC);

-- Replaying the same request id returns the first result instead of applying the change twice.
CREATE TABLE operation_receipts (
  club_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  result TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (club_id, request_id)
);

-- A batch writes one row here to prove the club was not changed since it was read; CHECK fails and rolls back otherwise.
CREATE TABLE write_guard (ok INTEGER NOT NULL CHECK (ok = 1));
