CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('transfer', 'extract', 'analyse', 'preview', 'burn')),
  state TEXT NOT NULL CHECK (state IN ('queued', 'waiting', 'running', 'completed', 'failed', 'cancelled')),
  title TEXT NOT NULL,
  params_json TEXT NOT NULL,
  input_file_ids_json TEXT NOT NULL,
  output_file_ids_json TEXT NOT NULL DEFAULT '[]',
  progress REAL NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  phase TEXT,
  eta_seconds REAL,
  speed TEXT,
  wait_reason TEXT,
  error_summary TEXT,
  error_detail TEXT,
  attempt INTEGER NOT NULL,
  parent_job_id TEXT,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  finished_at INTEGER,
  note TEXT
);
CREATE INDEX jobs_schedule ON jobs (state, kind, created_at);
CREATE INDEX jobs_history ON jobs (finished_at);

CREATE TABLE pending_job_outputs (
  key TEXT PRIMARY KEY,
  workspace_path TEXT NOT NULL
);
