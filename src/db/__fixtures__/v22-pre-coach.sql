-- Frozen snapshot: schema_version 22 (after the history overview, before the Coach tables:
-- session_checkins, api_outbox, coach_analyses_cache, coach_applied_proposals, routine_splits.archived_at).
-- Never edit this file after creation — see docs/superpowers/specs/2026-07-14-migration-testing-design.md.

CREATE TABLE session_fit_imports (
    session_id INTEGER PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    uuid TEXT NOT NULL UNIQUE,
    activity_key TEXT NOT NULL UNIQUE,
    file_hash TEXT NOT NULL UNIQUE,
    payload TEXT NOT NULL
  );

CREATE TABLE session_health_connect (
    session_id INTEGER PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    uuid TEXT NOT NULL UNIQUE,
    source_scope TEXT NOT NULL,
    origin_app TEXT NOT NULL,
    external_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    UNIQUE(source_scope, origin_app, external_id)
  );

CREATE TABLE exercises (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    equipment TEXT NOT NULL,
    type TEXT NOT NULL,
    is_custom INTEGER NOT NULL DEFAULT 0,
    modality TEXT NOT NULL DEFAULT 'musculacao',
    uuid TEXT UNIQUE,
    -- Soft-delete. sets/session_exercises reference exercises(id) without
    -- cascade, so a real DELETE would strand history; archiving hides the
    -- exercise from pickers while leaving every logged set readable.
    is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1)),
    -- NULL for a root exercise. When set, this row is a grip/angle/equipment
    -- variation of the parent — its own independent config, muscle groups,
    -- sets, and history, per docs/superpowers/specs/2026-08-11-exercise-variations-design.md.
    parent_exercise_id INTEGER REFERENCES exercises(id),
    is_default_variation INTEGER NOT NULL DEFAULT 0 CHECK (is_default_variation IN (0, 1))
  );

CREATE TABLE exercise_muscle_groups (
    exercise_id INTEGER NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
    muscle_group TEXT NOT NULL,
    counting_factor REAL NOT NULL DEFAULT 1 CHECK (counting_factor IN (0.5, 1)),
    PRIMARY KEY (exercise_id, muscle_group)
  );

CREATE TABLE exercise_config (
    exercise_id INTEGER PRIMARY KEY REFERENCES exercises(id) ON DELETE CASCADE,
    resistance_curve TEXT NOT NULL DEFAULT 'descending'
      CHECK (resistance_curve IN ('ascending','descending','constant','bell')),
    load_type TEXT NOT NULL DEFAULT 'free'
      CHECK (load_type IN ('free','plate','pulley')),
    pulley_type TEXT CHECK (pulley_type IS NULL OR pulley_type IN ('mobile','fixed')),
    laterality TEXT NOT NULL DEFAULT 'bilateral'
      CHECK (laterality IN ('bilateral','unilateral')),
    rom TEXT NOT NULL DEFAULT 'full' CHECK (rom IN ('full','partial')),
    uses_bench INTEGER NOT NULL DEFAULT 0 CHECK (uses_bench IN (0, 1)),
    -- Degrees: 0 = flat, positive = incline, negative = decline. NULL when uses_bench = 0.
    bench_angle_degrees REAL CHECK (bench_angle_degrees IS NULL OR bench_angle_degrees BETWEEN -90 AND 90),
    -- NULL grip means "doesn't apply" (leg press, squat) rather than "unset".
    grip_type TEXT CHECK (grip_type IS NULL OR grip_type IN ('pronated','supinated','neutral','mixed')),
    grip_width TEXT CHECK (grip_width IS NULL OR grip_width IN ('close','medium','wide')),
    uses_bodyweight INTEGER NOT NULL DEFAULT 0 CHECK (uses_bodyweight IN (0, 1)),
    -- How to read the logged load. NULL when uses_bodyweight = 0.
    load_mode TEXT CHECK (load_mode IS NULL OR load_mode IN ('total','added','assisted'))
  );

