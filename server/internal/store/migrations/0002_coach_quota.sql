-- 0002_coach_quota: the hourly analysis cap survives a restart (F3 review S6).
-- One row per analysis started; rows older than an hour are pruned on use.
CREATE TABLE coach_quota (
  user_id TEXT NOT NULL, -- no FK, like jobs: a deleted user's job must not error here
  at TEXT NOT NULL);
CREATE INDEX coach_quota_user_at ON coach_quota (user_id, at);
