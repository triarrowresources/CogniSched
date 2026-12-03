"""FR4 + FR8: the rescheduling 'System Timer' endpoint, slot recommendations and the weekly plan."""
from datetime import timedelta

from flask import Blueprint, jsonify, request

from .auth import current_user, login_required, supportive
from .coach import unseen_cheers
from .db import get_db, rows
from .engines import kindness, prediction, procrastination
from .engines.cognitive_load import curve, duration_hint, load_profile, recommend
from .engines.scheduler import Prefs, busy_intervals, day_bounds, is_valid_day, reschedule_overdue, study_windows
from .timeutil import iso, now_utc, parse_instant

bp = Blueprint("planner", __name__, url_prefix="/api/planner")


@bp.post("/run")
@login_required
def run():
    """Called by the browser every minute (the Chapter 3 'System Timer' actor) and by `flask run-scheduler`."""
    user, now, db = current_user(), now_utc(), get_db()
    events = reschedule_overdue(db, user, now)
    prediction.resolve(db, user["user_id"], now)
    alerts = procrastination.evaluate(db, user["user_id"], iso(now))
    nudges = prediction.upcoming_nudges(db, user, now, channel="app")
    cheers = unseen_cheers(db, user["user_id"])
    db.commit()
    add_support(user, events, alerts)
    return jsonify(events=events, new_alerts=alerts, nudges=nudges, cheers=cheers, checked_at=iso(now))


def add_support(user, events, alerts):
    """Attach supportive wording (unless the student chose 'just the facts')."""
    kind = supportive(user)
    tz = Prefs.from_user(user).tz
    for event in events:
        when = parse_instant(event["new_start"]).astimezone(tz).strftime("%a %d %b, %H:%M") if event["new_start"] else None
        event["support"] = None if not kind else (kindness.missed_block(event["title"], when, event["task_id"])
                                                  if event["outcome"] == "RESCHEDULED"
                                                  else kindness.at_risk(event["title"], event["reason"], event["task_id"]))
    for alert in alerts:
        alert["support"] = kindness.alert_support(alert) if kind else None


@bp.get("/recommend")
@login_required
def recommend_slot():
    user, now, db = current_user(), now_utc(), get_db()
    difficulty = request.args.get("difficulty", type=int)
    duration = request.args.get("duration", type=int)
    task_id = request.args.get("task_id", type=int)
    try:
        deadline = parse_instant(request.args.get("deadline"))
    except ValueError as error:
        return jsonify(error=str(error)), 400
    if difficulty not in range(1, 6) or duration is None or not 5 <= duration <= 600 or deadline is None:
        return jsonify(error="Send difficulty (1–5), duration (5–600) and a deadline."), 400
    pick = recommend(db, user, Prefs.from_user(user), difficulty, duration, deadline, now, task_id)
    if pick:
        pick = {**pick, "start": iso(pick["start"]), "end": iso(pick["end"])}
    return jsonify(recommendation=pick, duration_hint=duration_hint(db, user["user_id"], difficulty, duration))


@bp.get("/week")
@login_required
def week():
    user, now, db = current_user(), now_utc(), get_db()
    prefs = Prefs.from_user(user)
    first = is_valid_day(request.args.get("start")) or now.astimezone(prefs.tz).date()
    start, _ = day_bounds(first, prefs)
    end = start + timedelta(days=7)
    tasks = rows(db.execute(
        "SELECT task_id, title, subject, status, difficulty_level, planned_start_time, planned_end_time, deadline "
        "FROM tasks WHERE user_id = ? AND planned_start_time IS NOT NULL AND planned_start_time < ? "
        "AND planned_end_time > ?", (user["user_id"], iso(end), iso(start))))
    commitments = [block for block in busy_intervals(db, user["user_id"], prefs, start, end) if block.kind == "commitment"]
    days = []
    for day, window_start, window_end in study_windows(prefs, first, first + timedelta(days=6)):
        lo, hi = day_bounds(day, prefs)
        blocks = [{"kind": "task", **task} for task in tasks
                  if lo <= parse_instant(task["planned_start_time"]).astimezone(prefs.tz) < hi]
        blocks += [{"kind": "commitment", "title": block.label, "planned_start_time": iso(block.start),
                    "planned_end_time": iso(block.end)} for block in commitments
                   if lo <= block.start.astimezone(prefs.tz) < hi]
        blocks.sort(key=lambda block: block["planned_start_time"])
        planned = sum((parse_instant(b["planned_end_time"]) - parse_instant(b["planned_start_time"])).total_seconds() / 60
                      for b in blocks if b["kind"] == "task" and b["status"] not in ("COMPLETED", "REVIEWED"))
        days.append({"date": day.isoformat(), "window_start": iso(window_start), "window_end": iso(window_end),
                     "blocks": blocks, "planned_minutes": round(planned), "budget_minutes": prefs.daily_budget})
    return jsonify(days=days, timezone=user["timezone"])


@bp.get("/curve")
@login_required
def productivity_curve():
    user = current_user()
    return jsonify(curve=curve(load_profile(get_db(), user["user_id"]), user["peak_period"], user["chronotype"]))


@bp.get("/history")
@login_required
def history():
    return jsonify(events=rows(get_db().execute(
        "SELECT e.*, t.title FROM reschedule_events e JOIN tasks t ON t.task_id = e.task_id WHERE e.user_id = ? "
        "ORDER BY e.event_id DESC LIMIT 50", (current_user()["user_id"],))))