CREATE TABLE session_exercise_config (
    session_exercise_id INTEGER PRIMARY KEY REFERENCES session_exercises(id) ON DELETE CASCADE,
    resistance_curve TEXT NOT NULL DEFAULT 'descending'
      CHECK (resistance_curve IN ('ascending','descending','constant','bell')),
    load_type TEXT NOT NULL DEFAULT 'free'
      CHECK (load_type IN ('free','plate','pulley')),
    pulley_type TEXT CHECK (pulley_type IS NULL OR pulley_type IN ('mobile','fixed')),
    laterality TEXT NOT NULL DEFAULT 'bilateral'
      CHECK (laterality IN ('bilateral','unilateral')),
    rom TEXT NOT NULL DEFAULT 'full' CHECK (rom IN ('full','partial')),
    uses_bench INTEGER NOT NULL DEFAULT 0 CHECK (uses_bench IN (0, 1)),
    bench_angle_degrees REAL CHECK (bench_angle_degrees IS NULL OR bench_angle_degrees BETWEEN -90 AND 90),
    grip_type TEXT CHECK (grip_type IS NULL OR grip_type IN ('pronated','supinated','neutral','mixed')),
    grip_width TEXT CHECK (grip_width IS NULL OR grip_width IN ('close','medium','wide')),
    uses_bodyweight INTEGER NOT NULL DEFAULT 0 CHECK (uses_bodyweight IN (0, 1)),
    load_mode TEXT CHECK (load_mode IS NULL OR load_mode IN ('total','added','assisted'))
  );

CREATE TABLE session_exercise_muscle_groups (
    session_exercise_id INTEGER NOT NULL REFERENCES session_exercises(id) ON DELETE CASCADE,
    muscle_group TEXT NOT NULL,
    counting_factor REAL NOT NULL DEFAULT 1 CHECK (counting_factor IN (0.5, 1)),
    PRIMARY KEY (session_exercise_id, muscle_group)
  );

CREATE TABLE sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    name TEXT,
    notes TEXT,
    duration_seconds INTEGER,
    start_time TEXT,
    end_time TEXT,
    photo_uri TEXT,
    modality TEXT NOT NULL DEFAULT 'musculacao',
    split_id INTEGER REFERENCES routine_splits(id) ON DELETE SET NULL,
    unit_id INTEGER REFERENCES routine_units(id) ON DELETE SET NULL,
    program_week_id INTEGER REFERENCES program_weeks(id) ON DELETE SET NULL,
    uuid TEXT UNIQUE
  );

CREATE TABLE session_photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    uri TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0
  );

CREATE TABLE session_exercises (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    exercise_id INTEGER NOT NULL REFERENCES exercises(id),
    "order" INTEGER NOT NULL DEFAULT 0,
    UNIQUE(session_id, exercise_id)
  );

CREATE TABLE sets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    exercise_id INTEGER NOT NULL REFERENCES exercises(id),
    set_number INTEGER NOT NULL,
    reps INTEGER NOT NULL,
    weight_kg REAL NOT NULL,
    rpe REAL,
    rir INTEGER,
    notes TEXT,
    distance_km REAL,
    duration_sec INTEGER,
    pace_sec INTEGER,
    failure INTEGER NOT NULL DEFAULT 0
  );

CREATE TABLE routine_splits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    mode TEXT NOT NULL,
    modality TEXT NOT NULL DEFAULT 'musculacao',
    anchor_date TEXT,
    rest_weekdays TEXT NOT NULL DEFAULT '',
    "order" INTEGER NOT NULL DEFAULT 0,
    uuid TEXT UNIQUE
  );

CREATE TABLE routine_units (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    split_id INTEGER NOT NULL REFERENCES routine_splits(id) ON DELETE CASCADE,
    ordinal INTEGER NOT NULL,
    label TEXT NOT NULL
  );

CREATE TABLE routine_unit_exercises (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    unit_id INTEGER NOT NULL REFERENCES routine_units(id) ON DELETE CASCADE,
    exercise_id INTEGER NOT NULL REFERENCES exercises(id),
    "order" INTEGER NOT NULL DEFAULT 0,
    target_sets INTEGER NOT NULL DEFAULT 3,
    target_reps INTEGER NOT NULL DEFAULT 8,
    target_reps_max INTEGER,
    target_weight_kg REAL,
    target_distance_km REAL,
    target_duration_min REAL,
    run_type TEXT,
    target_pace_sec INTEGER,
    interval_reps INTEGER,
    interval_work_sec INTEGER,
    interval_work_km REAL,
    interval_rest_sec INTEGER
  );

