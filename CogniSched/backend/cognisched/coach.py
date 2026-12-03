"""Version 2 features: delay prediction responses, focus span & fatigue relief, rewards, Study Wrapped,
the chronotype quiz and study buddies."""
from datetime import timedelta
import secrets

from flask import Blueprint, g, jsonify, request

from .auth import current_user, login_required, public_user
from .db import get_db, one
from .engines import prediction, rewards
from .engines.focus import fatigue_relief, focus_span
from .engines.scheduler import Prefs
from .timeutil import iso, local_at, now_utc, parse_instant, slot_label, slot_of

bp = Blueprint("coach", __name__, url_prefix="/api")


# ---------------------------------------------------------------- delay prediction ----------
@bp.post("/predictions/<int:prediction_id>/respond")
@login_required
def respond(prediction_id):
    user, db, now = current_user(), get_db(), now_utc()
    row = one(db.execute("SELECT * FROM delay_predictions WHERE prediction_id = ? AND user_id = ?",
                         (prediction_id, user["user_id"])))
    if row is None:
        return jsonify(error="Not found."), 404
    data = request.get_json(silent=True) or {}
    appraisal, answer, chosen = data.get("appraisal"), data.get("response"), data.get("intervention")
    if appraisal is not None and (type(appraisal) is not int or not 1 <= appraisal <= 5):
        return jsonify(error="Answer from 1 to 5."), 400
    if answer is not None and (not isinstance(answer, str) or len(answer) > 300):
        return jsonify(error="Keep your answer under 300 characters."), 400
    if chosen is not None and chosen not in ("start_small", "split", "reflection", "snooze", "dismiss", "start"):
        return jsonify(error="Unknown choice."), 400
    task = one(db.execute("SELECT * FROM tasks WHERE task_id = ?", (row["task_id"],)))
    if appraisal is not None and row["resolved_at"] is None and task["planned_start_time"] == row["planned_start"]:
        prediction.store(db, user, task, now, appraisal)             # re-score with the student's own feeling
    if answer is not None or chosen is not None:
        db.execute("UPDATE delay_predictions SET response = COALESCE(?, response), intervention = COALESCE(?, intervention) "
                   "WHERE prediction_id = ?", (answer, chosen, prediction_id))
    db.commit()
    return jsonify(prediction=prediction.serialize(db.execute(
        "SELECT * FROM delay_predictions WHERE prediction_id = ?", (prediction_id,)).fetchone()))


# ---------------------------------------------------------------- focus span & fatigue -------
@bp.get("/focus/span")
@login_required
def span():
    user = current_user()
    return jsonify(span=focus_span(get_db(), user["user_id"], user["focus_minutes"]))


@bp.post("/focus/fatigue")
@login_required
def fatigue():
    data = request.get_json(silent=True) or {}
    cause = data.get("cause") or "fatigue cues from the camera"
    if not isinstance(cause, str) or len(cause) > 80:
        return jsonify(error="Invalid cause."), 400
    return jsonify(plan=fatigue_relief(get_db(), current_user(), now_utc(), apply=data.get("apply") is True, cause=cause))


# ---------------------------------------------------------------- rewards --------------------
@bp.get("/rewards")
@login_required
def rewards_summary():
    user, db = current_user(), get_db()
    tz = Prefs.from_user(user).tz
    data = rewards.summary(db, user, tz, now_utc().astimezone(tz).date())
    data["includes_sample"] = bool(db.execute("SELECT 1 FROM tasks WHERE user_id = ? AND is_sample = 1",
                                              (user["user_id"],)).fetchone())
    return jsonify(**data)


