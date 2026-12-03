"""FR3: planned-versus-actual tracking with focus sessions, plus webcam/tab distraction cues.

On finish the Chapter 3.4.1 pipeline runs: store actual times and rating -> rescheduling check ->
procrastination rules -> productivity-profile update.
"""
from datetime import timedelta

from flask import Blueprint, jsonify, request

from .auth import current_user, login_required
from .db import get_db, one, rows
from .engines import procrastination
from .auth import supportive
from .engines import kindness, prediction, rewards
from .engines.cognitive_load import update_profile
from .engines.focus import blend, camera_score
from .engines.scheduler import Prefs, reschedule_overdue
from .timeutil import iso, now_utc, parse_instant, slot_of

bp = Blueprint("sessions", __name__, url_prefix="/api")

CUE_TYPES = ("no_face", "looking_away", "looking_down", "eyes_closed", "tab_hidden", "yawn", "self_reported",
             "phone_detected", "gadget_detected", "extra_person", "camera_off", "talking", "zoning_out")
CUE_LABELS = ("distraction", "study_reference", "break", "other")


def owned_session(session_id):
    return one(get_db().execute("SELECT * FROM task_sessions WHERE session_id = ? AND user_id = ?",
                                (session_id, current_user()["user_id"])))


def with_live_seconds(item, now):
    data = dict(item)
    live = item["active_seconds"]
    if item["state"] == "active" and item["last_resumed_at"]:
        live += (now - parse_instant(item["last_resumed_at"])).total_seconds()
    data["live_active_seconds"] = round(live)
    task = one(get_db().execute("SELECT title, subject, difficulty_level, estimated_duration_minutes, planned_start_time "
                                "FROM tasks WHERE task_id = ?", (item["task_id"],)))
    data["task"] = task
    return data


@bp.get("/sessions/active")
@login_required
def active_session():
    item = one(get_db().execute("SELECT * FROM task_sessions WHERE user_id = ? AND state IN ('active', 'paused')",
                                (current_user()["user_id"],)))
    return jsonify(session=with_live_seconds(item, now_utc()) if item else None)


@bp.get("/sessions")
@login_required
def list_sessions():
    limit = min(max(request.args.get("limit", 30, type=int), 1), 200)
    items = rows(get_db().execute(
        "SELECT s.*, t.title, t.subject FROM task_sessions s JOIN tasks t ON t.task_id = s.task_id "
        "WHERE s.user_id = ? AND s.state = 'finished' ORDER BY s.actual_start_time DESC LIMIT ?",
        (current_user()["user_id"], limit)))
    return jsonify(sessions=items)


@bp.post("/sessions")
@login_required
def start_session():
    user, now, db = current_user(), now_utc(), get_db()
    data = request.get_json(silent=True) or {}
    task_id = data.get("task_id")
    if type(task_id) is not int:
        return jsonify(error="Choose a task to focus on."), 400
    task = one(db.execute("SELECT * FROM tasks WHERE task_id = ? AND user_id = ?", (task_id, user["user_id"])))
    if task is None:                                       # ownership is checked before anything is written
        return jsonify(error="This task no longer exists."), 404
    if task["status"] in ("COMPLETED", "REVIEWED"):
        return jsonify(error="This task is already complete. Reopen it to keep working."), 409
    running = one(db.execute("SELECT * FROM task_sessions WHERE user_id = ? AND state IN ('active', 'paused')",
                             (user["user_id"],)))
    if running:
        return jsonify(error="A focus session is already running.", session=with_live_seconds(running, now)), 409
    first = db.execute("SELECT 1 FROM task_sessions WHERE task_id = ? AND state = 'finished'", (task_id,)).fetchone() is None
    deviation = None
    if first and task["planned_start_time"]:
        deviation = round((now - parse_instant(task["planned_start_time"])).total_seconds() / 60, 1)
    stamp = iso(now)
    cursor = db.execute(
        "INSERT INTO task_sessions (task_id, user_id, state, is_first_session, planned_start_snapshot, "
        "planned_duration_snapshot, actual_start_time, last_resumed_at, start_deviation_minutes, created_at) "
        "VALUES (?, ?, 'active', ?, ?, ?, ?, ?, ?, ?)",
        (task_id, user["user_id"], int(first), task["planned_start_time"], task["estimated_duration_minutes"], stamp,
         stamp, deviation, stamp))
    db.execute("UPDATE tasks SET status = 'IN_PROGRESS', updated_at = ? WHERE task_id = ?", (stamp, task_id))
    outcome = prediction.resolve_on_start(db, task_id, task["planned_start_time"], deviation, now) if first else None
    db.commit()
    session = owned_session(cursor.lastrowid)
    return jsonify(session=with_live_seconds(session, now), prediction_outcome=outcome,
                   start_xp=rewards.start_xp(db, session)), 201


