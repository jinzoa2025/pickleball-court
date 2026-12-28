-- 0006: sign-up pages for scheduled games (like an event page: price, venue, rules, spots and a waitlist).
-- Additive only: two new tables. Nothing existing changes, so it is safe to run more than once.

-- One page per scheduled game. share_key is the secret in the link people open from a group chat.
CREATE TABLE IF NOT EXISTS game_events (
  session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  share_key TEXT NOT NULL UNIQUE,
  -- price per player in whole pesos (or the club's money); 0 means free
  fee INTEGER NOT NULL DEFAULT 0,
  details TEXT,
  map_url TEXT,
  -- how many friends one player may bring (+1, +2 or +3), 0 for none
  guests_max INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS game_events_club ON game_events(club_id);

-- A player account's place on a game's list. pending = waitlisted until the organizer confirms (usually after payment),
-- confirmed = playing, cancelled = took their name off or was removed.
CREATE TABLE IF NOT EXISTS event_signups (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  guests INTEGER NOT NULL DEFAULT 0,
  guest_names TEXT NOT NULL DEFAULT '[]',
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'cancelled')),
  paid INTEGER NOT NULL DEFAULT 0,
  player_id TEXT,
  checked_in INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  decided_by TEXT,
  UNIQUE (session_id, member_id)
);
CREATE INDEX IF NOT EXISTS event_signups_session ON event_signups(session_id, status, created_at);
CREATE INDEX IF NOT EXISTS event_signups_member ON event_signups(member_id);
