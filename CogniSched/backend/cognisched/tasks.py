"""FR2: academic task management, plus fixed commitments (classes) that the planner must respect."""
from datetime import date, timedelta

from flask import Blueprint, jsonify, request

from .auth import current_user, login_required
from .db import get_db, one, rows
from .engines import prediction
from .engines.cognitive_load import duration_hint, recommend
from .engines.focus import focus_span, split_task
from .engines.scheduler import Prefs, explain_no_slot
from .timeutil import hhmm_to_minutes, iso, now_utc, parse_instant

bp = Blueprint("tasks", __name__, url_prefix="/api")

TASK_TYPES = ("assignment", "revision", "reading", "coding", "project", "lab", "exam_prep", "other")
CLOSED = ("COMPLETED", "REVIEWED")


def serialize(task):
    data = dict(task)
    data["remaining_minutes"] = max(0, round(task["estimated_duration_minutes"] - (task["logged_minutes"] or 0)))
    return data


def owned_task(task_id):
    return one(get_db().execute("SELECT * FROM tasks WHERE task_id = ? AND user_id = ?",
                                (task_id, current_user()["user_id"])))


def validate(data, existing=None, now=None):
    if not isinstance(data, dict):
        raise ValueError("Send a JSON object with the task details.")
    merged = {**(existing or {}), **data}
    title, subject = merged.get("title", ""), merged.get("subject", "")
    if not isinstance(title, str) or not 1 <= len(title.strip()) <= 200:
        raise ValueError("Use a title between 1 and 200 characters.")
    if not isinstance(subject, str) or not 1 <= len(subject.strip()) <= 100:
        raise ValueError("Add a subject between 1 and 100 characters.")
    task_type = merged.get("task_type", "assignment")
    if task_type not in TASK_TYPES:
        raise ValueError("Choose a valid task type.")
    estimate, difficulty = merged.get("estimated_duration_minutes"), merged.get("difficulty_level")
    if type(estimate) is not int or not 5 <= estimate <= 600:
        raise ValueError("Estimated duration must be 5–600 whole minutes. Split longer work into several tasks.")
    if type(difficulty) is not int or not 1 <= difficulty <= 5:
        raise ValueError("Difficulty must be a whole number from 1 to 5.")
    deadline = parse_instant(merged.get("deadline"))
    if deadline is None:
        raise ValueError("Choose a deadline.")
    if (existing is None or "deadline" in data) and deadline <= now:
        raise ValueError("Choose a deadline in the future.")
    notes = merged.get("notes", "") or ""
    if not isinstance(notes, str) or len(notes) > 1000:
        raise ValueError("Keep notes under 1,000 characters.")
    if_cue, then_action = merged.get("if_cue", "") or "", merged.get("then_action", "") or ""
    if not isinstance(if_cue, str) or not isinstance(then_action, str) or len(if_cue) > 150 or len(then_action) > 150:
        raise ValueError("Keep each part of the if-then plan under 150 characters.")
    if bool(if_cue.strip()) != bool(then_action.strip()):
        raise ValueError("An if-then plan needs both parts: the situation (if) and your action (then).")
    planned = data.get("planned_start_time") if "planned_start_time" in data else None
    planned = parse_instant(planned) if planned else None
    if planned is not None:
        if planned + timedelta(minutes=estimate) > deadline:
            raise ValueError("The planned block must finish before the deadline.")
        if planned < now - timedelta(minutes=5):
            raise ValueError("Choose a planned start in the future, or let CogniSched choose one.")
    return {"title": title.strip(), "subject": subject.strip(), "task_type": task_type,
            "estimated_duration_minutes": estimate, "difficulty_level": difficulty, "deadline": iso(deadline),
            "notes": notes.strip(), "if_cue": if_cue.strip(), "then_action": then_action.strip()}, planned


def plan_fields(user, values, planned, now, exclude_task_id=None, minutes=None):
    """Return planned start/end, status and note: a manual time, or the cognitive-load recommendation."""
    duration = minutes or values["estimated_duration_minutes"]
    deadline = parse_instant(values["deadline"])
    if planned is not None:
        return {"planned_start_time": iso(planned), "planned_end_time": iso(planned + timedelta(minutes=duration)),
                "status": "PLANNED", "schedule_note": "Planned start chosen by you."}, None
    prefs = Prefs.from_user(user)
    pick = recommend(get_db(), user, prefs, values["difficulty_level"], duration, deadline, now, exclude_task_id)
    if pick is None:
        note = explain_no_slot(prefs, now, deadline, duration)
        return {"planned_start_time": None, "planned_end_time": None, "status": "AT_RISK", "schedule_note": note}, None
    return {"planned_start_time": iso(pick["start"]), "planned_end_time": iso(pick["end"]), "status": "PLANNED",
            "schedule_note": pick["explanation"]}, {**pick, "start": iso(pick["start"]), "end": iso(pick["end"])}


