-- A short-lived record prevents signed PUT retries from undoing a hard delete.
CREATE TABLE IF NOT EXISTS removed_uploads (
  key TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS removed_expiry ON removed_uploads(expires_at);
