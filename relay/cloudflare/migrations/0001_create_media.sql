CREATE TABLE media_objects (
  id TEXT NOT NULL PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  mime TEXT NOT NULL,
  total_bytes INTEGER NOT NULL,
  chunk_count INTEGER NOT NULL
);

CREATE TABLE media_chunks (
  id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  chunk_index INTEGER NOT NULL,
  payload BLOB NOT NULL,
  PRIMARY KEY (id, chunk_index)
);
CREATE INDEX media_chunks_expiry ON media_chunks (expires_at);

CREATE TABLE relay_usage_windows (
  window_start INTEGER NOT NULL PRIMARY KEY,
  uploaded_bytes INTEGER NOT NULL CHECK (uploaded_bytes >= 0),
  upload_count INTEGER NOT NULL CHECK (upload_count >= 0)
);