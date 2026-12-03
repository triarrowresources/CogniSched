-- CogniSched database schema (SQLite).
-- Follows the Chapter 3 ERD (USERS, TASKS, TASK_SESSIONS, PROCRASTINATION_ALERTS,
-- PRODUCTIVITY_PROFILES) plus four supporting tables: commitments (fixed classes),
-- reschedule_events (history of every automatic move), distraction_events (webcam
-- and tab cues) and the users' monitoring preferences stored on the user row.
-- All instants are stored as UTC ISO-8601 strings, e.g. 2026-11-30T02:00:00+00:00.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
    user_id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    timezone TEXT NOT NULL DEFAULT 'Asia/Kuala_Lumpur',
    preferred_study_start TEXT NOT NULL DEFAULT '09:00',
    preferred_study_end TEXT NOT NULL DEFAULT '22:00',
    difficulty_tolerance INTEGER NOT NULL DEFAULT 3 CHECK (difficulty_tolerance BETWEEN 1 AND 5),
    daily_budget_minutes INTEGER NOT NULL DEFAULT 240 CHECK (daily_budget_minutes BETWEEN 30 AND 960),
    focus_minutes INTEGER NOT NULL DEFAULT 50 CHECK (focus_minutes BETWEEN 10 AND 180),
    break_minutes INTEGER NOT NULL DEFAULT 10 CHECK (break_minutes BETWEEN 0 AND 60),
    peak_period TEXT NOT NULL DEFAULT 'morning' CHECK (peak_period IN ('morning', 'afternoon', 'evening', 'night')),
    monitor_settings TEXT NOT NULL DEFAULT '{}',
    app_settings TEXT NOT NULL DEFAULT '{}',
    chronotype TEXT,
    chronotype_score INTEGER,
    buddy_code TEXT,
    telegram_chat_id TEXT,
    telegram_link_code TEXT,
    telegram_link_expires TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
    task_id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    subject TEXT NOT NULL,
    task_type TEXT NOT NULL DEFAULT 'assignment',
    estimated_duration_minutes INTEGER NOT NULL CHECK (estimated_duration_minutes BETWEEN 5 AND 600),
    difficulty_level INTEGER NOT NULL CHECK (difficulty_level BETWEEN 1 AND 5),
    planned_start_time TEXT,
    planned_end_time TEXT,
    original_planned_start TEXT,
    deadline TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PLANNED' CHECK (status IN
        ('PLANNED', 'IN_PROGRESS', 'COMPLETED', 'OVERDUE', 'RESCHEDULED', 'AT_RISK', 'REVIEWED')),
    logged_minutes REAL NOT NULL DEFAULT 0,
    reschedule_count INTEGER NOT NULL DEFAULT 0,
    schedule_note TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    if_cue TEXT NOT NULL DEFAULT '',
    then_action TEXT NOT NULL DEFAULT '',
    parent_task_id INTEGER,
    is_sample INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    completed_at TEXT
);
CREATE INDEX IF NOT EXISTS tasks_user_status ON tasks(user_id, status);
CREATE INDEX IF NOT EXISTS tasks_user_plan ON tasks(user_id, planned_start_time);

