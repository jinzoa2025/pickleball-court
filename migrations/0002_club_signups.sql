-- Anyone can make a club. Each new club records a hash of the sender's address so the API can limit how many one address makes.
CREATE TABLE IF NOT EXISTS club_signups (
  ip_hash TEXT NOT NULL,
  club_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS club_signups_ip ON club_signups(ip_hash, created_at);
CREATE INDEX IF NOT EXISTS club_signups_time ON club_signups(created_at);
