ALTER TABLE files ADD COLUMN analysis_state TEXT CHECK (analysis_state IN ('pending'));

CREATE TABLE subtitle_sources (
  subtitle_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  video_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  PRIMARY KEY (subtitle_id, video_id)
);
CREATE INDEX subtitle_sources_video ON subtitle_sources(video_id);

CREATE TABLE uploads (
  id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
  reservation_id TEXT NOT NULL,
  size INTEGER NOT NULL,
  offset INTEGER NOT NULL DEFAULT 0,
  activity INTEGER NOT NULL
);