@bp.post("/sessions/<int:session_id>/<action>")
@login_required
def change_session(session_id, action):
    if action not in ("pause", "resume", "finish", "discard", "cues"):
        return jsonify(error="Unknown action."), 404
    if action == "cues":
        return add_cue(session_id)
    user, now, db = current_user(), now_utc(), get_db()
    item = owned_session(session_id)
    if item is None:
        return jsonify(error="This session no longer exists."), 404
    if item["state"] in ("finished", "discarded"):
        return jsonify(error="This session has already ended.", session=dict(item)), 409
    stamp = iso(now)
    active_seconds = item["active_seconds"]
    if item["state"] == "active" and item["last_resumed_at"]:
        active_seconds += (now - parse_instant(item["last_resumed_at"])).total_seconds()

    if action == "pause":
        if item["state"] != "active":
            return jsonify(error="The session is already paused."), 409
        auto = (request.get_json(silent=True) or {}).get("auto") is True    # paused by the camera coach (away 10+ min)
        db.execute("UPDATE task_sessions SET state = 'paused', active_seconds = ?, last_resumed_at = NULL, "
                   "auto_paused = MAX(auto_paused, ?) WHERE session_id = ?", (active_seconds, int(auto), session_id))
    elif action == "resume":
        if item["state"] != "paused":
            return jsonify(error="The session is already running."), 409
        db.execute("UPDATE task_sessions SET state = 'active', last_resumed_at = ? WHERE session_id = ?",
                   (stamp, session_id))
    elif action == "discard":
        db.execute("UPDATE task_sessions SET state = 'discarded', active_seconds = ?, actual_end_time = ?, "
                   "last_resumed_at = NULL WHERE session_id = ?", (active_seconds, stamp, session_id))
        restore_task_status(db, item["task_id"], now, stamp)
    else:
        try:
            result = finish(db, user, item, active_seconds, now, request.get_json(silent=True) or {})
        except ValueError as error:
            return jsonify(error=str(error)), 400
        return jsonify(**result)
    db.commit()
    return jsonify(session=with_live_seconds(owned_session(session_id), now))


def restore_task_status(db, task_id, now, stamp):
    task = one(db.execute("SELECT * FROM tasks WHERE task_id = ?", (task_id,)))
    status = "RESCHEDULED" if task["reschedule_count"] else "PLANNED"
    if task["planned_start_time"] is None:
        status = "AT_RISK"
    db.execute("UPDATE tasks SET status = ?, updated_at = ? WHERE task_id = ?", (status, stamp, task_id))


def rating(data, key):
    value = data.get(key)
    if value is None:
        return None
    if type(value) is not int or not 1 <= value <= 5:
        raise ValueError(f"{key.replace('_', ' ').capitalize()} must be 1–5.")
    return value


