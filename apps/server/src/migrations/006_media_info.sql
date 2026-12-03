CREATE TABLE media_info (
  file_id TEXT PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
  json TEXT NOT NULL,
  damaged_tail INTEGER NOT NULL CHECK (damaged_tail IN (0, 1)),
  analysed_at INTEGER NOT NULL
);

CREATE INDEX jobs_analyse_file ON jobs (json_extract(params_json, '$.fileId'))
  WHERE kind = 'analyse';
