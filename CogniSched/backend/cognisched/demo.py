"""Clearly labelled sample data for demonstrations. Never mixed silently with real records:
every sample task/commitment has is_sample = 1 and can be removed in one click."""
from datetime import timedelta
import random

from flask import Blueprint, jsonify

from .auth import current_user, login_required
from .db import get_db
from .engines import procrastination
from .engines.cognitive_load import rebuild_profile
from .engines.scheduler import Prefs, reschedule_overdue
from .tasks import plan_fields
from .timeutil import iso, local_at, now_utc

bp = Blueprint("demo", __name__, url_prefix="/api/demo")

PATTERNS = [
    # subject, type, planned local minute, delay range, rating range, difficulty, estimate, overrun range
    ("Final Year Project", "project", 20 * 60, (15, 95), (2, 3), 4, 90, (1.0, 1.6)),
    ("Data Structures", "coding", 9 * 60 + 30, (-5, 20), (4, 5), 4, 60, (0.9, 1.3)),
    ("Mobile Computing", "assignment", 14 * 60, (5, 45), (3, 4), 3, 60, (0.8, 1.2)),
    ("Statistics", "revision", 16 * 60 + 30, (0, 40), (3, 4), 2, 45, (1.1, 1.65)),
]
CUES = ("looking_down", "looking_away", "no_face", "tab_hidden")


@bp.post("/seed")
@login_required
def seed():
    user, now, db = current_user(), now_utc(), get_db()
    uid = user["user_id"]
    if db.execute("SELECT 1 FROM tasks WHERE user_id = ? AND is_sample = 1", (uid,)).fetchone():
        return jsonify(error="Sample data is already loaded."), 409
    prefs = Prefs.from_user(user)
    rng = random.Random(uid * 7919)
    today = now.astimezone(prefs.tz).date()
    stamp = iso(now)
    for offset in range(21, 0, -1):
        day = today - timedelta(days=offset)
        for subject, kind, minute, delay, score, difficulty, estimate, overrun in rng.sample(PATTERNS, 2 if offset % 3 else 1):
            planned = local_at(day, minute, prefs.tz)
            actual = planned + timedelta(minutes=rng.randint(*delay))
            minutes = round(estimate * rng.uniform(*overrun), 1)
            end = actual + timedelta(minutes=minutes)
            cursor = db.execute(
                "INSERT INTO tasks (user_id, title, subject, task_type, estimated_duration_minutes, difficulty_level, "
                "planned_start_time, planned_end_time, original_planned_start, deadline, status, logged_minutes, "
                "schedule_note, is_sample, created_at, updated_at, completed_at) VALUES "
                "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?, 'Sample record', 1, ?, ?, ?)",
                (uid, f"{subject}: sample session {22 - offset}", subject, kind, estimate, difficulty, iso(planned),
                 iso(planned + timedelta(minutes=estimate)), iso(planned), iso(planned + timedelta(days=2)), minutes,
                 iso(planned - timedelta(days=2)), iso(end), iso(end)))
            monitored = int(minutes * 60) if rng.random() < 0.7 else 0
            distracted = int(monitored * rng.uniform(0.03, 0.28)) if monitored else 0
            session = db.execute(
                "INSERT INTO task_sessions (task_id, user_id, state, is_first_session, planned_start_snapshot, "
                "planned_duration_snapshot, actual_start_time, actual_end_time, active_seconds, actual_duration_minutes, "
                "start_deviation_minutes, duration_deviation_ratio, productivity_rating, mental_effort, task_completed, "
                "self_reported_delay, monitored_seconds, distracted_seconds, cue_count, created_at) VALUES "
                "(?, ?, 'finished', 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)",
                (cursor.lastrowid, uid, iso(planned), estimate, iso(actual), iso(end), minutes * 60, minutes,
                 round((actual - planned).total_seconds() / 60, 1), round(minutes / estimate, 2), rng.randint(*score),
                 min(5, difficulty + rng.randint(-1, 1)), int((actual - planned).total_seconds() > 1800), monitored,
                 distracted, 0, iso(actual)))
            cue_total = 0
            remaining = distracted
            settle = rng.randint(15 * 60, 35 * 60)          # realistic: the first drift comes after a settled stretch
            while monitored and remaining > 20:
                length = min(remaining, rng.randint(20, 160))
                low = min(settle, max(60, monitored - length - 1))
                at = actual + timedelta(seconds=rng.randint(low, max(low + 1, monitored - length)))
                db.execute("INSERT INTO distraction_events (session_id, user_id, client_id, cue_type, started_at, "
                           "duration_seconds, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, 'Sample cue', ?)",
                           (session.lastrowid, uid, f"sample-{session.lastrowid}-{cue_total}", rng.choice(CUES),
                            iso(at), length, stamp))
                remaining -= length
                cue_total += 1
            db.execute("UPDATE task_sessions SET cue_count = ? WHERE session_id = ?", (cue_total, session.lastrowid))

    yesterday = local_at(today - timedelta(days=1), 19 * 60, prefs.tz)
    db.execute(
        "INSERT INTO tasks (user_id, title, subject, task_type, estimated_duration_minutes, difficulty_level, "
        "planned_start_time, planned_end_time, original_planned_start, deadline, status, reschedule_count, schedule_note, "
        "is_sample, created_at, updated_at) VALUES (?, 'Draft Chapter 4 results (sample, missed yesterday)', "
        "'Final Year Project', 'project', 60, 4, ?, ?, ?, ?, 'PLANNED', 1, 'Sample record', 1, ?, ?)",
        (uid, iso(yesterday), iso(yesterday + timedelta(hours=1)), iso(yesterday - timedelta(days=1)),
         iso(now + timedelta(days=4)), stamp, stamp))
    for title, day, start, end in (("Mobile Computing lecture (sample)", 0, "10:00", "12:00"),
                                   ("Mobile Computing lecture (sample)", 2, "10:00", "12:00"),
                                   ("Part-time shift (sample)", 5, "14:00", "18:00")):
        db.execute("INSERT INTO commitments (user_id, title, weekday, start_time, end_time, is_sample, created_at) "
                   "VALUES (?, ?, ?, ?, ?, 1, ?)", (uid, title, day, start, end, stamp))
    rebuild_profile(db, uid, prefs.tz)
    db.commit()
    for title, subject, kind, difficulty, estimate, days, cue, action in (
            ("Implement adaptive rescheduler tests (sample)", "Final Year Project", "coding", 5, 90, 3,
             "it's time and I feel like checking my phone", "put my phone in another room and open the test file"),
            ("Revise hypothesis testing (sample)", "Statistics", "revision", 2, 45, 2, "", ""),
            ("Read MediaPipe documentation (sample)", "Mobile Computing", "reading", 3, 60, 5,
             "I sit down after dinner", "open the docs and read one section"),
            ("Binary tree practice set (sample)", "Data Structures", "coding", 4, 60, 4, "", "")):
        values = {"title": title, "subject": subject, "task_type": kind, "difficulty_level": difficulty,
                  "estimated_duration_minutes": estimate, "deadline": iso(now + timedelta(days=days)), "notes": ""}
        plan, _ = plan_fields(user, values, None, now)
        db.execute(
            "INSERT INTO tasks (user_id, title, subject, task_type, estimated_duration_minutes, difficulty_level, "
            "deadline, planned_start_time, planned_end_time, original_planned_start, status, schedule_note, if_cue, "
            "then_action, is_sample, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)",
            (uid, title, subject, kind, estimate, difficulty, values["deadline"], plan["planned_start_time"],
             plan["planned_end_time"], plan["planned_start_time"], plan["status"], plan["schedule_note"], cue, action,
             stamp, stamp))
        db.commit()
    events = reschedule_overdue(db, user, now)
    procrastination.evaluate(db, uid, stamp)
    db.commit()
    return jsonify(ok=True, reschedule_events=events), 201


