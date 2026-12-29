-- An owner can ask an app account to link to a player the club added by hand.
-- invited_at marks a club_members row the club started; the account says yes or no on its own page.
ALTER TABLE club_members ADD COLUMN invited_at INTEGER;