def finish(db, user, item, active_seconds, now, data):
    xp_before = rewards.xp_breakdown(db, user["user_id"])[0]
    productivity, effort = rating(data, "productivity_rating"), rating(data, "mental_effort")
    completed = data.get("task_completed", False)
    if not isinstance(completed, bool):
        raise ValueError("Say whether the whole task is finished.")
    self_delay = data.get("self_reported_delay")          # recall ground truth: "Did you put off starting this?"
    if self_delay is not None and not isinstance(self_delay, bool):
        raise ValueError("self_reported_delay must be true, false or null.")
    reflection = data.get("reflection", "") or ""
    if not isinstance(reflection, str) or len(reflection) > 2000:
        raise ValueError("Keep the reflection under 2,000 characters.")
    monitoring = data.get("monitoring") or {}
    monitored = monitoring.get("monitored_seconds", 0)
    distracted = monitoring.get("distracted_seconds", 0)
    if type(monitored) is not int or type(distracted) is not int or monitored < 0 or distracted < 0:
        raise ValueError("Monitoring totals must be whole seconds.")
    distracted = min(distracted, monitored)
    removed = data.get("removed_minutes", 0) or 0                 # time away that the timer counted (e.g. left running)
    if not isinstance(removed, (int, float)) or isinstance(removed, bool) or removed < 0 or removed * 60 > active_seconds:
        raise ValueError("Removed minutes must be between 0 and the session length.")
    active_seconds -= removed * 60
    stamp = iso(now)
    minutes = round(active_seconds / 60, 1)
    ratio = round(minutes / item["planned_duration_snapshot"], 2) if item["planned_duration_snapshot"] else None
    cue_count = db.execute("SELECT COUNT(*) FROM distraction_events WHERE session_id = ? AND cue_type != 'yawn'",
                           (item["session_id"],)).fetchone()[0]
    db.execute(
        "UPDATE task_sessions SET state = 'finished', actual_end_time = ?, last_resumed_at = NULL, active_seconds = ?, "
        "actual_duration_minutes = ?, duration_deviation_ratio = ?, productivity_rating = ?, mental_effort = ?, "
        "task_completed = ?, self_reported_delay = ?, reflection = ?, monitored_seconds = ?, distracted_seconds = ?, "
        "cue_count = ?, removed_seconds = ? WHERE session_id = ?",
        (stamp, active_seconds, minutes, ratio, productivity, effort, int(completed),
         None if self_delay is None else int(self_delay), reflection.strip(), monitored, distracted, cue_count,
         removed * 60, item["session_id"]))
    db.execute("UPDATE tasks SET logged_minutes = logged_minutes + ?, updated_at = ? WHERE task_id = ?",
               (minutes, stamp, item["task_id"]))
    if completed:
        db.execute("UPDATE tasks SET status = 'COMPLETED', completed_at = ? WHERE task_id = ?", (stamp, item["task_id"]))
    else:
        restore_task_status(db, item["task_id"], now, stamp)
    prefs = Prefs.from_user(user)
    counts = dict(db.execute("SELECT cue_type, COUNT(*) FROM distraction_events WHERE session_id = ? GROUP BY cue_type",
                             (item["session_id"],)).fetchall())
    camera = camera_score(monitored, distracted, counts.get("yawn", 0), counts.get("eyes_closed", 0))
    blended = blend(productivity, camera)                  # self-rating 60% + camera 40% (see engines/focus.py)
    db.execute("UPDATE task_sessions SET camera_score = ?, blended_rating = ? WHERE session_id = ?",
               (camera, blended, item["session_id"]))
    profile_slot = None
    if blended is not None:                                # Stage 1 of the cognitive load model
        profile_slot = slot_of(parse_instant(item["actual_start_time"]), prefs.tz)
        update_profile(db, user["user_id"], profile_slot, blended)
    db.commit()
    events = reschedule_overdue(db, user, now)             # displaced tasks
    alerts = procrastination.evaluate(db, user["user_id"], stamp)
    db.commit()
    kind = supportive(user)
    for alert in alerts:
        alert["support"] = kindness.alert_support(alert) if kind else None
    late = item["start_deviation_minutes"] if item["is_first_session"] else None
    return {"session": dict(owned_session(item["session_id"])), "reschedule_events": events, "new_alerts": alerts,
            "profile_slot": profile_slot, "camera_score": camera, "blended_rating": blended,
            "xp_gained": rewards.xp_breakdown(db, user["user_id"])[0] - xp_before + rewards.start_xp(db, item),
            "support": kindness.late_start_reflection(late, item["session_id"]) if kind else None}


