"""SQLite connection handling (one connection per request, foreign keys on)."""
from pathlib import Path
import sqlite3

from flask import current_app, g


def connect(path):
    connection = sqlite3.connect(path)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return connection


# Cue types added after version 1. If the stored CHECK constraint lacks any of them, the cue table is rebuilt.
NEWER_CUE_TYPES = ("phone_detected", "gadget_detected", "extra_person", "camera_off", "talking", "zoning_out")
PREVIOUS_CUES = "distraction_events_previous"

# Columns added after version 1. Existing databases get them with ALTER TABLE, so no data is lost.
MIGRATIONS = {
    "users": [("app_settings", "TEXT NOT NULL DEFAULT '{}'"), ("chronotype", "TEXT"), ("chronotype_score", "INTEGER"),
              ("buddy_code", "TEXT"), ("telegram_chat_id", "TEXT"), ("telegram_link_code", "TEXT"),
              ("telegram_link_expires", "TEXT")],
    "tasks": [("if_cue", "TEXT NOT NULL DEFAULT ''"), ("then_action", "TEXT NOT NULL DEFAULT ''"),
              ("parent_task_id", "INTEGER")],
    "task_sessions": [("camera_score", "REAL"), ("blended_rating", "REAL"),
                      ("auto_paused", "INTEGER NOT NULL DEFAULT 0"), ("removed_seconds", "REAL NOT NULL DEFAULT 0")],
}


def migrate(connection):
    for table, columns in MIGRATIONS.items():
        existing = {row[1] for row in connection.execute(f"PRAGMA table_info({table})")}
        if not existing:                                     # fresh database: schema.sql creates the full table
            continue
        for name, definition in columns:
            if name not in existing:
                connection.execute(f"ALTER TABLE {table} ADD COLUMN {name} {definition}")
    # SQLite cannot change a CHECK constraint in place. If distraction_events predates a newer cue type, move it
    # aside; schema.sql then creates the new table and copy_old_cues() moves the rows back.
    found = connection.execute("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'distraction_events'").fetchone()
    if found and any(f"'{kind}'" not in found[0] for kind in NEWER_CUE_TYPES):
        for (index,) in connection.execute("SELECT name FROM sqlite_master WHERE type = 'index' AND "
                                           "tbl_name = 'distraction_events' AND sql IS NOT NULL").fetchall():
            connection.execute(f"DROP INDEX {index}")
        connection.execute(f"ALTER TABLE distraction_events RENAME TO {PREVIOUS_CUES}")
    connection.commit()


def copy_old_cues(connection):
    if connection.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (PREVIOUS_CUES,)).fetchone():
        columns = ", ".join(row[1] for row in connection.execute(f"PRAGMA table_info({PREVIOUS_CUES})"))
        connection.commit()
        connection.execute("PRAGMA foreign_keys = OFF")                # copy rows exactly as they were
        try:
            connection.execute(f"INSERT INTO distraction_events ({columns}) SELECT {columns} FROM {PREVIOUS_CUES}")
            connection.execute(f"DROP TABLE {PREVIOUS_CUES}")
            connection.commit()
        finally:
            connection.execute("PRAGMA foreign_keys = ON")


def get_db():
    if "db" not in g:
        g.db = connect(current_app.config["DATABASE"])
    return g.db


def close_db(_error=None):
    connection = g.pop("db", None)
    if connection is not None:
        connection.close()


def init_db(app):
    Path(app.config["DATABASE"]).parent.mkdir(parents=True, exist_ok=True)
    connection = connect(app.config["DATABASE"])
    try:
        migrate(connection)                                  # upgrade an older database first, keeping its data
        connection.executescript(Path(app.root_path).parent.joinpath("schema.sql").read_text(encoding="utf-8"))
        copy_old_cues(connection)
        connection.execute("CREATE UNIQUE INDEX IF NOT EXISTS users_buddy_code ON users(buddy_code)")
        connection.commit()
    finally:
        connection.close()
    app.teardown_appcontext(close_db)


def rows(cursor):
    return [dict(row) for row in cursor.fetchall()]


def one(cursor):
    row = cursor.fetchone()
    return dict(row) if row is not None else None
