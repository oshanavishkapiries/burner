CREATE TABLE download_links (
  id TEXT PRIMARY KEY,
  file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  token_enc BLOB NOT NULL,
  expires_at INTEGER,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX download_links_current ON download_links(file_id) WHERE revoked_at IS NULL;
CREATE INDEX download_links_file ON download_links(file_id);