CREATE TABLE routine_overrides (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL
  );

CREATE TABLE user_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

CREATE TABLE user_profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    name TEXT,
    username TEXT,
    photo_uri TEXT,
    cover_photo_uri TEXT,
    birthdate TEXT,
    training_start_date TEXT,
    created_at TEXT NOT NULL
  );

CREATE TABLE training_programs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    split_id INTEGER NOT NULL REFERENCES routine_splits(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    total_weeks INTEGER NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 0,
    "order" INTEGER NOT NULL DEFAULT 0,
    setup_week_number INTEGER,
    started_at TEXT,
    uuid TEXT UNIQUE
  );

CREATE TABLE program_weeks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    program_id INTEGER NOT NULL REFERENCES training_programs(id) ON DELETE CASCADE,
    week_number INTEGER NOT NULL,
    label TEXT,
    UNIQUE(program_id, week_number)
  );

CREATE TABLE program_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    week_id INTEGER NOT NULL REFERENCES program_weeks(id) ON DELETE CASCADE,
    unit_id INTEGER NOT NULL REFERENCES routine_units(id) ON DELETE CASCADE,
    exercise_id INTEGER NOT NULL REFERENCES exercises(id),
    target_sets INTEGER,
    target_reps INTEGER,
    target_reps_max INTEGER,
    target_weight_kg REAL,
    target_distance_km REAL,
    target_duration_min REAL,
    run_type TEXT,
    target_pace_sec INTEGER,
    interval_reps INTEGER,
    interval_work_sec INTEGER,
    interval_work_km REAL,
    interval_rest_sec INTEGER,
    UNIQUE(week_id, unit_id, exercise_id)
  );

CREATE UNIQUE INDEX idx_one_default_variation_per_parent
     ON exercises(parent_exercise_id) WHERE is_default_variation = 1;

INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (1, 'Barbell Bench Press', 'barbell', 'compound', 0, 'musculacao', 'c588b943f23bcabfb2095ced284fcc13', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (2, 'Incline Barbell Bench Press', 'barbell', 'compound', 0, 'musculacao', '264f0519494a9d0d0a54288d8ceace14', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (3, 'Decline Barbell Bench Press', 'barbell', 'compound', 0, 'musculacao', 'bed55d104f5ad98e60a518b096410a83', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (4, 'Dumbbell Bench Press', 'dumbbell', 'compound', 0, 'musculacao', '65cf14168af6f332be6397c7f5056a5d', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (5, 'Incline Dumbbell Fly', 'dumbbell', 'isolation', 0, 'musculacao', '9f70e0ae038a72d482fb3b8eb4dcee16', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (6, 'Cable Crossover', 'cable', 'isolation', 0, 'musculacao', 'dd313c9e4570177b30ae8ffeae191bf5', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (7, 'Pec Deck', 'machine', 'isolation', 0, 'musculacao', '61ab7189016b5fce4c673e97d7cfeed9', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (8, 'Push-Up', 'bodyweight', 'compound', 0, 'musculacao', '47314509d18e9ec6e4e92e37c0923055', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (9, 'Deadlift', 'barbell', 'compound', 0, 'musculacao', '9968fd7e2b286b19f5583924c159406d', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (10, 'Barbell Row', 'barbell', 'compound', 0, 'musculacao', '204ccb15bd878b478ed945e64344ca8d', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (11, 'Pull-Up', 'bodyweight', 'compound', 0, 'musculacao', '4a1a2f4132a979a22290d6bc285c2129', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (12, 'Chin-Up', 'bodyweight', 'compound', 0, 'musculacao', '0d5fd0d02a9fa77c41ba14078352b353', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (13, 'Lat Pulldown', 'machine', 'compound', 0, 'musculacao', '22f2915c31b5888bf4dfc2ecac9c5dbf', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (14, 'Seated Cable Row', 'cable', 'compound', 0, 'musculacao', '6e144c7bca9b076259e70d05a55aa067', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (15, 'T-Bar Row', 'barbell', 'compound', 0, 'musculacao', 'eb22d3f564173fc6b9c4b56aadc56086', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (16, 'Single-Arm Dumbbell Row', 'dumbbell', 'compound', 0, 'musculacao', 'be7a56ef200e45b0e7cee39ffc976b35', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (17, 'Face Pull', 'cable', 'isolation', 0, 'musculacao', 'eeba16c4ab71b4e6c9797a2b6c25f1e4', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (18, 'Straight-Arm Pulldown', 'cable', 'isolation', 0, 'musculacao', '46d2f3c971024764ae75079f653f8525', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (19, 'Barbell Overhead Press', 'barbell', 'compound', 0, 'musculacao', 'f08a4ee6c43779e9681eac9345bd8bde', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (20, 'Dumbbell Shoulder Press', 'dumbbell', 'compound', 0, 'musculacao', 'bf5d5f31b7d6833b4218153882cbbfe4', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (21, 'Arnold Press', 'dumbbell', 'compound', 0, 'musculacao', 'e86aa480f8f72a0d15374af522521b7e', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (22, 'Lateral Raise', 'dumbbell', 'isolation', 0, 'musculacao', 'e4ebfd874f26634e0234ab533f19f491', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (23, 'Cable Lateral Raise', 'cable', 'isolation', 0, 'musculacao', '91efce4531b99a2b5e43921987b2543d', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (24, 'Front Raise', 'dumbbell', 'isolation', 0, 'musculacao', '66186692e11eea0738b0b84c79329dae', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (25, 'Rear Delt Fly', 'dumbbell', 'isolation', 0, 'musculacao', '268a868d52467a3167ed93f93c93ad6a', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (26, 'Barbell Curl', 'barbell', 'isolation', 0, 'musculacao', '4580dfbdcb7db6698013a63e46c934b7', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (27, 'EZ-Bar Curl', 'barbell', 'isolation', 0, 'musculacao', '739be65bb92fe61c2ebbfcb85fe2e7a6', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (28, 'Dumbbell Curl', 'dumbbell', 'isolation', 0, 'musculacao', '7490bcb26abd58b1488f4792a06bfe0c', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (29, 'Hammer Curl', 'dumbbell', 'isolation', 0, 'musculacao', '0bb4f7893fc03606a1b0bd7c386221e4', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (30, 'Preacher Curl', 'machine', 'isolation', 0, 'musculacao', '69a17b0f022bdc140532c28152df25aa', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (31, 'Concentration Curl', 'dumbbell', 'isolation', 0, 'musculacao', '7abeac7b56316db0d0d1f2a878b33b44', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (32, 'Cable Curl', 'cable', 'isolation', 0, 'musculacao', '9fb214d29e95de92be1dec3c502aea0d', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (33, 'Close-Grip Bench Press', 'barbell', 'compound', 0, 'musculacao', 'ce7f78b46ea03c080f3c65292e3c0027', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (34, 'Dips', 'bodyweight', 'compound', 0, 'musculacao', 'aa2383e697779a6dbdd384929523f52c', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (35, 'Skull Crusher', 'barbell', 'isolation', 0, 'musculacao', '918379f1ea9c256e052e6af69c9368ad', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (36, 'Tricep Pushdown', 'cable', 'isolation', 0, 'musculacao', 'db739d7ead915d2e030b475fee839d18', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (37, 'Overhead Tricep Extension', 'dumbbell', 'isolation', 0, 'musculacao', '368fbbb87a1abf689fac2360917f9f2a', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (38, 'Diamond Push-Up', 'bodyweight', 'compound', 0, 'musculacao', '123729fa5863e0c53a2c49e28ae58f80', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (39, 'Barbell Back Squat', 'barbell', 'compound', 0, 'musculacao', 'fa19441139f083c7c47b58fedf7e0b2d', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (40, 'Front Squat', 'barbell', 'compound', 0, 'musculacao', '2b560d762a06024f8ccaefd0089870a3', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (41, 'Leg Press', 'machine', 'compound', 0, 'musculacao', '371be94983e1d0a813685a6e68596d5a', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (42, 'Romanian Deadlift', 'barbell', 'compound', 0, 'musculacao', '7f27a2c07649ad3bb1eb3a8a34005193', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (43, 'Hack Squat', 'machine', 'compound', 0, 'musculacao', '10d1826bbc7228ee5424282ac1a45be5', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (44, 'Bulgarian Split Squat', 'dumbbell', 'compound', 0, 'musculacao', '0f28b6c469e4b13f0a4eaafa2fd3125c', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (45, 'Walking Lunge', 'dumbbell', 'compound', 0, 'musculacao', 'f94c5e7aa9cdc9baea245896e98ec920', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (46, 'Leg Extension', 'machine', 'isolation', 0, 'musculacao', '9fa5aa5b600d43e67a2e7e2e7e509698', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (47, 'Lying Leg Curl', 'machine', 'isolation', 0, 'musculacao', '6378956703ebdfca8e3766588669b333', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (48, 'Seated Leg Curl', 'machine', 'isolation', 0, 'musculacao', '085525cd776c48dedad42ce2939add48', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (49, 'Standing Calf Raise', 'machine', 'isolation', 0, 'musculacao', '03f00a8c2f1899be1fdd9fb6ec2e6f48', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (50, 'Seated Calf Raise', 'machine', 'isolation', 0, 'musculacao', 'b32d027d32b3fa0009c68cd0e8a99c20', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (51, 'Hip Thrust', 'barbell', 'compound', 0, 'musculacao', '010e995bc5438e1287d7a457a5975482', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (52, 'Glute Bridge', 'bodyweight', 'compound', 0, 'musculacao', 'bb5315a8e395dda276172a977b4e56f5', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (53, 'Cable Kickback', 'cable', 'isolation', 0, 'musculacao', 'c00ca5ea6a0ff5e5dcf66f45fa97953f', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (54, 'Hip Abduction Machine', 'machine', 'isolation', 0, 'musculacao', '086969a2339672e25ca24b461c68dac3', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (55, 'Sumo Deadlift', 'barbell', 'compound', 0, 'musculacao', '4e68cdda071c11e3af26b228b3bbafdf', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (56, 'Plank', 'bodyweight', 'isolation', 0, 'musculacao', '622a42a584856ac401efd8c02dfa89d7', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (57, 'Crunch', 'bodyweight', 'isolation', 0, 'musculacao', 'b016c2f49507ad8a5f6dafd361604947', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (58, 'Cable Crunch', 'cable', 'isolation', 0, 'musculacao', 'bb2e49b1dc251bec8116fca3aa65c267', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (59, 'Hanging Leg Raise', 'bodyweight', 'compound', 0, 'musculacao', '60c7d0e87020b591a249bcbad6f03faa', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (60, 'Ab Wheel Rollout', 'other', 'compound', 0, 'musculacao', '2783e89b7b6f75d2e5edcf7c3f4df464', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (61, 'Russian Twist', 'bodyweight', 'isolation', 0, 'musculacao', 'ed5f72e6a63b68728709f7942fd051a4', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (62, 'Kettlebell Swing', 'kettlebell', 'compound', 0, 'musculacao', '438998c38e7f27e7ba31607f4ef575bb', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (63, 'Thruster', 'barbell', 'compound', 0, 'musculacao', '424533a85aae3b7a7c9112043d863f57', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (64, 'Burpee', 'bodyweight', 'compound', 0, 'musculacao', '49796316305dc098602496e260b35d50', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (65, 'Power Clean', 'barbell', 'compound', 0, 'musculacao', '862201e96c4de07acf1d229d202e9e89', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (66, 'Treadmill Run', 'machine', 'compound', 0, 'musculacao', 'e228847998d5923f430403e7537102db', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (67, 'Rowing Machine', 'machine', 'compound', 0, 'musculacao', '76a0ba99b0c587a3fddb1c12c05f51cb', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (68, 'Stationary Bike', 'machine', 'compound', 0, 'musculacao', '7ad771c52e3fd10ce8a3329edd976601', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (69, 'Jump Rope', 'other', 'compound', 0, 'musculacao', '20999b4199e9bfcb72f74a2596078841', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (70, 'Stair Master', 'machine', 'compound', 0, 'musculacao', '9382b34dea7cf34114d1566fa3ecda1f', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (71, 'Correr', 'bodyweight', 'compound', 0, 'corrida', '02c018e68783944e1860252ecc0d2059', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (72, 'Pedalar', 'bodyweight', 'compound', 0, 'ciclismo', '970fcb56a4cdc6a3d27b19fbd0de100f', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (73, 'Nadar', 'bodyweight', 'compound', 0, 'natacao', '0437246866f891a7d338e041615ec346', 0, NULL, 0);
INSERT INTO "exercises" ("id", "name", "equipment", "type", "is_custom", "modality", "uuid", "is_archived", "parent_exercise_id", "is_default_variation") VALUES (74, 'Caminhar', 'bodyweight', 'compound', 0, 'caminhada', '43395f447f45976bce760e1e797f7b88', 0, NULL, 0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (1, 'chest', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (1, 'triceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (1, 'shoulders', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (2, 'chest', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (2, 'shoulders', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (2, 'triceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (3, 'chest', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (3, 'triceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (4, 'chest', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (4, 'shoulders', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (4, 'triceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (5, 'chest', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (6, 'chest', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (7, 'chest', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (8, 'chest', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (8, 'triceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (8, 'shoulders', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (9, 'back', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (9, 'glutes', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (9, 'femoral', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (10, 'back', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (10, 'biceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (11, 'back', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (11, 'biceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (12, 'back', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (12, 'biceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (13, 'back', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (13, 'biceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (14, 'back', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (14, 'biceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (15, 'back', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (15, 'biceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (16, 'back', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (16, 'biceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (17, 'shoulders', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (17, 'back', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (18, 'back', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (19, 'shoulders', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (19, 'triceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (20, 'shoulders', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (20, 'triceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (21, 'shoulders', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (21, 'triceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (22, 'shoulders', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (23, 'shoulders', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (24, 'shoulders', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (25, 'shoulders', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (26, 'biceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (27, 'biceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (28, 'biceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (29, 'biceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (30, 'biceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (31, 'biceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (32, 'biceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (33, 'triceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (33, 'chest', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (33, 'shoulders', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (34, 'triceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (34, 'chest', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (34, 'shoulders', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (35, 'triceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (36, 'triceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (37, 'triceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (38, 'triceps', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (38, 'chest', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (38, 'shoulders', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (39, 'legs', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (39, 'glutes', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (39, 'core', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (40, 'legs', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (40, 'glutes', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (40, 'core', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (41, 'legs', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (41, 'glutes', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (42, 'femoral', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (42, 'glutes', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (42, 'back', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (43, 'legs', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (43, 'glutes', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (44, 'legs', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (44, 'glutes', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (45, 'legs', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (45, 'glutes', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (46, 'legs', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (47, 'femoral', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (48, 'femoral', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (49, 'calves', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (50, 'calves', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (51, 'glutes', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (51, 'femoral', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (52, 'glutes', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (52, 'femoral', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (53, 'glutes', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (54, 'glutes', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (55, 'glutes', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (55, 'femoral', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (55, 'legs', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (56, 'core', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (57, 'core', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (58, 'core', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (59, 'core', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (60, 'core', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (60, 'shoulders', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (61, 'core', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (62, 'full_body', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (63, 'full_body', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (64, 'full_body', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (65, 'full_body', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (66, 'cardio', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (67, 'cardio', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (68, 'cardio', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (69, 'cardio', 1.0);
INSERT INTO "exercise_muscle_groups" ("exercise_id", "muscle_group", "counting_factor") VALUES (70, 'cardio', 1.0);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (1, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (2, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (3, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (4, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (5, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (6, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (7, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (8, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (9, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (10, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (11, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (12, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (13, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (14, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (15, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (16, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (17, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (18, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (19, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (20, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (21, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (22, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (23, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (24, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (25, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (26, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (27, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (28, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (29, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (30, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (31, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (32, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (33, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (34, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (35, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (36, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (37, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (38, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (39, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (40, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (41, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (42, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (43, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (44, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (45, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (46, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (47, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (48, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (49, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (50, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (51, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (52, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (53, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (54, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (55, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (56, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (57, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (58, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (59, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (60, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (61, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (62, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (63, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (64, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (65, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (66, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (67, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (68, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (69, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (70, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (71, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (72, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (73, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "exercise_config" ("exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (74, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "session_exercise_config" ("session_exercise_id", "resistance_curve", "load_type", "pulley_type", "laterality", "rom", "uses_bench", "bench_angle_degrees", "grip_type", "grip_width", "uses_bodyweight", "load_mode") VALUES (1, 'descending', 'free', NULL, 'bilateral', 'full', 0, NULL, NULL, NULL, 0, NULL);
INSERT INTO "session_exercise_muscle_groups" ("session_exercise_id", "muscle_group", "counting_factor") VALUES (1, 'chest', 1.0);
INSERT INTO "sessions" ("id", "date", "name", "notes", "duration_seconds", "start_time", "end_time", "photo_uri", "modality", "split_id", "unit_id", "program_week_id", "uuid") VALUES (1, '2026-12-28', 'Push', 'boa sessao', 3300, '2026-12-28T18:00:00.000Z', '2026-12-28T18:55:00.000Z', NULL, 'musculacao', 1, 1, NULL, 'sess-1');
INSERT INTO "sessions" ("id", "date", "name", "notes", "duration_seconds", "start_time", "end_time", "photo_uri", "modality", "split_id", "unit_id", "program_week_id", "uuid") VALUES (2, '2026-12-29', 'Corrida leve', NULL, 1800, NULL, NULL, NULL, 'corrida', NULL, NULL, NULL, 'sess-2');
INSERT INTO "session_exercises" ("id", "session_id", "exercise_id", "order") VALUES (1, 1, 1, 0);
INSERT INTO "sets" ("id", "session_id", "exercise_id", "set_number", "reps", "weight_kg", "rpe", "rir", "notes", "distance_km", "duration_sec", "pace_sec", "failure") VALUES (1, 1, 1, 1, 8, 60.0, 8.0, 2, NULL, NULL, NULL, NULL, 0);
INSERT INTO "sets" ("id", "session_id", "exercise_id", "set_number", "reps", "weight_kg", "rpe", "rir", "notes", "distance_km", "duration_sec", "pace_sec", "failure") VALUES (2, 1, 1, 2, 7, 60.0, 9.0, 1, NULL, NULL, NULL, NULL, 0);
INSERT INTO "sets" ("id", "session_id", "exercise_id", "set_number", "reps", "weight_kg", "rpe", "rir", "notes", "distance_km", "duration_sec", "pace_sec", "failure") VALUES (3, 1, 1, 3, 6, 60.0, NULL, NULL, NULL, NULL, NULL, NULL, 1);
INSERT INTO "routine_splits" ("id", "name", "mode", "modality", "anchor_date", "rest_weekdays", "order", "uuid") VALUES (1, 'Push Pull Legs', 'cycle', 'musculacao', '2026-12-01', '', 0, 'split-1');
INSERT INTO "routine_splits" ("id", "name", "mode", "modality", "anchor_date", "rest_weekdays", "order", "uuid") VALUES (2, 'Full body', 'weekly', 'musculacao', NULL, '0,6', 1, 'split-2');
INSERT INTO "routine_units" ("id", "split_id", "ordinal", "label") VALUES (1, 1, 0, 'Push');
INSERT INTO "routine_unit_exercises" ("id", "unit_id", "exercise_id", "order", "target_sets", "target_reps", "target_reps_max", "target_weight_kg", "target_distance_km", "target_duration_min", "run_type", "target_pace_sec", "interval_reps", "interval_work_sec", "interval_work_km", "interval_rest_sec") VALUES (1, 1, 1, 0, 3, 8, 10, 60.0, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO "user_meta" ("key", "value") VALUES ('schema_version', '22');
INSERT INTO "user_profile" ("id", "name", "username", "photo_uri", "cover_photo_uri", "birthdate", "training_start_date", "created_at") VALUES (1, 'Atleta', NULL, NULL, NULL, NULL, '2024-03-01', '2027-01-01T16:33:51.765Z');