@bp.get("/tasks")
@login_required
def list_tasks():
    tasks = rows(get_db().execute(
        "SELECT * FROM tasks WHERE user_id = ? ORDER BY CASE WHEN status IN ('COMPLETED','REVIEWED') THEN 1 ELSE 0 END, "
        "COALESCE(planned_start_time, deadline), task_id", (current_user()["user_id"],)))
    return jsonify(tasks=[serialize(task) for task in tasks])


@bp.post("/tasks")
@login_required
def create_task():
    user, now = current_user(), now_utc()
    try:
        values, planned = validate(request.get_json(silent=True), now=now)
    except ValueError as error:
        return jsonify(error=str(error)), 400
    plan, recommendation = plan_fields(user, values, planned, now)
    stamp = iso(now)
    db = get_db()
    cursor = db.execute(
        "INSERT INTO tasks (user_id, title, subject, task_type, estimated_duration_minutes, difficulty_level, deadline, "
        "notes, if_cue, then_action, planned_start_time, planned_end_time, original_planned_start, status, schedule_note, "
        "created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (user["user_id"], values["title"], values["subject"], values["task_type"], values["estimated_duration_minutes"],
         values["difficulty_level"], values["deadline"], values["notes"], values["if_cue"], values["then_action"],
         plan["planned_start_time"],
         plan["planned_end_time"], plan["planned_start_time"], plan["status"], plan["schedule_note"], stamp, stamp))
    db.commit()
    task = serialize(owned_task(cursor.lastrowid))
    hint = duration_hint(db, user["user_id"], values["difficulty_level"], values["estimated_duration_minutes"])
    return jsonify(task=task, recommendation=recommendation, duration_hint=hint), 201


@bp.patch("/tasks/<int:task_id>")
@login_required
def update_task(task_id):
    user, now = current_user(), now_utc()
    task = owned_task(task_id)
    if task is None:
        return jsonify(error="This task no longer exists."), 404
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify(error="Send a JSON object with your changes."), 400
    db, stamp = get_db(), iso(now)
    status = data.pop("status", None)
    auto = bool(data.pop("auto_schedule", False))
    try:
        values, planned = validate(data, task, now) if (data or auto) else (None, None)
    except ValueError as error:
        return jsonify(error=str(error)), 400
    recommendation = None
    if values:
        updates = dict(values)
        open_task = task["status"] not in CLOSED and task["status"] != "IN_PROGRESS"
        block_broken = task["planned_end_time"] and task["planned_end_time"] > values["deadline"]
        if open_task and (planned is not None or auto or block_broken or task["status"] == "AT_RISK"):
            remaining = max(15, values["estimated_duration_minutes"] - int(task["logged_minutes"] or 0))
            plan, recommendation = plan_fields(user, values, planned, now, task_id, remaining)
            updates.update(plan)
            if task["original_planned_start"] is None:
                updates["original_planned_start"] = plan["planned_start_time"]
        updates["updated_at"] = stamp
        db.execute(f"UPDATE tasks SET {', '.join(f'{key} = ?' for key in updates)} WHERE task_id = ?",
                   (*updates.values(), task_id))
    if status is not None:
        if status == "COMPLETED" and task["status"] not in CLOSED:
            db.execute("UPDATE tasks SET status = 'COMPLETED', completed_at = ?, updated_at = ? WHERE task_id = ?",
                       (stamp, stamp, task_id))
        elif status == "REVIEWED" and task["status"] == "COMPLETED":
            db.execute("UPDATE tasks SET status = 'REVIEWED', updated_at = ? WHERE task_id = ?", (stamp, task_id))
        elif status == "PLANNED" and task["status"] in CLOSED:
            db.execute("UPDATE tasks SET status = 'PLANNED', completed_at = NULL, updated_at = ? WHERE task_id = ?",
                       (stamp, task_id))
        elif status != task["status"]:
            return jsonify(error="That status change is handled automatically by CogniSched."), 400
    db.commit()
    return jsonify(task=serialize(owned_task(task_id)), recommendation=recommendation)


