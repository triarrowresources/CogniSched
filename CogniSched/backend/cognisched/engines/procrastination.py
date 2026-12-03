"""Chapter 3.5.3 rule-based procrastination detection engine.

FR5-A DELAYED_START    first session of a task started > 30 min after its planned start
FR5-B CHRONIC_PATTERN  > 50% of a subject's sessions are delayed starts, across at least 4 sessions
FR5-C UNDERESTIMATION  a completed task took > 1.5x its estimated duration (active minutes, pauses excluded)
Supplementary rules (labelled separately so they never inflate FR5 accuracy figures):
REPEATED_RESCHEDULE    an unfinished task has been automatically rescheduled 2+ times
FOCUS_DRIFT            webcam/tab cues covered > 25% of a monitored session (5+ monitored minutes)

Every alert can be confirmed or rejected by the student ("Was this really procrastination?"),
which provides the true/false positives used for the precision figure in Chapter 4.
"""
DELAY_THRESHOLD_MINUTES = 30
CHRONIC_RATIO = 0.5
CHRONIC_MIN_SESSIONS = 4
OVERRUN_RATIO = 1.5
REPEAT_RESCHEDULES = 2
FOCUS_DRIFT_RATIO = 0.25
FOCUS_MIN_MONITORED_SECONDS = 300


def _upsert(db, user_id, category, key, message, stamp, task_id=None, session_id=None, task_type="", count=1, active=1):
    existing = db.execute("SELECT alert_id FROM procrastination_alerts WHERE user_id = ? AND alert_category = ? "
                          "AND dedupe_key = ?", (user_id, category, key)).fetchone()
    if existing:
        db.execute("UPDATE procrastination_alerts SET message = ?, occurrence_count = ?, is_active = ?, "
                   "last_updated = ? WHERE alert_id = ?", (message, count, active, stamp, existing["alert_id"]))
        return None
    if not active:
        return None
    cursor = db.execute(
        "INSERT INTO procrastination_alerts (user_id, task_id, session_id, task_type, alert_category, dedupe_key, "
        "occurrence_count, message, first_detected, last_updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (user_id, task_id, session_id, task_type, category, key, count, message, stamp, stamp))
    return {"alert_id": cursor.lastrowid, "alert_category": category, "message": message}


def evaluate(db, user_id, stamp):
    """Re-evaluate all rules for one user. Idempotent: alerts are keyed, so reruns never duplicate."""
    created = []
    sessions = [dict(row) for row in db.execute(
        "SELECT s.*, t.title, t.subject, t.estimated_duration_minutes FROM task_sessions s JOIN tasks t "
        "ON t.task_id = s.task_id WHERE s.user_id = ? AND s.state = 'finished' ORDER BY s.actual_start_time",
        (user_id,))]

    # FR5-A: delayed starts
    starts = [s for s in sessions if s["is_first_session"] and s["start_deviation_minutes"] is not None]
    for s in starts:
        if s["start_deviation_minutes"] > DELAY_THRESHOLD_MINUTES:
            created.append(_upsert(
                db, user_id, "DELAYED_START", f"session:{s['session_id']}",
                f"“{s['title']}” started {round(s['start_deviation_minutes'])} minutes after its planned start.",
                stamp, s["task_id"], s["session_id"], s["subject"]))

    # FR5-B: chronic pattern per subject
    groups = {}
    for s in starts:
        groups.setdefault(s["subject"].strip().lower(), []).append(s)
    for key, items in groups.items():
        delayed = sum(1 for s in items if s["start_deviation_minutes"] > DELAY_THRESHOLD_MINUTES)
        ratio = delayed / len(items)
        active = len(items) >= CHRONIC_MIN_SESSIONS and ratio > CHRONIC_RATIO
        created.append(_upsert(
            db, user_id, "CHRONIC_PATTERN", f"subject:{key}",
            f"{items[0]['subject']}: {delayed} of {len(items)} sessions ({ratio:.0%}) started more than "
            f"{DELAY_THRESHOLD_MINUTES} minutes late.", stamp, task_type=items[0]["subject"], count=delayed,
            active=int(active)))

    # FR5-C: underestimation on completed tasks
    for task in db.execute("SELECT * FROM tasks WHERE user_id = ? AND status IN ('COMPLETED', 'REVIEWED') "
                           "AND logged_minutes > 0", (user_id,)).fetchall():
        ratio = task["logged_minutes"] / task["estimated_duration_minutes"]
        if ratio > OVERRUN_RATIO:
            created.append(_upsert(
                db, user_id, "UNDERESTIMATION", f"task:{task['task_id']}",
                f"“{task['title']}” took {round(task['logged_minutes'])} active minutes against an estimate of "
                f"{task['estimated_duration_minutes']} ({ratio:.1f}×).", stamp, task["task_id"],
                task_type=task["subject"]))

    # Supplementary: repeated automatic rescheduling
    for task in db.execute("SELECT * FROM tasks WHERE user_id = ? AND reschedule_count >= ? AND status NOT IN "
                           "('COMPLETED', 'REVIEWED')", (user_id, REPEAT_RESCHEDULES)).fetchall():
        created.append(_upsert(
            db, user_id, "REPEATED_RESCHEDULE", f"task:{task['task_id']}",
            f"“{task['title']}” has been rescheduled {task['reschedule_count']} times.", stamp, task["task_id"],
            task_type=task["subject"], count=task["reschedule_count"]))

    # Supplementary: focus drift from webcam / tab cues
    for s in sessions:
        if s["monitored_seconds"] >= FOCUS_MIN_MONITORED_SECONDS:
            share = s["distracted_seconds"] / s["monitored_seconds"]
            if share > FOCUS_DRIFT_RATIO:
                created.append(_upsert(
                    db, user_id, "FOCUS_DRIFT", f"session:{s['session_id']}",
                    f"During “{s['title']}”, the camera saw you away from your work for {share:.0%} of the "
                    f"monitored time ({s['cue_count']} cues).", stamp, s["task_id"], s["session_id"], s["subject"]))
    return [item for item in created if item]
