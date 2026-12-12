-- Hevy workouts, set by set (data/README.md). PRIVATE: these tables hold
-- times, weights and titles. Only aggregates leave D1: the snapshot (the
-- site's src/data/hevy.json) and the tools.

-- One row a workout. Times are Hevy's ISO strings, UTC.
CREATE TABLE hevy_workouts (
	id TEXT PRIMARY KEY,
	title TEXT,
	start_time TEXT NOT NULL,
	end_time TEXT,
	updated_at TEXT
);
CREATE INDEX hevy_workouts_start ON hevy_workouts (start_time);

-- Every set of every exercise of every workout, in order. A workout's sets
-- are replaced whole when it's synced again, so an edit in Hevy lands.
CREATE TABLE hevy_sets (
	workout_id TEXT NOT NULL,
	exercise_index INTEGER NOT NULL,
	set_index INTEGER NOT NULL,
	exercise_template_id TEXT NOT NULL,
	exercise_title TEXT,
	superset_id INTEGER,
	set_type TEXT,
	weight_kg REAL,
	reps INTEGER,
	distance_meters REAL,
	duration_seconds REAL,
	rpe REAL,
	PRIMARY KEY (workout_id, exercise_index, set_index)
);
CREATE INDEX hevy_sets_template ON hevy_sets (exercise_template_id);

-- The exercise templates the workouts use. secondary_muscle_groups is a JSON
-- array. A template Hevy no longer has (a deleted custom exercise) is
-- removed, and its sets count for nothing, as in tools/hevy/lib.mjs.
CREATE TABLE hevy_templates (
	id TEXT PRIMARY KEY,
	title TEXT,
	type TEXT,
	primary_muscle_group TEXT,
	secondary_muscle_groups TEXT NOT NULL DEFAULT '[]',
	equipment TEXT,
	is_custom INTEGER
);

-- 'username' and 'profile_url' (what the card links to), 'synced_at'.
CREATE TABLE hevy_state (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL
);