@bp.delete("/tasks/<int:task_id>")
@login_required
def delete_task(task_id):
    db = get_db()
    if owned_task(task_id) is None:
        return jsonify(error="This task no longer exists."), 404
    if db.execute("SELECT 1 FROM task_sessions WHERE task_id = ? AND state IN ('active', 'paused')", (task_id,)).fetchone():
        return jsonify(error="Finish or discard the running focus session first."), 409
    db.execute("DELETE FROM tasks WHERE task_id = ? AND user_id = ?", (task_id, current_user()["user_id"]))
    db.commit()
    return "", 204


@bp.get("/tasks/<int:task_id>/risk")
@login_required
def task_risk(task_id):
    """Preview of the delay risk for the task's planned block (not stored; stored predictions are made 15 min before)."""
    task = owned_task(task_id)
    if task is None:
        return jsonify(error="This task no longer exists."), 404
    if not task["planned_start_time"] or task["status"] in CLOSED:
        return jsonify(risk=None)
    result = prediction.assess(get_db(), current_user(), task, parse_instant(task["planned_start_time"]))
    return jsonify(risk=result)


@bp.post("/tasks/<int:task_id>/split")
@login_required
def split(task_id):
    user, now, db = current_user(), now_utc(), get_db()
    task = owned_task(task_id)
    if task is None:
        return jsonify(error="This task no longer exists."), 404
    if task["status"] in CLOSED:
        return jsonify(error="Completed tasks can't be split."), 409
    data = request.get_json(silent=True) or {}
    remaining = task["estimated_duration_minutes"] - int(task["logged_minutes"] or 0)
    block = data.get("block_minutes") or max(focus_span(db, user["user_id"], user["focus_minutes"])["block_minutes"],
                                             -(-remaining // 12))          # never more than 12 parts by default
    if type(block) is not int or not 10 <= block <= 180:
        return jsonify(error="Blocks must be 10–180 whole minutes."), 400
    try:
        ids = split_task(db, user, task, block, now)
    except ValueError as error:
        return jsonify(error=str(error)), 400
    marks = ",".join("?" for _ in ids)
    parts = rows(db.execute(f"SELECT * FROM tasks WHERE task_id IN ({marks}) ORDER BY task_id", ids))
    return jsonify(tasks=[serialize(item) for item in parts], block_minutes=block)


@bp.get("/commitments")
@login_required
def list_commitments():
    return jsonify(commitments=rows(get_db().execute(
        "SELECT * FROM commitments WHERE user_id = ? ORDER BY COALESCE(on_date, ''), weekday, start_time",
        (current_user()["user_id"],))))


@bp.post("/commitments")
@login_required
def add_commitment():
    data = request.get_json(silent=True) or {}
    title = data.get("title", "")
    if not isinstance(title, str) or not 1 <= len(title.strip()) <= 120:
        return jsonify(error="Name the commitment (1–120 characters)."), 400
    weekday, on_date = data.get("weekday"), data.get("on_date")
    try:
        start, end = hhmm_to_minutes(data.get("start_time")), hhmm_to_minutes(data.get("end_time"))
        if on_date:
            date.fromisoformat(on_date)
            weekday = None
        elif type(weekday) is not int or not 0 <= weekday <= 6:
            raise ValueError("Choose a weekday or a date.")
        if start == end:
            raise ValueError("Start and end times must differ.")
    except ValueError as error:
        return jsonify(error=str(error)), 400
    db = get_db()
    cursor = db.execute(
        "INSERT INTO commitments (user_id, title, weekday, on_date, start_time, end_time, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?)",
        (current_user()["user_id"], title.strip(), weekday, on_date or None, data["start_time"], data["end_time"],
         iso(now_utc())))
    db.commit()
    return jsonify(commitment=one(db.execute("SELECT * FROM commitments WHERE commitment_id = ?",
                                             (cursor.lastrowid,)))), 201


@bp.delete("/commitments/<int:commitment_id>")
@login_required
def delete_commitment(commitment_id):
    db = get_db()
    cursor = db.execute("DELETE FROM commitments WHERE commitment_id = ? AND user_id = ?",
                        (commitment_id, current_user()["user_id"]))
    db.commit()
    return ("", 204) if cursor.rowcount else (jsonify(error="Not found."), 404)
