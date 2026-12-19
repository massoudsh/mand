CREATE TABLE IF NOT EXISTS policy (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  data TEXT NOT NULL,
  version INTEGER NOT NULL CHECK(version >= 1),
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS decision_actions (
  decision_id TEXT PRIMARY KEY REFERENCES decisions(id),
  state TEXT NOT NULL CHECK(state IN ('approved','rejected','deferred','executed')),
  reason TEXT,
  actor TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  reserved_cost INTEGER NOT NULL DEFAULT 0 CHECK(reserved_cost >= 0),
  receipt TEXT
);
CREATE TABLE IF NOT EXISTS decision_events (
  id INTEGER PRIMARY KEY,
  decision_id TEXT NOT NULL,
  actor TEXT,
  event TEXT NOT NULL,
  detail TEXT,
  timestamp TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS decision_events_recent ON decision_events(id DESC);
CREATE TABLE IF NOT EXISTS decision_requests (
  key TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  operation TEXT NOT NULL,
  digest TEXT NOT NULL,
  response TEXT NOT NULL
);