def add_cue(session_id):
    db, now = get_db(), now_utc()
    item = owned_session(session_id)
    if item is None:
        return jsonify(error="This session no longer exists."), 404
    if item["state"] == "discarded" or (item["state"] == "finished" and item["actual_end_time"]
                                        and parse_instant(item["actual_end_time"]) < now - timedelta(minutes=5)):
        return jsonify(error="Cues can only be added to a running session."), 409
    data = request.get_json(silent=True) or {}
    client_id, cue_type = data.get("client_id"), data.get("cue_type")
    if not isinstance(client_id, str) or not 1 <= len(client_id) <= 64:
        return jsonify(error="Each cue needs a client_id."), 400
    if cue_type not in CUE_TYPES:
        return jsonify(error="Unknown cue type."), 400
    duration = data.get("duration_seconds", 0)
    if not isinstance(duration, (int, float)) or isinstance(duration, bool) or not 0 <= duration <= 86400:
        return jsonify(error="Duration must be 0–86,400 seconds."), 400
    detail = data.get("detail", "") or ""
    if not isinstance(detail, str) or len(detail) > 200:
        return jsonify(error="Keep cue details under 200 characters."), 400
    try:
        started = parse_instant(data.get("started_at")) or now
    except ValueError as error:
        return jsonify(error=str(error)), 400
    existing = one(db.execute("SELECT * FROM distraction_events WHERE session_id = ? AND client_id = ?",
                              (session_id, client_id)))
    if existing:                                           # retried upload: idempotent
        if duration > existing["duration_seconds"]:
            db.execute("UPDATE distraction_events SET duration_seconds = ? WHERE event_id = ?",
                       (duration, existing["event_id"]))
            db.commit()
        return jsonify(cue=one(db.execute("SELECT * FROM distraction_events WHERE event_id = ?",
                                          (existing["event_id"],))))
    cursor = db.execute(
        "INSERT INTO distraction_events (session_id, user_id, client_id, cue_type, started_at, duration_seconds, "
        "detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (session_id, current_user()["user_id"], client_id, cue_type, iso(started), round(float(duration), 1),
         detail.strip(), iso(now)))
    db.commit()
    return jsonify(cue=one(db.execute("SELECT * FROM distraction_events WHERE event_id = ?", (cursor.lastrowid,)))), 201


@bp.get("/sessions/<int:session_id>/cues")
@login_required
def list_cues(session_id):
    if owned_session(session_id) is None:
        return jsonify(error="This session no longer exists."), 404
    return jsonify(cues=rows(get_db().execute(
        "SELECT * FROM distraction_events WHERE session_id = ? ORDER BY started_at", (session_id,))))


@bp.patch("/cues/<int:event_id>")
@login_required
def label_cue(event_id):
    data = request.get_json(silent=True) or {}
    label = data.get("user_label")
    if label is not None and label not in CUE_LABELS:
        return jsonify(error="Choose distraction, study reference, break or other."), 400
    db = get_db()
    cursor = db.execute("UPDATE distraction_events SET user_label = ? WHERE event_id = ? AND user_id = ?",
                        (label, event_id, current_user()["user_id"]))
    db.commit()
    if not cursor.rowcount:
        return jsonify(error="Not found."), 404
    return jsonify(cue=one(db.execute("SELECT * FROM distraction_events WHERE event_id = ?", (event_id,))))
