CREATE TABLE system_benchmark (
  cpu_count INTEGER NOT NULL,
  codec TEXT NOT NULL CHECK (codec IN ('h264', 'h265')),
  speed TEXT NOT NULL CHECK (speed IN ('fastest', 'faster', 'balanced', 'quality')),
  fps REAL NOT NULL CHECK (fps > 0),
  measured_at INTEGER NOT NULL,
  PRIMARY KEY (cpu_count, codec, speed)
);
