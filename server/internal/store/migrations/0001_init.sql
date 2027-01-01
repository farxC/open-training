-- 0001_init: complete data model of the Coach API (design §6).
CREATE TABLE users (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE devices (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, platform TEXT NOT NULL CHECK (platform IN ('ios','android','web')),
  token_hash BLOB NOT NULL UNIQUE, created_at TEXT NOT NULL, last_seen_at TEXT, revoked_at TEXT);
CREATE TABLE pairing_codes (
  code_hash BLOB PRIMARY KEY, user_id TEXT REFERENCES users(id) ON DELETE CASCADE, -- NULL = cria usuário
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT);

CREATE TABLE user_settings (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  model TEXT, goal TEXT CHECK (goal IN ('hipertrofia','forca','manutencao')),
  days_per_week INTEGER CHECK (days_per_week BETWEEN 1 AND 7),
  session_minutes INTEGER CHECK (session_minutes BETWEEN 15 AND 240),
  limitations TEXT CHECK (length(limitations) <= 500),
  birth_year INTEGER, training_start_date TEXT, updated_at TEXT NOT NULL);
CREATE TABLE openrouter_keys (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  ciphertext BLOB NOT NULL, nonce BLOB NOT NULL, key_version INTEGER NOT NULL,
  last4 TEXT NOT NULL, created_at TEXT NOT NULL, last_checked_at TEXT, last_status TEXT);

CREATE TABLE exercises (
  user_id TEXT NOT NULL, uuid TEXT NOT NULL, name TEXT NOT NULL, equipment TEXT NOT NULL,
  type TEXT NOT NULL, modality TEXT NOT NULL, is_custom INTEGER NOT NULL, is_archived INTEGER NOT NULL,
  parent_uuid TEXT, config_json TEXT NOT NULL, muscle_groups_json TEXT NOT NULL,
  updated_at TEXT NOT NULL, PRIMARY KEY (user_id, uuid));
CREATE TABLE sessions (
  user_id TEXT NOT NULL, uuid TEXT NOT NULL, date TEXT NOT NULL, name TEXT, notes TEXT,
  duration_seconds INTEGER, start_time TEXT, end_time TEXT, modality TEXT NOT NULL,
  split_uuid TEXT, unit_ordinal INTEGER, payload_hash BLOB NOT NULL, received_at TEXT NOT NULL,
  PRIMARY KEY (user_id, uuid));
CREATE INDEX sessions_user_date ON sessions(user_id, date);
CREATE TABLE session_exercises (
  user_id TEXT NOT NULL, session_uuid TEXT NOT NULL, exercise_uuid TEXT NOT NULL, "order" INTEGER NOT NULL,
  config_json TEXT NOT NULL, muscle_groups_json TEXT NOT NULL,
  PRIMARY KEY (user_id, session_uuid, exercise_uuid),
  FOREIGN KEY (user_id, session_uuid) REFERENCES sessions(user_id, uuid) ON DELETE CASCADE);
CREATE TABLE sets (
  user_id TEXT NOT NULL, session_uuid TEXT NOT NULL, exercise_uuid TEXT NOT NULL, set_number INTEGER NOT NULL,
  reps INTEGER NOT NULL, weight_kg REAL NOT NULL, rpe REAL, rir INTEGER, failure INTEGER NOT NULL, notes TEXT,
  distance_km REAL, duration_sec INTEGER, pace_sec INTEGER,
  PRIMARY KEY (user_id, session_uuid, exercise_uuid, set_number),
  FOREIGN KEY (user_id, session_uuid) REFERENCES sessions(user_id, uuid) ON DELETE CASCADE);
CREATE INDEX sets_user_exercise ON sets(user_id, exercise_uuid);
CREATE TABLE checkins (
  user_id TEXT NOT NULL, session_uuid TEXT NOT NULL,
  session_rpe INTEGER CHECK (session_rpe BETWEEN 1 AND 10),          -- esforço da sessão (sRPE, CR-10)
  sleep INTEGER, readiness INTEGER, soreness INTEGER, stress INTEGER,   -- 1..5, 1 = pior, 5 = melhor
  pain_region TEXT, pain_text TEXT CHECK (length(pain_text) <= 280), notes TEXT CHECK (length(notes) <= 500),
  created_at TEXT NOT NULL, PRIMARY KEY (user_id, session_uuid),
  FOREIGN KEY (user_id, session_uuid) REFERENCES sessions(user_id, uuid) ON DELETE CASCADE);
CREATE TABLE splits (
  user_id TEXT NOT NULL, uuid TEXT NOT NULL, json TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL, PRIMARY KEY (user_id, uuid));

CREATE TABLE jobs (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, ref_id TEXT NOT NULL, priority INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('queued','running','done','failed')),
  attempts INTEGER NOT NULL DEFAULT 0, run_after TEXT NOT NULL, locked_at TEXT, last_error TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX jobs_ready ON jobs(status, priority, run_after);
CREATE TABLE analyses (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('session','explain_exercise','propose_swap','propose_split')),
  session_uuid TEXT, exercise_uuid TEXT, request_json TEXT,
  status TEXT NOT NULL CHECK (status IN ('queued','running','done','failed','needs_key','needs_model')),
  stale INTEGER NOT NULL DEFAULT 0, model TEXT, rules_version INTEGER NOT NULL,
  detection_json TEXT, context_json TEXT, response_json TEXT,
  error_code TEXT, error_message TEXT, prompt_tokens INTEGER, completion_tokens INTEGER, cost_usd REAL,
  created_at TEXT NOT NULL, finished_at TEXT);
CREATE INDEX analyses_user_session ON analyses(user_id, session_uuid);
CREATE TABLE proposals (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, analysis_id TEXT NOT NULL REFERENCES analyses(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('swap','split')), payload_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','accepted','rejected','reverted','expired')),
  routine_hash TEXT NOT NULL,                                          -- hash da rotina espelhada na hora da proposta
  created_at TEXT NOT NULL, decided_at TEXT);
