CREATE TABLE files (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('video', 'subtitle', 'preview', 'output')),
  name TEXT NOT NULL,
  size INTEGER NOT NULL CHECK (size >= 0),
  mime TEXT NOT NULL,
  adapter TEXT NOT NULL,
  key TEXT NOT NULL,
  source_file_id TEXT REFERENCES files(id) ON DELETE SET NULL,
  origin_job_id TEXT,
  pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('ready', 'missing')),
  created_at INTEGER NOT NULL,
  UNIQUE (adapter, key)
);
CREATE INDEX files_created ON files(created_at DESC);
CREATE INDEX files_source ON files(source_file_id);

CREATE TABLE reservations (
  id TEXT PRIMARY KEY,
  owner_job_id TEXT,
  bytes INTEGER NOT NULL CHECK (bytes >= 0),
  created_at INTEGER NOT NULL
);
