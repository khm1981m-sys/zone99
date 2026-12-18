-- ZONE//99 leaderboard schema (the Worker also runs these statements lazily on first use)
CREATE TABLE IF NOT EXISTS scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  score INTEGER NOT NULL,
  kills INTEGER NOT NULL,
  placement INTEGER NOT NULL,
  result TEXT NOT NULL,
  damage INTEGER NOT NULL,
  survived INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  ip_hash TEXT,
  player_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_scores_rank ON scores(score DESC, kills DESC, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_scores_recent ON scores(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_scores_ip ON scores(ip_hash, created_at);
