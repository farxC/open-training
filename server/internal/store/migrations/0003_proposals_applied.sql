-- 0003_proposals_applied: what the app reports when a proposal is decided
-- (appliedSplitUuid, createdExerciseUuids), plus the indexes the proposal
-- lists use (F5.1).
ALTER TABLE proposals ADD COLUMN applied_json TEXT;
CREATE INDEX proposals_user_status ON proposals(user_id, status);
CREATE INDEX proposals_analysis ON proposals(analysis_id);