@bp.delete("")
@login_required
def clear():
    user, db = current_user(), get_db()
    uid = user["user_id"]
    if db.execute("SELECT 1 FROM task_sessions s JOIN tasks t ON t.task_id = s.task_id WHERE t.user_id = ? "
                  "AND t.is_sample = 1 AND s.state IN ('active', 'paused')", (uid,)).fetchone():
        return jsonify(error="Finish or discard the running sample session first."), 409
    db.execute("DELETE FROM tasks WHERE user_id = ? AND is_sample = 1", (uid,))
    db.execute("DELETE FROM commitments WHERE user_id = ? AND is_sample = 1", (uid,))
    remaining = {row[0].strip().lower() for row in db.execute(
        "SELECT DISTINCT t.subject FROM task_sessions s JOIN tasks t ON t.task_id = s.task_id WHERE s.user_id = ? "
        "AND s.state = 'finished'", (uid,))}
    for alert in db.execute("SELECT alert_id, dedupe_key FROM procrastination_alerts WHERE user_id = ? "
                            "AND alert_category = 'CHRONIC_PATTERN'", (uid,)).fetchall():
        if alert["dedupe_key"].removeprefix("subject:") not in remaining:
            db.execute("DELETE FROM procrastination_alerts WHERE alert_id = ?", (alert["alert_id"],))
    rebuild_profile(db, uid, Prefs.from_user(user).tz)
    procrastination.evaluate(db, uid, iso(now_utc()))
    db.commit()
    return "", 204
