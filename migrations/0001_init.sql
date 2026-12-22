CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  salt TEXT NOT NULL,
  verifier TEXT NOT NULL,
  recovery TEXT NOT NULL,
  owner INTEGER NOT NULL DEFAULT 0,
  rev INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL
);
CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, used INTEGER NOT NULL);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE TABLE invites (code TEXT PRIMARY KEY, created INTEGER NOT NULL, owner INTEGER NOT NULL DEFAULT 0);
CREATE TABLE attempts (key TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX attempts_key ON attempts(key, at);

-- One generic table holds everything that syncs. rev counts up per account; base is the version the
-- sending device had seen, so a write based on an outdated version is refused and merged instead.
CREATE TABLE records (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('course','file','ink','progress','check','aisolution','blob')),
  id TEXT NOT NULL CHECK (length(id) BETWEEN 1 AND 400),
  data TEXT NOT NULL,
  rev INTEGER NOT NULL,
  base INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, kind, id)
) WITHOUT ROWID;
CREATE INDEX records_rev ON records(user_id, rev);

CREATE TABLE files (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sha TEXT NOT NULL, part INTEGER NOT NULL, size INTEGER NOT NULL,
  PRIMARY KEY (user_id, sha, part)
) WITHOUT ROWID;
CREATE TABLE ai_usage (user_id TEXT NOT NULL, day TEXT NOT NULL, used INTEGER NOT NULL, PRIMARY KEY (user_id, day)) WITHOUT ROWID;