# ---------------------------------------------------------------- Study Wrapped ---------------
def week_stats(db, user_id, tz, lo, hi):
    sessions = [dict(row) for row in db.execute(
        "SELECT s.*, t.subject FROM task_sessions s JOIN tasks t ON t.task_id = s.task_id WHERE s.user_id = ? "
        "AND s.state = 'finished' AND s.actual_start_time >= ? AND s.actual_start_time < ?", (user_id, iso(lo), iso(hi)))]
    starts = [s for s in sessions if s["is_first_session"] and s["start_deviation_minutes"] is not None]
    on_time = [s for s in starts if s["start_deviation_minutes"] <= 30]
    minutes = sum(min(s["actual_duration_minutes"] or 0, 2 * s["planned_duration_snapshot"]) for s in sessions)
    monitored = sum(s["monitored_seconds"] for s in sessions)
    distracted = sum(s["distracted_seconds"] for s in sessions)
    completed = db.execute("SELECT COUNT(*), SUM(completed_at <= deadline) FROM tasks WHERE user_id = ? AND completed_at >= ? "
                           "AND completed_at < ?", (user_id, iso(lo), iso(hi))).fetchone()
    hours = {}
    for s in sessions:
        score = s["blended_rating"] if s["blended_rating"] is not None else s["productivity_rating"]
        if score is not None:
            hours.setdefault(slot_of(parse_instant(s["actual_start_time"]), tz) // 60, []).append(score)
    best = max(hours.items(), key=lambda item: (sum(item[1]) / len(item[1]), len(item[1]))) if hours else None
    cues = db.execute("SELECT cue_type, COUNT(*) AS n FROM distraction_events WHERE user_id = ? AND started_at >= ? AND "
                      "started_at < ? AND cue_type NOT IN ('yawn', 'self_reported', 'camera_off') GROUP BY cue_type ORDER BY n DESC LIMIT 1",
                      (user_id, iso(lo), iso(hi))).fetchone()
    by_subject = {}
    for s in starts:
        entry = by_subject.setdefault(s["subject"], [0, 0])
        entry[0] += s["start_deviation_minutes"] > 30
        entry[1] += 1
    return {
        "sessions": len(sessions), "focus_minutes": round(minutes), "starts": len(starts), "on_time_starts": len(on_time),
        "on_time_rate": round(100 * len(on_time) / len(starts)) if starts else None,
        "tasks_completed": completed[0] or 0, "completed_on_time": completed[1] or 0,
        "on_screen_pct": round(100 * (1 - distracted / monitored)) if monitored else None,
        "best_hour": {"label": slot_label(best[0] * 60), "score": round(sum(best[1]) / len(best[1]), 1),
                      "sessions": len(best[1])} if best else None,
        "top_distraction": cues["cue_type"] if cues else None,
        "xp": sum(rewards.XP["on_time_start"] if s["start_deviation_minutes"] <= rewards.ON_TIME else rewards.XP["close_start"]
                  for s in on_time) + (completed[1] or 0) * rewards.XP["finished_before_deadline"] + int(minutes // 10),
        "delay_by_subject": {subject: values[0] / values[1] for subject, values in by_subject.items()},
    }


def change(now_value, before):
    if now_value is None or before is None:
        return None
    return now_value - before


@bp.get("/wrapped")
@login_required
def wrapped():
    user, db, now = current_user(), get_db(), now_utc()
    tz = Prefs.from_user(user).tz
    today = now.astimezone(tz).date()
    monday = today - timedelta(days=today.weekday())
    which = request.args.get("week", "last")
    start = monday - timedelta(days=7) if which == "last" else monday
    lo = local_at(start, 0, tz)
    hi = lo + timedelta(days=7)
    this = week_stats(db, user["user_id"], tz, lo, hi)
    before = week_stats(db, user["user_id"], tz, lo - timedelta(days=7), lo)
    improved = None
    for subject, rate in this["delay_by_subject"].items():
        previous = before["delay_by_subject"].get(subject)
        if previous is not None and previous - rate > 0 and (improved is None or previous - rate > improved["drop"]):
            improved = {"subject": subject, "drop": round(100 * (previous - rate)), "from": round(100 * previous),
                        "to": round(100 * rate)}
    deltas = {key: change(this[key], before[key]) for key in ("focus_minutes", "on_time_rate", "sessions", "on_screen_pct")}
    highlights = []
    if this["sessions"] == 0:
        headline = "A quiet week. That's allowed — every week is a fresh start."
    elif deltas["on_time_rate"] and deltas["on_time_rate"] >= 10:
        headline = f"You started on time {deltas['on_time_rate']} percentage points more often than the week before."
    elif deltas["focus_minutes"] and deltas["focus_minutes"] > 0:
        headline = f"{deltas['focus_minutes']} more focused minutes than the week before."
    else:
        headline = f"You showed up for {this['sessions']} focus session{'s' if this['sessions'] != 1 else ''}."
    if this["best_hour"]:
        highlights.append(f"Your best hour was {this['best_hour']['label']} (average {this['best_hour']['score']}/5).")
    if improved:
        highlights.append(f"Most improved: {improved['subject']} — late starts fell from {improved['from']}% to {improved['to']}%.")
    if this["on_screen_pct"] is not None:
        highlights.append(f"The camera saw you on your work {this['on_screen_pct']}% of the monitored time.")
    if this["completed_on_time"]:
        highlights.append(f"{this['completed_on_time']} task{'s' if this['completed_on_time'] != 1 else ''} finished before the deadline.")
    streak = rewards.streak(db, user["user_id"], tz, today)
    for item in (this, before):
        item.pop("delay_by_subject")
    return jsonify(week=which, week_start=start.isoformat(), week_end=(start + timedelta(days=6)).isoformat(),
                   this_week=this, previous_week=before, deltas=deltas, most_improved=improved, headline=headline,
                   highlights=highlights, streak=streak["current"], name=user["display_name"].split(" ")[0],
                   fresh_start=("New week, fresh start. Pick one task for Monday and plan its first 2 minutes." if which == "last"
                                else "The week isn't over. One small start today still counts."))


# ---------------------------------------------------------------- chronotype quiz -------------
# Reduced Morningness-Eveningness Questionnaire (rMEQ; Adan & Almirall, 1991). Score 4-25:
# 4-11 evening type, 12-17 neither type, 18-25 morning type.
RMEQ = [
    ("Considering only your own “feeling best” rhythm, at what time would you get up if you were entirely free to plan your day?",
     [("05:00–06:30", 5), ("06:30–07:45", 4), ("07:45–09:45", 3), ("09:45–11:00", 2), ("11:00–12:00", 1)]),
    ("During the first half-hour after waking up in the morning, how tired do you feel?",
     [("Very tired", 1), ("Fairly tired", 2), ("Fairly refreshed", 3), ("Very refreshed", 4)]),
    ("At what time in the evening do you feel tired and, as a result, in need of sleep?",
     [("20:00–21:00", 5), ("21:00–22:15", 4), ("22:15–00:45", 3), ("00:45–02:00", 2), ("02:00–03:00", 1)]),
    ("At what time of the day do you think that you reach your “feeling best” peak?",
     [("05:00–08:00", 5), ("08:00–10:00", 4), ("10:00–17:00", 3), ("17:00–22:00", 2), ("22:00–05:00", 1)]),
    ("One hears about “morning” and “evening” types of people. Which ONE of these types do you consider yourself to be?",
     [("Definitely a morning type", 6), ("Rather more a morning than an evening type", 4),
      ("Rather more an evening than a morning type", 2), ("Definitely an evening type", 0)]),
]
PEAK_FROM_ITEM4 = ["morning", "morning", "afternoon", "evening", "night"]


@bp.get("/chronotype")
@login_required
def chronotype_questions():
    user = current_user()
    return jsonify(questions=[{"question": q, "options": [label for label, _ in options]} for q, options in RMEQ],
                   result={"type": user["chronotype"], "score": user["chronotype_score"]} if user["chronotype"] else None,
                   source="Reduced Morningness-Eveningness Questionnaire (Adan & Almirall, 1991)")


@bp.post("/chronotype")
@login_required
def chronotype_submit():
    answers = (request.get_json(silent=True) or {}).get("answers")
    if not isinstance(answers, list) or len(answers) != len(RMEQ) or any(
            type(a) is not int or not 0 <= a < len(RMEQ[i][1]) for i, a in enumerate(answers)):
        return jsonify(error="Answer all five questions."), 400
    score = sum(RMEQ[i][1][a][1] for i, a in enumerate(answers))
    kind = "evening" if score <= 11 else "neither" if score <= 17 else "morning"
    peak = PEAK_FROM_ITEM4[answers[3]]
    db, user = get_db(), current_user()
    db.execute("UPDATE users SET chronotype = ?, chronotype_score = ?, peak_period = ? WHERE user_id = ?",
               (kind, score, peak, user["user_id"]))
    db.commit()
    g.pop("user", None)
    labels = {"morning": "a morning type", "neither": "neither a morning nor an evening type", "evening": "an evening type"}
    return jsonify(user=public_user(current_user()), score=score, chronotype=kind, peak_period=peak,
                   text=f"Score {score}/25: you are {labels[kind]}. CogniSched will assume your {peak} hours are "
                        f"strongest until your own ratings say otherwise.")


# ---------------------------------------------------------------- study buddies ---------------
CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
CHEERS = ["Keep going! 💪", "You've got this ✧", "Proud of you for starting!", "Nearly there — one more block!",
          "Time for a short break? ☕"]


def buddy_code(db, user):
    if user["buddy_code"]:
        return user["buddy_code"]
    while True:
        code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(6))
        if not db.execute("SELECT 1 FROM users WHERE buddy_code = ?", (code,)).fetchone():
            db.execute("UPDATE users SET buddy_code = ? WHERE user_id = ?", (code, user["user_id"]))
            db.commit()
            return code


def buddy_status(db, buddy, now):
    tz = Prefs.from_user(buddy).tz
    today = now.astimezone(tz).date()
    session = one(db.execute("SELECT state, active_seconds, last_resumed_at FROM task_sessions WHERE user_id = ? "
                             "AND state IN ('active', 'paused')", (buddy["user_id"],)))
    status, live = "idle", 0
    if session:
        live = session["active_seconds"]
        if session["state"] == "active" and session["last_resumed_at"]:
            live += (now - parse_instant(session["last_resumed_at"])).total_seconds()
        status = "focusing" if session["state"] == "active" else "on a break"
    lo = local_at(today, 0, tz)
    minutes = db.execute("SELECT COALESCE(SUM(actual_duration_minutes), 0) FROM task_sessions WHERE user_id = ? AND "
                         "state = 'finished' AND actual_start_time >= ?", (buddy["user_id"], iso(lo))).fetchone()[0]
    return {"user_id": buddy["user_id"], "display_name": buddy["display_name"], "status": status,
            "session_minutes": round(live / 60), "minutes_today": round(minutes + live / 60),
            "streak": rewards.streak(db, buddy["user_id"], tz, today)["current"]}


@bp.get("/buddies")
@login_required
def buddies():
    user, db, now = current_user(), get_db(), now_utc()
    code = buddy_code(db, user)
    rows = db.execute("SELECT u.* FROM buddies b JOIN users u ON u.user_id = b.buddy_id WHERE b.user_id = ? "
                      "ORDER BY u.display_name", (user["user_id"],)).fetchall()
    return jsonify(code=code, buddies=[buddy_status(db, dict(row), now) for row in rows], cheer_options=CHEERS)


@bp.post("/buddies")
@login_required
def add_buddy():
    user, db = current_user(), get_db()
    code = str((request.get_json(silent=True) or {}).get("code", "")).strip().upper()
    other = one(db.execute("SELECT * FROM users WHERE buddy_code = ?", (code,))) if code else None
    if other is None:
        return jsonify(error="No one has that buddy code. Check it with your friend."), 404
    if other["user_id"] == user["user_id"]:
        return jsonify(error="That's your own code."), 400
    if db.execute("SELECT COUNT(*) FROM buddies WHERE user_id = ?", (user["user_id"],)).fetchone()[0] >= 20:
        return jsonify(error="You can have up to 20 study buddies."), 409
    stamp = iso(now_utc())
    db.execute("INSERT OR IGNORE INTO buddies (user_id, buddy_id, created_at) VALUES (?, ?, ?)", (user["user_id"], other["user_id"], stamp))
    db.execute("INSERT OR IGNORE INTO buddies (user_id, buddy_id, created_at) VALUES (?, ?, ?)", (other["user_id"], user["user_id"], stamp))
    db.commit()
    return jsonify(buddy=buddy_status(db, other, now_utc())), 201


@bp.delete("/buddies/<int:buddy_id>")
@login_required
def remove_buddy(buddy_id):
    user, db = current_user(), get_db()
    db.execute("DELETE FROM buddies WHERE (user_id = ? AND buddy_id = ?) OR (user_id = ? AND buddy_id = ?)",
               (user["user_id"], buddy_id, buddy_id, user["user_id"]))
    db.commit()
    return "", 204


@bp.post("/buddies/<int:buddy_id>/cheer")
@login_required
def cheer(buddy_id):
    user, db, now = current_user(), get_db(), now_utc()
    if not db.execute("SELECT 1 FROM buddies WHERE user_id = ? AND buddy_id = ?", (user["user_id"], buddy_id)).fetchone():
        return jsonify(error="You can only cheer your study buddies."), 404
    message = (request.get_json(silent=True) or {}).get("message", CHEERS[0])
    if message not in CHEERS:
        return jsonify(error="Choose one of the cheer messages."), 400
    recent = db.execute("SELECT 1 FROM cheers WHERE from_user = ? AND to_user = ? AND created_at > ?",
                        (user["user_id"], buddy_id, iso(now - timedelta(minutes=10)))).fetchone()
    if recent:
        return jsonify(error="You cheered them recently. Try again in a few minutes."), 429
    db.execute("INSERT INTO cheers (from_user, to_user, message, created_at) VALUES (?, ?, ?, ?)",
               (user["user_id"], buddy_id, message, iso(now)))
    db.commit()
    return jsonify(ok=True), 201


def unseen_cheers(db, user_id):
    rows = db.execute("SELECT c.cheer_id, c.message, c.created_at, u.display_name FROM cheers c JOIN users u ON "
                      "u.user_id = c.from_user WHERE c.to_user = ? AND c.seen = 0 ORDER BY c.cheer_id", (user_id,)).fetchall()
    if rows:
        db.execute("UPDATE cheers SET seen = 1 WHERE cheer_id IN (%s)" % ",".join("?" * len(rows)), [r["cheer_id"] for r in rows])
    return [{"from": row["display_name"], "message": row["message"], "at": row["created_at"]} for row in rows]