CREATE TABLE IF NOT EXISTS task_sessions (
    session_id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id INTEGER NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    state TEXT NOT NULL CHECK (state IN ('active', 'paused', 'finished', 'discarded')),
    is_first_session INTEGER NOT NULL DEFAULT 0,
    planned_start_snapshot TEXT,
    planned_duration_snapshot INTEGER NOT NULL,
    actual_start_time TEXT NOT NULL,
    actual_end_time TEXT,
    last_resumed_at TEXT,
    active_seconds REAL NOT NULL DEFAULT 0,
    actual_duration_minutes REAL,
    start_deviation_minutes REAL,
    duration_deviation_ratio REAL,
    productivity_rating INTEGER CHECK (productivity_rating BETWEEN 1 AND 5),
    mental_effort INTEGER CHECK (mental_effort BETWEEN 1 AND 5),
    task_completed INTEGER NOT NULL DEFAULT 0,
    self_reported_delay INTEGER CHECK (self_reported_delay IN (0, 1)),
    reflection TEXT NOT NULL DEFAULT '',
    monitored_seconds INTEGER NOT NULL DEFAULT 0,
    distracted_seconds INTEGER NOT NULL DEFAULT 0,
    cue_count INTEGER NOT NULL DEFAULT 0,
    camera_score REAL,
    blended_rating REAL,
    auto_paused INTEGER NOT NULL DEFAULT 0,
    removed_seconds REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user_state ON task_sessions(user_id, state);
CREATE INDEX IF NOT EXISTS sessions_task ON task_sessions(task_id);

CREATE TABLE IF NOT EXISTS distraction_events (
    event_id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL REFERENCES task_sessions(session_id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    client_id TEXT NOT NULL,
    cue_type TEXT NOT NULL CHECK (cue_type IN
        ('no_face', 'looking_away', 'looking_down', 'eyes_closed', 'tab_hidden', 'yawn', 'self_reported',
         'phone_detected', 'gadget_detected', 'extra_person', 'camera_off', 'talking', 'zoning_out')),
    started_at TEXT NOT NULL,
    duration_seconds REAL NOT NULL DEFAULT 0,
    detail TEXT NOT NULL DEFAULT '',
    user_label TEXT CHECK (user_label IN ('distraction', 'study_reference', 'break', 'other')),
    created_at TEXT NOT NULL,
    UNIQUE (session_id, client_id)
);

CREATE TABLE IF NOT EXISTS procrastination_alerts (
    alert_id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    task_id INTEGER REFERENCES tasks(task_id) ON DELETE CASCADE,
    session_id INTEGER REFERENCES task_sessions(session_id) ON DELETE CASCADE,
    task_type TEXT NOT NULL DEFAULT '',
    alert_category TEXT NOT NULL CHECK (alert_category IN
        ('DELAYED_START', 'CHRONIC_PATTERN', 'UNDERESTIMATION', 'REPEATED_RESCHEDULE', 'AT_RISK', 'FOCUS_DRIFT')),
    dedupe_key TEXT NOT NULL,
    occurrence_count INTEGER NOT NULL DEFAULT 1,
    message TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    acknowledged INTEGER NOT NULL DEFAULT 0,
    user_verdict TEXT CHECK (user_verdict IN ('agree', 'disagree')),
    first_detected TEXT NOT NULL,
    last_updated TEXT NOT NULL,
    UNIQUE (user_id, alert_category, dedupe_key)
);

CREATE TABLE IF NOT EXISTS productivity_profiles (
    profile_id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    time_slot_start INTEGER NOT NULL CHECK (time_slot_start BETWEEN 0 AND 1410),
    session_count INTEGER NOT NULL DEFAULT 0,
    weighted_avg_score REAL NOT NULL,
    UNIQUE (user_id, time_slot_start)
);

CREATE TABLE IF NOT EXISTS commitments (
    commitment_id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    weekday INTEGER CHECK (weekday BETWEEN 0 AND 6),
    on_date TEXT,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    is_sample INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reschedule_events (
    event_id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id INTEGER NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    old_start TEXT,
    new_start TEXT,
    outcome TEXT NOT NULL CHECK (outcome IN ('RESCHEDULED', 'AT_RISK')),
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL
);

-- ---- Added in version 2 -------------------------------------------------------------------
-- Procrastination *prediction*: a delay-risk score made before each planned start, and the
-- real outcome filled in afterwards, so prediction accuracy can be reported in Chapter 4.
CREATE TABLE IF NOT EXISTS delay_predictions (
    prediction_id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    task_id INTEGER NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
    planned_start TEXT NOT NULL,
    risk_score INTEGER NOT NULL CHECK (risk_score BETWEEN 0 AND 100),
    risk_level TEXT NOT NULL CHECK (risk_level IN ('low', 'medium', 'high')),
    factors TEXT NOT NULL DEFAULT '[]',
    appraisal INTEGER CHECK (appraisal BETWEEN 1 AND 5),
    intervention TEXT NOT NULL DEFAULT '',
    response TEXT NOT NULL DEFAULT '',
    outcome_delayed INTEGER CHECK (outcome_delayed IN (0, 1)),
    start_offset_minutes REAL,
    created_at TEXT NOT NULL,
    resolved_at TEXT,
    UNIQUE (task_id, planned_start)
);
CREATE INDEX IF NOT EXISTS predictions_user ON delay_predictions(user_id, outcome_delayed);

-- Every reminder sent (Telegram or in-app) once only.
CREATE TABLE IF NOT EXISTS notification_log (
    log_id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    channel TEXT NOT NULL,
    kind TEXT NOT NULL,
    ref TEXT NOT NULL,
    sent_at TEXT NOT NULL,
    UNIQUE (user_id, channel, kind, ref)
);

-- Study buddies see each other's focus status (never video or task titles).
CREATE TABLE IF NOT EXISTS buddies (
    user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    buddy_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, buddy_id)
);

CREATE TABLE IF NOT EXISTS cheers (
    cheer_id INTEGER PRIMARY KEY AUTOINCREMENT,
    from_user INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    to_user INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    message TEXT NOT NULL,
    created_at TEXT NOT NULL,
    seen INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS cheers_inbox ON cheers(to_user, seen);
