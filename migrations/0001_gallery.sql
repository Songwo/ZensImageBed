-- No credentials or image bytes belong in the public bucket's control files.
CREATE TABLE IF NOT EXISTS images (
  key TEXT PRIMARY KEY,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL CHECK (size > 0),
  width INTEGER,
  height INTEGER,
  uploaded_at INTEGER NOT NULL,
  sort_at TEXT NOT NULL,
  folder TEXT,
  tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags)),
  exif TEXT,
  favorite INTEGER NOT NULL DEFAULT 0,
  deleted_at INTEGER,
  source TEXT NOT NULL DEFAULT 'web',
  digest TEXT
);
CREATE INDEX IF NOT EXISTS images_timeline ON images(deleted_at, sort_at DESC, key DESC);
CREATE INDEX IF NOT EXISTS images_folder ON images(folder, deleted_at, sort_at DESC, key DESC);
CREATE INDEX IF NOT EXISTS images_starred ON images(favorite, deleted_at, sort_at DESC, key DESC);
CREATE INDEX IF NOT EXISTS images_date ON images(uploaded_at);
CREATE INDEX IF NOT EXISTS images_content ON images(digest) WHERE digest IS NOT NULL;

CREATE TABLE IF NOT EXISTS image_tags (
  image_key TEXT NOT NULL REFERENCES images(key) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  PRIMARY KEY(image_key, tag)
);
CREATE INDEX IF NOT EXISTS image_tags_by_tag ON image_tags(tag, image_key);
CREATE TRIGGER IF NOT EXISTS tags_on_insert AFTER INSERT ON images BEGIN
  INSERT OR IGNORE INTO image_tags SELECT NEW.key, value FROM json_each(NEW.tags);
END;
CREATE TRIGGER IF NOT EXISTS tags_on_update AFTER UPDATE OF tags ON images BEGIN
  DELETE FROM image_tags WHERE image_key = NEW.key;
  INSERT OR IGNORE INTO image_tags SELECT NEW.key, value FROM json_each(NEW.tags);
END;

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  preview TEXT NOT NULL,
  digest TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  uses INTEGER NOT NULL DEFAULT 0,
  revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS preferences (
  id TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS request_limits (
  id TEXT PRIMARY KEY,
  window INTEGER NOT NULL,
  hits INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS limits_age ON request_limits(window);
